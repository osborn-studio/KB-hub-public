"""Exclusive API ownership for controlled stop/start releases (not HA leases)."""
import os
import threading


class RuntimeGuard:
    def __init__(self, store):
        self.lock = threading.RLock()
        self.connection = self.file = None
        self.lost = False
        try:
            if getattr(store.db, 'engine', None) == 'postgresql':
                self.connection = store.db.pg.connect(
                    store.db.pool.conninfo, autocommit=True, connect_timeout=5,
                    application_name='knowhub-api-owner', options='-c statement_timeout=5000')
                acquired = self.connection.execute(
                    'SELECT pg_try_advisory_lock(hashtextextended(%s, 0))',
                    ('knowhub-api:' + store.db.schema,)).fetchone()[0]
                if not acquired:
                    raise RuntimeError('KnowHub API data source is already owned; stop the existing API first')
            else:
                self.file = (store.root / '.knowhub-api.lock').open('a+b')
                if self.file.tell() == 0:
                    self.file.write(b'0')
                    self.file.flush()
                self.file.seek(0)
                try:
                    if os.name == 'nt':
                        import msvcrt
                        msvcrt.locking(self.file.fileno(), msvcrt.LK_NBLCK, 1)
                    else:
                        import fcntl
                        fcntl.flock(self.file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                except OSError:
                    raise RuntimeError('KnowHub API data source is already owned; stop the existing API first') from None
        except BaseException:
            self.close()
            raise

    def check(self):
        # Never reacquire behind a running API: losing ownership requires restart.
        with self.lock:
            if self.lost:
                raise RuntimeError('KnowHub API ownership lost; restart the service')
            if self.connection is not None:
                try:
                    self.connection.execute('SELECT 1')
                except Exception:
                    self.lost = True
                    raise RuntimeError('KnowHub API ownership lost; restart the service') from None

    def close(self):
        with self.lock:
            self.lost = True
            if self.connection is not None:
                self.connection.close()
                self.connection = None
            if self.file is not None:
                self.file.close()  # OS releases the lock, including on process exit.
                self.file = None
