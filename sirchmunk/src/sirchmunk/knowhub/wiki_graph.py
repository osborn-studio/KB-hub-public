"""Wiki graph read model. Select eligible rows before resolving authorized page bodies.

The injected page reader owns ACL, current-version filtering and citation validation.
This module never reads raw file pages or changes stored content.
"""
from .store import ApiError


def read_graph(service, user, library_id, search='', min_evidence=0, *, compact=False, offset=0, limit=20):
    user = service.actor(user)
    service.store.authorize(user, library_id, 'read')
    # SQL selection is intentionally BEFORE page(), which expands units and citations.
    rows = service.store.all("""SELECT id FROM kh_pages
        WHERE library_id=? AND deleted=0 AND kind NOT IN ('file','note','task')
        ORDER BY updated_at DESC,id""", (library_id,))
    pages, matched, has_more = [], 0, False
    for row in rows:
        try:
            page = service.page(user, row['id'])
        except ApiError as exc:
            if exc.status not in (403, 404):
                raise
            continue
        # Search only the authorized/neutralized title, never a hidden source title.
        if search.casefold() not in page['title'].casefold() or page['evidence_count'] < min_evidence:
            continue
        if compact and matched < offset:
            matched += 1
            continue
        if compact and len(pages) >= limit:
            has_more = True
            break
        pages.append(page)
    nodes, edges, sources = [], [], {}
    for page in pages:
        nodes.append({'id': page['id'], 'type': 'topic', 'title': page['title'], 'page_id': page['id'], 'evidence_count': page['evidence_count']})
        for source in page['sources']:
            sources[source['id']] = source
            edges.append({'id': f"e:{source['id']}:{page['id']}", 'source': source['id'], 'target': page['id'], 'type': 'evidence'})
        groups = {}
        for unit in page['units']:
            claim = unit.get('claim')
            if claim:
                groups.setdefault((claim['subject'], claim['predicate'], claim.get('period'), claim.get('unit')), []).append(unit)
        for group in groups.values():
            if len({u['claim']['value'] for u in group}) > 1 and len({d['source_id'] for u in group for d in u['dependencies']}) > 1:
                conflict_id = f"conflict:{page['id']}:{len(nodes)}"
                nodes.append({'id': conflict_id, 'type': 'conflict', 'title': '来源口径存在差异', 'page_id': page['id'],
                              'statements': [{'text': u['text'], 'citations': u['citations']} for u in group]})
                edges.append({'id': conflict_id + ':edge', 'source': conflict_id, 'target': page['id'], 'type': 'conflict'})
    for index, first in enumerate(pages):
        first_sources = {s['id'] for s in first['sources']}
        for second in pages[index + 1:]:
            shared = first_sources & {s['id'] for s in second['sources']}
            if shared:
                edges.append({'id': f"shared:{first['id']}:{second['id']}", 'source': first['id'], 'target': second['id'],
                              'type': 'shared_source', 'source_ids': sorted(shared)})
    nodes += [{'id': s['id'], 'type': 'source', 'title': s['name'], 'page_id': s['page_id'],
               'version_id': s['current_version']} for s in sources.values()]
    return {'nodes': nodes, 'edges': edges, 'topics': ([{'id': p['id'], 'title': p['title'], 'kind': p['kind'], 'evidence_count': p['evidence_count']} for p in pages] if compact else pages), 'topic_count': len(pages), 'source_count': len(sources), 'has_more': has_more, 'next_offset': offset + len(pages) if has_more else None,
            'evidence_count': len({c['id'] for p in pages for c in p['citations']}), 'evidence_definition': '去重后的原文片段 ID'}

