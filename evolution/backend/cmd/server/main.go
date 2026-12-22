// 启动 KnowHub 进化控制服务，沿用技术底座的 Kratos HTTP 与 pgx。
package main

import (
	"context"
	"crypto/subtle"
	khttp "github.com/go-kratos/kratos/v2/transport/http"
	"io"
	"log/slog"
	"net/http"
	"os"
	"technical-foundation/internal/data"
	"technical-foundation/internal/server"
	"time"
)

// main 从父进程接收一次性服务凭据，不记录连接参数。
func main() {
	secret := os.Getenv("KH_CONTROL_TOKEN")
	if len(secret) < 32 {
		panic("缺少本机服务凭据")
	}
	ctx := context.Background()
	store, err := data.Open(ctx, os.Getenv("KH_CONTROL_DSN"))
	if err != nil {
		slog.Error("数据库启动失败，请检查本机连接配置")
		os.Exit(1)
	}
	defer store.DB.Close()
	api := server.New(os.Getenv("KH_CONTROL_PORT"))
	api.Route("").GET("/readyz", func(c khttp.Context) error {
		if err := store.DB.PingContext(c); err != nil {
			return c.JSON(503, map[string]bool{"ready": false})
		}
		return c.JSON(200, map[string]bool{"ready": true})
	})
	api.Route("/api/v1").POST("/transition", handle(store, secret))
	// 父进程意外退出会关闭管道，避免残留第二个任务处理器。
	if os.Getenv("KH_WATCH_PARENT") == "1" {
		go func() {
			_, _ = io.Copy(io.Discard, os.Stdin)
			_ = api.Stop(context.Background())
		}()
	}
	go store.Work(ctx, time.Second)
	if err = api.Start(ctx); err != nil {
		slog.Error("服务启动失败", "reason", err)
		os.Exit(1)
	}
}

// handle 只接受业务进程的内部请求，身份由前置会话解析。
func handle(db *data.Store, secret string) khttp.HandlerFunc {
	return func(c khttp.Context) error {
		if subtle.ConstantTimeCompare([]byte(c.Header().Get("Authorization")), []byte("Bearer "+secret)) != 1 {
			return c.JSON(http.StatusForbidden, map[string]string{"code": "FORBIDDEN"})
		}
		var cmd data.Command
		if err := server.Decode(c, &cmd); err != nil || cmd.ID == "" || cmd.Owner == "" {
			return c.JSON(400, map[string]string{"code": "INVALID_INPUT"})
		}
		status, err := db.Transition(c, cmd)
		if err != nil {
			slog.Warn("发布条件不满足", "id", cmd.ID)
			return c.JSON(409, map[string]string{"code": "TRANSITION_REJECTED"})
		}
		return c.JSON(200, map[string]string{"status": status})
	}
}
