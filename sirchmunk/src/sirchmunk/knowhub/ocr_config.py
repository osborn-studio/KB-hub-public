"""Load encrypted product OCR configuration without exposing keys to the UI."""
import json
import os

from .secrets import decrypt_key
from sirchmunk.utils.ocr_provider import OCRProvider
from sirchmunk.utils.source_extractor import SourceError


def configured_ocr(store):
    path = store.root / 'ocr-provider.json'
    config = json.loads(path.read_text('utf8')) if path.is_file() else {}
    if os.getenv('KNOWHUB_OCR_BASE_URL'):
        config.update(base_url=os.environ['KNOWHUB_OCR_BASE_URL'], model=os.getenv('KNOWHUB_OCR_MODEL', config.get('model', '')),
                      provider=os.getenv('KNOWHUB_OCR_PROTOCOL', 'openai-compatible'), enabled=True)
    if not config.get('enabled'):
        return None
    key = os.getenv('KNOWHUB_OCR_API_KEY', '') or decrypt_key(store, config.get('key_cipher', ''))
    if not config.get('base_url') or not config.get('model'):
        raise SourceError('OCR_NOT_CONFIGURED', 'OCR 地址或模型配置不完整', 503)
    return OCRProvider(config, key, store.root / 'ocr-cache')
