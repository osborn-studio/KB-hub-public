"""Compatibility surface for callers of the retired embedded assistant.

KnowHub's current assistant is the in-process ``BotEngine``. A few older
integrations still import ``RuntimeManager`` and use its cleanup operation
during shutdown, so this module keeps that small lifecycle contract without
loading the removed per-login process launcher into the native Bot path.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
import time


@dataclass
class Instance:
    """Metadata retained for an old embedded assistant instance."""

    scope: str
    user_id: str
    library_id: str
    session_hash: str
    base_url: str
    client: object
    process: object
    last_used: float
    token_hash: str | None = None


class RuntimeManager:
    """Minimal compatibility manager for retired frame integrations."""

    def __init__(self, assistant):
        self.assistant = assistant
        self.instances: dict[str, Instance] = {}

    async def reap_unavailable(self):
        """Close instances whose login session is gone or process exited."""

        store = self.assistant.store
        for scope, instance in list(self.instances.items()):
            session = store.one(
                'SELECT 1 FROM sessions WHERE token_hash=? AND user_id=? AND expires_at>? ',
                (instance.session_hash, instance.user_id, time.time()),
            )
            process_exited = instance.process.poll() is not None
            if session and not process_exited:
                continue
            if not process_exited:
                terminate = getattr(instance.process, 'terminate', None)
                if terminate:
                    terminate()
                wait = getattr(instance.process, 'wait', None)
                if wait:
                    try:
                        wait(timeout=2)
                    except (OSError, TimeoutError):
                        kill = getattr(instance.process, 'kill', None)
                        if kill:
                            kill()
            close = getattr(instance.client, 'aclose', None)
            if close:
                result = close()
                if asyncio.iscoroutine(result):
                    await result
            self.instances.pop(scope, None)


__all__ = ['Instance', 'RuntimeManager']
