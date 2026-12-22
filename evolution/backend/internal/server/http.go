// Package server 复用 technical-foundation 的 HTTP 入口、请求追踪与严格解码。
package server

import (
	khttp "github.com/go-kratos/kratos/v2/transport/http"
	"log/slog"
	"time"
)

// New 仅监听本机，不暴露额外的用户登录或权限系统。
func New(port string) *khttp.Server {
	srv := khttp.NewServer(khttp.Address("127.0.0.1:"+port), khttp.Timeout(10*time.Second), khttp.Filter(requestLog(slog.Default())))
	srv.ReadHeaderTimeout = 5 * time.Second
	srv.ReadTimeout = 15 * time.Second
	srv.WriteTimeout = 15 * time.Second
	srv.IdleTimeout = time.Minute
	srv.MaxHeaderBytes = 16 << 10
	return srv
}
