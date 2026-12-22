"""Model adapter for bounded, source-cited Wiki extraction."""

from __future__ import annotations

import json
import os


class MissingWikiModel(RuntimeError):
    pass


class OpenAIWikiGenerator:
    def available(self) -> bool:
        return bool(os.getenv("LLM_API_KEY", ""))

    async def generate(self, blocks: list[dict]) -> dict:
        api_key = os.getenv("LLM_API_KEY", "")
        if not api_key:
            raise MissingWikiModel("LLM_API_KEY is not configured")
        from sirchmunk.llm.openai_chat import OpenAIChat
        model = OpenAIChat(
            base_url=os.getenv("LLM_BASE_URL", "https://api.openai.com/v1"),
            api_key=api_key,
            model=os.getenv("LLM_MODEL_NAME", "gpt-5.2"),
        )
        prompt_prefix = (
            "从以下原文块抽取可核对知识。仅返回 JSON 对象，键为 entities, topics, claims。"
            "entities 为 {name, aliases[]}；topics 为字符串数组；claims 为"
            "{subject,predicate,value,unit,period,quote,block_id}。每项 quote 必须原样复制一个输入块中的完整句子；"
            "subject、predicate、value、unit 和 period 都必须逐字出现在 quote 内。不要改写指标名称或猜测未出现的事实。"
            "跨文档矛盾保留各自主张，不判断哪份资料正确。\n原文块："
        )
        max_chars = max(1000, int(os.getenv("SIRCHMUNK_WIKI_BATCH_CHARS", "12000")))
        fragments = []
        for block in blocks:
            body = block["text"]
            for start in range(0, len(body), 4000):
                fragments.append({"block_id": block["block_id"], "text": body[start:start + 4000]})
        batches = []
        current = []
        for fragment in fragments:
            candidate = current + [fragment]
            if current and len(prompt_prefix + json.dumps(candidate, ensure_ascii=False)) > max_chars:
                batches.append(current)
                current = [fragment]
            else:
                current = candidate
        if current:
            batches.append(current)
        max_batches = max(1, int(os.getenv("SIRCHMUNK_WIKI_MAX_BATCHES", "32")))
        if len(batches) > max_batches:
            raise ValueError(f"document needs {len(batches)} Wiki batches; limit is {max_batches}")
        combined = {"entities": [], "topics": [], "claims": []}
        for batch in batches:
            prompt = prompt_prefix + json.dumps(batch, ensure_ascii=False)
            response = await model.achat(messages=[{"role": "user", "content": prompt}], stream=False)
            raw = (response.content or "").strip()
            if raw.startswith("```"):
                raw = raw.split("\n", 1)[1].rsplit("```", 1)[0].strip()
            result = json.loads(raw)
            if not isinstance(result, dict):
                raise ValueError("Wiki model returned a non-object")
            for key in combined:
                values = result.get(key, [])
                if not isinstance(values, list):
                    raise ValueError(f"Wiki model returned invalid {key}")
                combined[key].extend(values)
        return combined
