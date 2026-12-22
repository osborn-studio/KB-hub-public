"""Encrypt model credentials with a deployment key stored separately from SQLite."""
import os
from cryptography.fernet import Fernet, InvalidToken
from .store import ApiError


def _cipher(store):
    configured = os.getenv('KNOWHUB_ENCRYPTION_KEY')
    if configured:
        key = configured.encode('ascii')
    else:
        path = store.root / '.encryption-key'
        with store.lock:
            if not path.exists():
                key = Fernet.generate_key()
                try:
                    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                    with os.fdopen(fd, 'wb') as stream:
                        stream.write(key)
                except FileExistsError:
                    pass
            key = path.read_bytes().strip()
    try:
        return Fernet(key)
    except (ValueError, TypeError):
        raise ApiError('KEY_CONFIG_INVALID', '服务端加密配置不可用，请联系管理员', 503)


def encrypt_key(store, value: str) -> str:
    return _cipher(store).encrypt(value.encode()).decode() if value else ''


def decrypt_key(store, value: str) -> str:
    try:
        return _cipher(store).decrypt(value.encode()).decode() if value else ''
    except (InvalidToken, UnicodeDecodeError):
        raise ApiError('KEY_UNAVAILABLE', '模型密钥无法读取，请重新配置', 503)
