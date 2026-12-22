"""Provider receipts, without prompts, credentials, or fabricated billing estimates."""
import json


def normalize_usage(value):
    value = value if isinstance(value, dict) else {}
    def number(*keys):
        for key in keys:
            v = value.get(key)
            if isinstance(v, int) and not isinstance(v, bool) and v >= 0:
                return v
        return None
    incoming = number('prompt_tokens', 'input_tokens')
    outgoing = number('completion_tokens', 'output_tokens')
    total = number('total_tokens')
    if total is None and incoming is not None and outgoing is not None:
        total = incoming + outgoing
    return {'input_tokens': incoming, 'output_tokens': outgoing, 'total_tokens': total}


def numeric_details(value, depth=0):
    if not isinstance(value, dict) or depth > 4:
        return {}
    result = {}
    for key, val in list(value.items())[:50]:
        if not isinstance(key, str) or len(key) > 80:
            continue
        if isinstance(val, (int, float)) and not isinstance(val, bool) and val >= 0:
            result[key] = val
        elif isinstance(val, dict):
            result[key] = numeric_details(val, depth + 1)
    return result


def save_receipt(store, call_id, raw=None, receipt_id=None, finish_reason=None, duration_ms=None, phase=None):
    raw = numeric_details(raw)
    known={'prompt_tokens','input_tokens','completion_tokens','output_tokens','total_tokens',
           'prompt_tokens_details','completion_tokens_details','input_tokens_details','output_tokens_details',
           'cache_read_input_tokens','cache_creation_input_tokens','prompt_cache_hit_tokens','prompt_cache_miss_tokens'}
    raw={k:v for k,v in raw.items() if k in known}
    normalized=normalize_usage(raw)
    basis='provider' if any(v is not None for v in normalized.values()) else 'unknown'
    store.execute('''INSERT OR REPLACE INTO kh_usage_details
        (call_id,provider_usage_json,receipt_id,finish_reason,duration_ms,phase,usage_basis) VALUES(?,?,?,?,?,?,?)''',
        (call_id, json.dumps(raw), str(receipt_id)[:200] if receipt_id else None,
         str(finish_reason)[:60] if finish_reason else None, duration_ms, phase, basis))
