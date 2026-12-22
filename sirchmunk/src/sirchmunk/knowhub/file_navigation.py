"""Resolve product Wiki and business directories to authorized original versions.

Navigation selects files. Only canonical original blocks become answer evidence.
"""
from __future__ import annotations

from dataclasses import dataclass, field
import json
import os
import hashlib

from .answer_access import answer_access
from .store import ApiError


@dataclass
class NavigationPlan:
    sources: dict
    blocks: dict
    ordered_ids: list[str]
    reasons: dict = field(default_factory=dict)
    wiki_notes: dict = field(default_factory=dict)
    specified: bool = False
    wiki_sources: set = field(default_factory=set)
    original_matches: dict = field(default_factory=dict)

    def batches(self):
        initial = max(1, int(os.getenv('KNOWHUB_NAV_INITIAL_FILES', '12')))
        maximum = max(1, int(os.getenv('KNOWHUB_NAV_MAX_FILES', '36')))
        rounds = max(1, int(os.getenv('KNOWHUB_NAV_MAX_ROUNDS', '3')))
        if self.specified:
            if len(self.ordered_ids) > maximum:
                raise ApiError('SCOPE_TOO_LARGE', '指定文件超过本轮处理预算，请分批提问', 422)
            yield self.ordered_ids
            return
        for end in range(initial, min(len(self.ordered_ids), maximum) + initial, initial):
            yield self.ordered_ids[:min(end, maximum)]
            rounds -= 1
            if not rounds or end >= len(self.ordered_ids) or end >= maximum:
                break


