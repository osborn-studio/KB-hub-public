"""只对本人、当前仍可使用的版本和任务做聚合，不推断历史费用。"""
import json
import math
import os


def price(inputs, outputs, rate):
    """单价单位为人民币元/百万 Token，未维护单价时不显示金额。"""
    if not isinstance(rate, dict):
        return None
    values = (inputs, outputs, rate.get('input'), rate.get('output'))
    if any(type(n) not in (int,float) or not math.isfinite(n) or n < 0 for n in values):
        return None
    return round((inputs*rate['input'] + outputs*rate['output']) / 1_000_000, 6)


def costs(store, user, items):
    """包含同一条 trace 的计划、检索和回答调用，缺价或缺用量时保留空值。"""
    if not items:
        return
    try:
        rates = json.loads(os.getenv('KH_CNY_PER_MILLION', '{}'))
    except ValueError:
        return
    if not isinstance(rates, dict):
        return
    by_id = {x['trace_id']:x for x in items}
    rows = store.all("""SELECT task_id,model,input_tokens,output_tokens,total_tokens FROM usage
        WHERE user_id=? AND task_id IN (SELECT jsonb_array_elements_text(?::jsonb))""",
        (user['id'],json.dumps(list(by_id))))
    totals = {}
    for r in rows:
        trace = r['task_id']
        amount = price(r['input_tokens'],r['output_tokens'],rates.get(r['model']))
        previous = totals.get(trace,0)
        totals[trace] = None if previous is None or amount is None else previous+amount
    for trace,total in totals.items():
        if total is not None:
            by_id[trace]['estimatedCny'] = round(total,6)


def index_stats(store, sources):
    """只有实时产生的事件才有耗时，历史回填不计入延迟。"""
    rows = store.all("""SELECT e.status,e.indexed_at,
        EXTRACT(epoch FROM (e.created_at::timestamptz-v.created_at::timestamptz))*1000 AS parse_ms,
        EXTRACT(epoch FROM (e.indexed_at-e.created_at::timestamptz))*1000 AS index_ms
        FROM kh_source_events e JOIN kh_versions v ON v.id=e.version_id
        WHERE e.version_id IN (SELECT jsonb_array_elements_text(?::jsonb))""",
        (json.dumps([v[0] for v in sources.values()]),)) if sources else []
    valid = [r for r in rows if r['indexed_at'] and r['status']=='indexed']
    def percentile(key):
        values = sorted(max(0,int(r[key])) for r in valid if r[key] is not None)
        return values[math.ceil(len(values)*.95)-1] if values else None
    return dict(indexed=sum(r['status']=='indexed' for r in rows),
                parseMs=percentile('parse_ms'),indexMs=percentile('index_ms'))
