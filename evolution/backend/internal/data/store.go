// Package data 负责 pgx 事务和原子发布。
package data

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	_ "github.com/jackc/pgx/v5/stdlib"
	"technical-foundation/internal/release"
)

//go:embed schema.sql
var schema string

// Store 在技术底座连接池上操作业务表。
type Store struct{ DB *sql.DB }

// Open 只运行在已经初始化的 KnowHub 库。
func Open(ctx context.Context, dsn string) (*Store, error) {
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(6)
	if _, err = db.ExecContext(ctx, schema); err != nil {
		db.Close()
		return nil, err
	}
	return &Store{db}, nil
}

// Command 仅内部可信检索回放器提供统计，浏览器不能自行声明验收通过。
type Command struct {
	Owner    string          `json:"owner"`    // 身份
	ID       string          `json:"id"`       // 经验
	Next     string          `json:"next"`     // 下一状态
	Manifest string          `json:"manifest"` // 固定题集
	Baseline release.Metrics `json:"baseline"` // 基准
	Trial    release.Metrics `json:"trial"`    // 回放
}

// Transition 串行检查个人经验版本、权限失效与状态顺序。
func (s *Store) Transition(ctx context.Context, c Command) (string, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var old string
	err = tx.QueryRowContext(ctx, `SELECT status FROM kh_experiences WHERE owner_id=$1 AND id=$2 AND expires_at>now() FOR UPDATE`, c.Owner, c.ID).Scan(&old)
	if err != nil {
		return "", err
	}
	if !release.Allowed(old, c.Next) {
		return "", errors.New("INVALID_TRANSITION")
	}
	if old == "candidate" {
		if c.Manifest == "" {
			return "", errors.New("MISSING_REPLAY")
		}
		if err = evaluate(ctx, tx, &c); err != nil {
			return "", err
		}
	}
	if err = publish(ctx, tx, c); err != nil {
		return "", err
	}
	return c.Next, tx.Commit()
}

// evaluate 审计失败记录，拒绝不满足质量门槛的候选。
func evaluate(ctx context.Context, tx *sql.Tx, c *Command) error {
	pass := release.Improved(c.Baseline, c.Trial)
	if !pass {
		c.Next = "rejected"
	}
	before, _ := json.Marshal(c.Baseline)
	after, _ := json.Marshal(c.Trial)
	_, err := tx.ExecContext(ctx, `INSERT INTO kh_eval_runs(experience_id,manifest,baseline,trial,passed) VALUES($1,$2,$3,$4,$5)`, c.ID, c.Manifest, before, after, pass)
	return err
}

// publish 单调版本与同范围上一有效版本一并记录。
func publish(ctx context.Context, tx *sql.Tx, c Command) error {
	_, err := tx.ExecContext(ctx, `UPDATE kh_experiences SET status=$1,validated_at=now() WHERE id=$2`, c.Next, c.ID)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO kh_release_records(experience_id,status,previous_version)
 SELECT $1,$2,max(r.version) FROM kh_release_records r JOIN kh_experiences x ON x.id=r.experience_id
 WHERE r.status='active' AND x.owner_id=$3 AND x.scope_hash=(SELECT scope_hash FROM kh_experiences WHERE id=$1)`, c.ID, c.Next, c.Owner)
	return err
}