class FileNavigator:
    def __init__(self, content, rank):
        self.content, self.store, self.rank = content, content.store, rank

    def metadata(self, source):
        library = self.store.one('SELECT name,description FROM libraries WHERE id=?', (source['library_id'],))
        if not library:
            raise ApiError('SOURCE_UNAVAILABLE', '资料库已不可用', 409)
        names = []
        for fid in self.store.folder_chain(source['library_id'], source['folder_id']):
            row = self.store.one('SELECT name FROM folders WHERE id=? AND library_id=?', (fid, source['library_id']))
            if row:
                names.append(row['name'])
        return {'library_name': library['name'], 'library_description': library['description'],
                'folder_names': names, 'display_path': '/'.join([library['name'], *names, source['name']])}

    @answer_access
    def plan(self, user, scope, query):
        sources = {}
        folder_chains = {}
        for source in self.content.visible_source_rows(user, library_ids=scope['library_ids']):
            narrowed = scope['source_ids'] or scope['folder_ids']
            if narrowed and source['id'] not in scope['source_ids']:
                if not scope['folder_ids']:
                    continue
                key = (source['library_id'], source['folder_id'])
                if key not in folder_chains:
                    folder_chains[key] = self.store.folder_chain(*key)
                chain = folder_chains[key]
                if not set(chain).intersection(scope['folder_ids']):
                    continue
            if source['current_version']:
                sources[source['id']] = source
        cap = int(os.getenv('KNOWHUB_RETRIEVAL_MAX_BLOCKS', '50000'))
        blocks = self.content.source_blocks(user, source_ids=list(sources), max_blocks=cap) if sources else []
        sources = {sid: {**source, **self.metadata(source)} for sid, source in sources.items()}
        by_source = {sid: [] for sid in sources}
        by_block = {}
        for block in blocks:
            by_source[block['source_id']].append(block)
            by_block[block['id']] = block
        sources = {sid: s for sid, s in sources.items() if by_source[sid]}
        for sid in sources:
            sources[sid]['content_fingerprint'] = self.content_fingerprint(sources[sid],by_source[sid])
        plan = NavigationPlan(sources, by_source, [], specified=bool(scope['source_ids'] and not scope['folder_ids']))
        if plan.specified:
            # Caller must not silently answer using yesterday's version of an updating attachment.
            plan.ordered_ids = list(sources)
            plan.reasons = {sid: ['specified_file'] for sid in sources}
            # Explicit file selection still needs original-query matches. The
            # same bounded discovery pass must not disappear on this shortcut.
            limit = max(1, int(os.getenv('KNOWHUB_NAV_MAX_FILES', '36')))
            for hit in self.rank(blocks, query, limit=limit * 3, max_chars=100000):
                plan.original_matches.setdefault(hit['source_id'], []).append(hit['id'])
            return plan

        wiki_units = []
        for library_id in scope['library_ids']:
            for page in self.content.pages(user, library_id, with_units_only=True):
                for unit in page['units']:
                    deps = unit['dependencies']
                    if unit['stale'] or not deps or any(d['source_id'] not in sources or
                            sources[d['source_id']]['current_version'] != d['version_id'] for d in deps):
                        continue
                    ids = list(dict.fromkeys(c.get('block_id', c.get('id')) for c in unit['citations']))
                    if not ids or any(bid not in by_block for bid in ids):
                        continue
                    wiki_units.append({'id': unit['id'], 'text': page['title'] + '\n' + unit['text'],
                                       'source_ids': list(dict.fromkeys(d['source_id'] for d in deps)), 'block_ids': ids})
                    plan.wiki_sources.update(d['source_id'] for d in deps)

        limit = max(1, int(os.getenv('KNOWHUB_NAV_MAX_FILES', '36')))
        ordered = []

        def add(sid, reason):
            if sid in sources:
                if sid not in ordered:
                    ordered.append(sid)
                plan.reasons.setdefault(sid, []).append(reason)

        for sid in scope['source_ids']:
            add(sid, 'specified_file')
        for hit in self.rank(wiki_units, query, limit=limit * 3, max_chars=100000):
            for sid in hit['source_ids']:
                add(sid, 'wiki:' + hit['id'])
            # Useful for an explanatory trace; never passed as original evidence.
            plan.wiki_notes[hit['id']] = {'source_ids': hit['source_ids'], 'block_ids': hit['block_ids']}
        metadata = [{'id': sid, 'text': s['display_path'] + '\n' + s['library_description']} for sid, s in sources.items()]
        for hit in self.rank(metadata, query, limit=limit * 3, max_chars=100000):
            add(hit['id'], 'business_path')
        # Discovery remains available when Wiki, file names and directories lack query words.
        for hit in self.rank(blocks, query, limit=limit * 3, max_chars=100000):
            add(hit['source_id'], 'original_discovery')
            plan.original_matches.setdefault(hit['source_id'], []).append(hit['id'])
        for sid in sources:
            add(sid, 'wiki_uncovered_original' if sid not in plan.wiki_sources else 'remaining_original')
        plan.ordered_ids = ordered
        return plan

    def content_fingerprint(self, source, blocks=None):
        version = self.store.one('SELECT hash,warnings_json FROM kh_versions WHERE id=? AND source_id=?',
                                 (source['current_version'],source['id']))
        if blocks is None:
            blocks = self.store.all('SELECT * FROM kh_blocks WHERE source_id=? AND version_id=? ORDER BY ordinal,id',
                                   (source['id'],source['current_version']))
        rows = sorted((b['id'],b['version_id'],b['text'],json.dumps(b.get('locator') or json.loads(b['locator_json']),sort_keys=True)) for b in blocks)
        return hashlib.sha256(json.dumps([version,rows],sort_keys=True,ensure_ascii=False).encode()).hexdigest()

    @answer_access
    def validate(self, user, expected):
        """Check before planning/egress/output, including moves within readable space."""
        user = self.store.current_user(user)
        if not user.get('active'):
            raise ApiError('SOURCE_UNAVAILABLE', '账号或资料权限发生变化，请重新提问', 403)
        for sid, old in expected.items():
            current = self.content.source(user, sid)
            for key in ('current_version', 'library_id', 'folder_id', 'name'):
                if current[key] != old[key]:
                    raise ApiError('SOURCE_UNAVAILABLE', '资料版本或目录发生变化，请重新提问', 409)
            if self.metadata(current) != {k: old[k] for k in ('library_name', 'library_description', 'folder_names', 'display_path')}:
                raise ApiError('SOURCE_UNAVAILABLE', '资料导航信息发生变化，请重新提问', 409)
            if self.content_fingerprint(current) != old['content_fingerprint']:
                raise ApiError('SOURCE_SNAPSHOT_INVALID', '原文解析内容发生变化，请重新提问', 409)
