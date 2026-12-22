// 进化进程清理过期经验，恢复已失去工作租约的任务。
package data

import (
	"context"
	"log/slog"
	"time"
)

// Work 使用 PostgreSQL 维护到期与副作用保护，重启后继续。
func (s *Store) Work(ctx context.Context, interval time.Duration) {
	tick := time.NewTicker(interval)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if err := s.Recover(ctx); err != nil {
				slog.Error("任务恢复失败", "reason", err)
			}
		}
	}
}

// Recover 外部写入状态不明时先暂停，不能自动重发。
func (s *Store) Recover(ctx context.Context) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE kh_experiences SET status='stale'
    WHERE status IN ('active','validated','shadow') AND expires_at<=now();
 UPDATE kh_task_runs t SET state=CASE WHEN EXISTS(
    SELECT 1 FROM kh_tool_calls c WHERE c.task_id=t.id AND c.state IN ('unknown','writing'))
    OR EXISTS(SELECT 1 FROM kh_delivery_outbox d WHERE d.task_id=t.id AND d.state IN ('sending','delivery_unknown'))
    THEN 'paused_by_policy' ELSE 'retry_scheduled' END,lease_id=NULL,lease_until=NULL
    WHERE t.state='running' AND t.lease_until<now();`)
	return err
}
