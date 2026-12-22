"""Shared document capability registry for product and native uploads."""
import mimetypes
import os
from pathlib import Path
import shutil

LEGACY_TARGETS = {'.doc': '.docx', '.ppt': '.pptx', '.xls': '.xlsx', '.rtf': '.docx'}
IMAGE_FORMATS = {'.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff', '.gif'}
TEXT_FORMATS = {'.txt', '.md', '.markdown', '.log', '.yaml', '.yml', '.xml', '.csv', '.tsv', '.json', '.jsonl', '.ndjson'}
DOCUMENT_FORMATS = {'.pdf', '.docx', '.pptx', '.xlsx', '.html', '.htm', '.epub'} | set(LEGACY_TARGETS) | IMAGE_FORMATS | TEXT_FORMATS
FORMATS = {ext: mimetypes.guess_type('document' + ext)[0] or 'application/octet-stream' for ext in DOCUMENT_FORMATS}
PARSER_VERSION = 'knowhub-unified-2'


def office_binary():
    configured = os.getenv('KNOWHUB_SOFFICE', '')
    bundled = Path(__file__).resolve().parents[4] / 'runtime-v2/dependencies/libreoffice/program/soffice.exe'
    candidates = [configured, str(bundled), shutil.which('soffice'), shutil.which('libreoffice'),
                  str(Path(os.getenv('PROGRAMFILES', 'C:/Program Files')) / 'LibreOffice/program/soffice.exe')]
    return next((str(p) for p in candidates if p and Path(p).is_file()), None)


def capabilities(ocr_ready=False):
    return [{'extension': ext, 'mime': FORMATS[ext], 'parser_version': PARSER_VERSION,
             'status': 'dependency_unavailable' if (ext in LEGACY_TARGETS and not office_binary()) or
                       (ext in IMAGE_FORMATS and not ocr_ready) else 'supported' if ext=='.txt' else 'experimental',
             'parser_available': True,
             'validation': 'real_upload_answer_citation' if ext=='.txt' else 'provider_acceptance_pending' if ext in IMAGE_FORMATS else 'parser_or_contract_tests_only',
             'ocr_required': ext in IMAGE_FORMATS, 'ocr_available': ocr_ready,
             'conversion_required': ext in LEGACY_TARGETS} for ext in sorted(FORMATS)]
