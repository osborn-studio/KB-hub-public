"""An explicit deployment allowlist for embedding the UI in trusted hosts."""
from urllib.parse import urlsplit


def frame_headers(value: str) -> dict[str, str]:
    if not value.strip():
        return {'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'"}
    origins = []
    for item in value.split(','):
        origin = item.strip()
        try:
            parsed = urlsplit(origin)
            parsed.port  # Validate a present port before constructing a CSP header.
            valid = (parsed.scheme in ('http', 'https') and parsed.hostname
                     and not parsed.username and not parsed.password
                     and not parsed.path and not parsed.query and not parsed.fragment
                     and not any(char.isspace() or char in "*;'\"\\" for char in origin)
                     and parsed.netloc and origin == f'{parsed.scheme}://{parsed.netloc}')
        except ValueError:
            valid = False
        if not valid:
            raise ValueError('KNOWHUB_FRAME_ANCESTORS must contain comma-separated explicit HTTP(S) origins')
        if origin not in origins:
            origins.append(origin)
    return {'Content-Security-Policy': "frame-ancestors 'self' " + ' '.join(origins)}
