"""Cookie-authenticated REST and resumable SSE for the built-in Bot engine."""
import asyncio
import json

from fastapi import Request
from fastapi.responses import StreamingResponse

from .content import json_body
from .identity import get_user
from .store import ApiError


def register(app, service):
    engine = service.runtime

    def actor(request, library_id):
        user = get_user(request)
        engine.authorize(user, library_id, request.cookies.get('kh_session', ''))
        return user

    @app.get('/api/kh/bot/state')
    async def state(request: Request, library_id: str):
        return {'data': engine.state(actor(request, library_id), library_id)}

    @app.get('/api/kh/bot/status')
    async def native_status(request: Request, library_id: str):
        """Health/capability status for the KB-owned Bot, independent of DSH."""
        user = actor(request, library_id)
        return {'data': {**engine.status(user, library_id, request.cookies.get('kh_session', '')),
                         'feature': 'knowledge-base-bot', 'legacy_dsh_plugin': False}}

    @app.post('/api/kh/bot/bots')
    async def create_bot(request: Request):
        value = await json_body(request); library_id = value.get('library_id')
        return {'data': engine.create_bot(actor(request, library_id), library_id, value)}

    @app.patch('/api/kh/bot/bots/{bot_id}')
    async def update_bot(bot_id: str, request: Request, library_id: str):
        return {'data': engine.update_bot(actor(request, library_id), library_id, bot_id, await json_body(request))}

    @app.delete('/api/kh/bot/bots/{bot_id}')
    async def delete_bot(bot_id: str, request: Request, library_id: str):
        return {'data': engine.delete_bot(actor(request, library_id), library_id, bot_id)}

    @app.post('/api/kh/bot/groups')
    async def create_group(request: Request):
        value = await json_body(request); library_id = value.get('library_id')
        return {'data': engine.create_group(actor(request, library_id), library_id, value)}

    @app.post('/api/kh/bot/conversations')
    async def create_conversation(request: Request):
        value = await json_body(request); library_id = value.get('library_id')
        return {'data': engine.create_conversation(actor(request, library_id), library_id, value)}

    @app.get('/api/kh/bot/conversations/{conversation_id}')
    async def conversation(conversation_id: str, request: Request, library_id: str):
        return {'data': engine.conversation(actor(request, library_id), library_id, conversation_id)}

    @app.post('/api/kh/bot/conversations/{conversation_id}/messages')
    async def message(conversation_id: str, request: Request):
        value = await json_body(request); library_id = value.get('library_id')
        return {'data': await engine.start(actor(request, library_id), library_id,
            request.cookies.get('kh_session', ''), conversation_id, value.get('content'))}

    @app.post('/api/kh/bot/turns/{turn_id}/cancel')
    async def cancel(turn_id: str, request: Request):
        value = await json_body(request); library_id = value.get('library_id')
        return {'data': await engine.cancel(actor(request, library_id), library_id, turn_id)}

    @app.get('/api/kh/bot/turns/{turn_id}/events')
    async def events(turn_id: str, request: Request, library_id: str, after: int = 0):
        user = actor(request, library_id)
        engine.turn(user, library_id, turn_id)
        try:
            cursor = max(0, after, int(request.headers.get('last-event-id', '0')))
        except ValueError:
            raise ApiError('INVALID_INPUT', '事件游标无效', 422) from None

        async def stream():
            nonlocal cursor
            try:
                while True:
                    # Every poll rechecks the cookie, live account/library and source dependencies.
                    current = actor(request, library_id)
                    turn = engine.turn(current, library_id, turn_id)
                    rows = engine.store.all('SELECT * FROM kh_native_bot_events WHERE turn_id=? AND id>? ORDER BY id LIMIT 100',
                        (turn_id, cursor))
                    for row in rows:
                        cursor = row['id']
                        payload = {'id': cursor, 'type': row['type'], 'data': json.loads(row['data'])}
                        yield f'id: {cursor}\nevent: {row["type"]}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n'
                    if turn['status'] not in ('queued', 'running') and len(rows) < 100:
                        if not rows or rows[-1]['type'] != 'done':
                            yield 'event: done\ndata: ' + json.dumps({'type': 'done', 'data': {'turn_id': turn_id, 'status': turn['status']}}) + '\n\n'
                        break
                    if await request.is_disconnected():
                        break
                    if not rows:
                        yield ': keepalive\n\n'
                        await asyncio.sleep(.2)
            except ApiError as exc:
                yield 'event: error\ndata: ' + json.dumps({'type': 'error', 'data': {'code': exc.code, 'message': exc.message}}) + '\n\n'
        return StreamingResponse(stream(), media_type='text/event-stream',
            headers={'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'})
