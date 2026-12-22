"""Small, anonymous totals for the login scene; never publish record contents."""
import threading
import time


def register(app, store):
    cached, expires_at = None, 0.0
    lock = threading.Lock()

    @app.get('/api/kh/login-stats')
    def login_stats():
        nonlocal cached, expires_at
        # One SQL snapshot, no source bodies, per-library scans or Wiki generation.
        # Serialize refreshes so anonymous page opens cannot fan out DB work.
        with lock:
            if cached is None or time.monotonic() >= expires_at:
                cached = store.one('''
                    WITH active_libraries AS (
                        SELECT id FROM libraries
                        WHERE NOT EXISTS (SELECT 1 FROM library_tombstones t WHERE t.library_id=libraries.id)
                    )
                    SELECT
                      (SELECT COUNT(*) FROM active_libraries) AS libraries,
                      (SELECT COUNT(*) FROM kh_sources WHERE deleted=0 AND library_id IN (SELECT id FROM active_libraries)) AS sources,
                      (SELECT COUNT(*) FROM kh_notes WHERE deleted=0 AND library_id IN (SELECT id FROM active_libraries)) AS notes,
                      (SELECT COUNT(*) FROM kh_tasks WHERE deleted=0 AND library_id IN (SELECT id FROM active_libraries)) AS tasks
                ''')
                expires_at = time.monotonic() + 30
            return {'data': dict(cached)}
