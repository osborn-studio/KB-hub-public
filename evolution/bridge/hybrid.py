"""Keep Sirchmunk's search and cluster lifecycle, add source-grounded SAG2 matches."""
import asyncio
import os
from pathlib import Path

from sirchmunk.knowhub.evidence_scope import in_locations
from sirchmunk.knowhub.search_adapter import SearchAdapter
from sirchmunk.knowhub.store import ApiError

from .retrieval import RetrievalFacade
from .snapshot import fingerprint


class HybridSearch(RetrievalFacade):
    def __init__(self, content, gateway, rank):
        super().__init__(content, gateway)
        self.native = SearchAdapter(content, rank)
        self.navigation = self.native.navigation
        # Load the installed, local model while the UI starts, not on the first query.
        cache = Path(os.getenv('KNOWHUB_EMBEDDING_CACHE_DIR', self.store.root / 'native-models'))
        if (cache / 'models').is_dir():
            from sirchmunk.utils.embedding_util import EmbeddingUtil
            self.native.embedding = EmbeddingUtil(cache_dir=str(cache))
            self.native.embedding.start_loading()

    def close(self):
        self.native.close()
        super().close()

    async def search(self, user, scope, question, history, gateway, task_id, coverage):
        sources = self.sources(user, scope)
        limit = max(1, int(os.getenv('KNOWHUB_NAV_MAX_FILES', '36')))
        details = {}

        async def native(ids):
            if not ids:
                return []
            # Explicit original files keep Wiki and generated reports out of both paths.
            selected = dict(source_ids=sorted(ids), folder_ids=[],
                            library_ids=sorted({sources[sid][2] for sid in ids}))
            try:
                return await self.native.search(user, selected, question, history, gateway, task_id, details)
            except ApiError as exc:
                if exc.code != 'SEARCH_TIMEOUT' or details.get('requires_full_corpus'):
                    raise
                details.update(native_status='timeout', degraded=True)
                return []

        supplemental = super().search(user, scope, question, history, gateway, task_id, coverage)
        if len(sources) <= limit:
            tasks = [asyncio.create_task(coro) for coro in (native(sources), supplemental)]
            try:
                original, extra = await asyncio.gather(*tasks)
            finally:
                for task in tasks:
                    if not task.done():
                        task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
        else:
            # Large libraries use the scoped index for bounded, per-file navigation.
            extra = await supplemental
            candidates = list(dict.fromkeys(b['source_id'] for b in extra if b['source_id'] in sources))
            original = await native(candidates[:limit] or sorted(sources)[:limit])
            if details.get('requires_full_corpus'):
                raise ApiError('FULL_CORPUS_REQUIRED', '完整统计超过检索范围，请缩小文件范围', 422)

        if sources != self.sources(user, scope) or coverage['scopeHash'] != fingerprint(sources):
            raise ApiError('SOURCE_UNAVAILABLE', '原文或访问权限已变化', 403)
        for key, value in details.items():
            if key not in coverage:
                coverage[key] = value
        coverage.update(engine='sirchmunk+sag2', native_blocks=len(original), sag2_blocks=len(extra))
        coverage.setdefault('native_status', 'matched' if original else 'empty')
        if details.get('conversation_only'):
            coverage.update(sources_used=0, blocks_used=0)
            return []

        # A native cache hit contributes source blocks, never an unverified cached answer.
        # Retain the native snapshot guard when SAG2 supplies tighter spans for a block.
        merged = {}
        for block in original + ([] if details.get('requires_full_corpus') else extra):
            source = sources.get(block['source_id'])
            if not source or block['version_id'] != source[0] or block['library_id'] != source[2]:
                raise ApiError('SOURCE_UNAVAILABLE', '检索结果与本轮原文版本不一致', 403)
            if in_locations(block, details.get('locations')):
                key = block['id']
                merged[key] = {**merged.get(key, {}), **block}
        blocks = list(merged.values())
        coverage.update(sources_used=len({b['source_id'] for b in blocks}), blocks_used=len(blocks))
        return blocks
