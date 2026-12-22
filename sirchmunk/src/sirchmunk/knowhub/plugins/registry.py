"""Persistent activation and installation status of the integrated Bot runtime."""
import json
import os
from pathlib import Path
from ..store import ApiError, now

PLUGIN_ID = 'knowhub-bot'
PLUGIN_VERSION = '1.0.0'
HARNESS_VERSION = 'none'
DSBOT_VERSION = '0.4.12'
DSBOT_HARNESS_VERSION = '0.2.2-rc.5'
CAPABILITIES = ['knowledge.read', 'knowledge.draft', 'tasks.confirmed', 'models.platform', 'bot.team']


def provision_path():
    return Path(os.getenv('KNOWHUB_DSBOT_PROVISION') or Path(__file__).resolve().parents[5] / 'plugins/ds-bot/provision.py')


def installed():
    descriptor = provision_path()
    if not descriptor.is_file():
        return False
    try:
        modules = descriptor.parent / 'runtime/node_modules'
        return all(json.loads((modules / package / 'package.json').read_text(encoding='utf-8'))['version'] == version
                   for package, version in [('ds-bot', DSBOT_VERSION), ('@deepseek-ai/dsh', DSBOT_HARNESS_VERSION)])
    except (OSError, ValueError, KeyError, TypeError):
        return False


class PluginRegistry:
    def __init__(self, store):
        self.store = store
        with store.lock:
            store.db.execute('CREATE TABLE IF NOT EXISTS kh_plugins('
                'id TEXT PRIMARY KEY,version TEXT NOT NULL,harness_version TEXT NOT NULL,'
                'enabled INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL)')
            store.db.execute('INSERT OR IGNORE INTO kh_plugins VALUES(?,?,?,?,?)',
                (PLUGIN_ID, PLUGIN_VERSION, HARNESS_VERSION, 1, now()))
            store.db.commit()

    def get(self):
        row = self.store.one('SELECT * FROM kh_plugins WHERE id=?', (PLUGIN_ID,))
        available = installed()
        return {'id': 'ds-bot', 'name': 'DS Bot', 'version': DSBOT_VERSION,
            'harness_version': DSBOT_HARNESS_VERSION, 'engine': 'ds-bot-source', 'enabled': bool(row['enabled']),
            'installed': available, 'capabilities': ['knowledge.read','bot.team','files','terminal','browser','memory','mcp','schedules'],
            'source': 'https://github.com/Fei-Craft/DS-Bot',
            'status': ('ready' if available else 'not_installed') if row['enabled'] else 'disabled'}

    def set_enabled(self, enabled):
        self.store.execute('UPDATE kh_plugins SET enabled=?,updated_at=? WHERE id=?',
            (int(enabled), now(), PLUGIN_ID))
        return self.get()


def require_enabled(store):
    row = store.one('SELECT enabled FROM kh_plugins WHERE id=?', (PLUGIN_ID,))
    if not row or not row['enabled']:
        raise ApiError('PLUGIN_DISABLED', 'KnowHub Bot 尚未启用，请联系管理员', 409)
