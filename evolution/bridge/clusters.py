"""Sirchmunk product clusters are independent of Wiki and of SAG2 experience records."""
import json

from sirchmunk.knowhub.store import ApiError

from .snapshot import engine


def eligible(coverage):
    """Only promote complete answers that survived grounding and current access checks."""
    return (coverage.get('engine') in ('sag2-deepseek', 'sirchmunk+sag2')
            and coverage.get('answerStatus') == 'verified'
            and not any(coverage.get(k) for k in
                        ('conflict', 'partial_answer', 'invalidCitations', 'degraded', 'projection_partial')))


def matches(block, citation):
    """Verify the original locator AND the exact joined SAG2 slices before promotion."""
    locator = dict(citation.get('locator') or {})
    spans = locator.pop('spans', None)
    if not citation.get('excerpt') or locator != json.loads(block['locator_json']):
        return False
    if spans is None:
        return citation['excerpt'] == block['text']
    if not isinstance(spans, list) or not spans:
        return False
    previous = 0
    for pair in spans:
        if (not isinstance(pair, list) or len(pair) != 2 or any(type(i) is not int for i in pair)
                or not previous <= pair[0] < pair[1] <= len(block['text'])):
            return False
        previous = pair[1]
    engine()
    from chunking import source_content
    return source_content(block['text'], spans) == citation['excerpt']


def restore(content):
    """Copy archived rows once, preserving original ids. Rebuild only the missed v3 turns."""
    store = content.store
    result = dict(restored=0, published=0, skipped=0)
    with store.tx() as db:
        if store.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='history_kh_clusters'"):
            fields = 'id,library_id,data_json,deps_json,created_at,updated_at'
            before = store.one('SELECT count(*) n FROM kh_clusters')['n']
            db.execute(f'INSERT INTO kh_clusters ({fields}) SELECT {fields} FROM history_kh_clusters '
                       'WHERE true ON CONFLICT(id) DO NOTHING')
            result['restored'] = store.one('SELECT count(*) n FROM kh_clusters')['n'] - before
    if not content.auto_clusters_enabled():
        return result
    rows = store.all("""SELECT m.id, v.coverage_json, c.user_id
        FROM kh_messages m JOIN kh_conversations c ON m.conversation_id=c.id
        JOIN kh_message_coverage v ON v.message_id=m.id
        JOIN kh_episodes e ON e.trace_id=m.id AND e.owner_id=c.user_id
        WHERE m.role='assistant' AND m.status='completed' AND e.outcome='verified'
          AND e.degraded=false AND (v.coverage_json::jsonb->>'cluster_published') IS NULL
        ORDER BY m.created_at,m.id""")
    for row in rows:
        coverage = json.loads(row['coverage_json'])
        if not eligible(coverage):
            continue
        try:
            user = store.current_user({'id':row['user_id']})
            cluster = content.sync_answer_cluster(user, row['id'])
        except ApiError as exc:
            if exc.status not in (401, 403, 404, 409):
                raise
            result['skipped'] += 1
            continue
        if cluster:
            coverage.update(answer_cluster_id=cluster, cluster_published=True)
            store.execute('UPDATE kh_message_coverage SET coverage_json=? WHERE message_id=?',
                          (json.dumps(coverage, ensure_ascii=False), row['id']))
            result['published'] += 1
    return result
