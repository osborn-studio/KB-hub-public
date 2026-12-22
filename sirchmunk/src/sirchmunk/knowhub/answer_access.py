"""AI reads require both visibility and answer permission.

The context is internal, never derived from an HTTP header. It propagates to
async tasks, asyncio.to_thread and the in-process Bot API bridge, and is reset
on every exit. Ordinary browser reads keep their existing visibility rules.
"""
from contextvars import ContextVar
from functools import wraps
from inspect import iscoroutinefunction

answer_read = ContextVar('knowhub_answer_read', default=False)


def answer_access(function):
    if iscoroutinefunction(function):
        @wraps(function)
        async def wrapped(*args, **kwargs):
            token = answer_read.set(True)
            try:
                return await function(*args, **kwargs)
            finally:
                answer_read.reset(token)
    else:
        @wraps(function)
        def wrapped(*args, **kwargs):
            token = answer_read.set(True)
            try:
                return function(*args, **kwargs)
            finally:
                answer_read.reset(token)
    return wrapped
