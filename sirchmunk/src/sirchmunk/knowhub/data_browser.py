"""Administrator data inspection: bounded reads, fixed columns, existing library ACLs."""
from fastapi import Request, Query

from .database import configuration
from .identity import get_user
from .store import ApiError


# Credentials, sessions, model keys and message bodies are deliberately absent.
TABLES = {
    'libraries': ('知识库', 'id,name,space,owner_id,created_at,updated_at', 'name'),
    'folders': ('文件夹', 'id,library_id,parent_id,name', 'name'),
    'kh_sources': ('文件', 'id,library_id,folder_id,name,mime,size,current_version,updated_at', 'name'),
    'kh_notes': ('笔记', 'id,library_id,folder_id,title,revision,source_id,updated_at', 'title'),
    'kh_tasks': ('待办', 'id,library_id,title,status,priority,quadrant,start_at,due_at,revision,updated_at', 'title'),
    'kh_calendar_events': ('日程', 'id,library_id,title,start_at,end_at,all_day,revision,updated_at', 'title'),
}


def scope(store, user, table):
    store.require_admin(store.current_user(user))
    if table not in TABLES:
        raise ApiError('UNAVAILABLE')
    column = 'id' if table == 'libraries' else 'library_id'
    where = f'''{column} IN (SELECT l.id FROM libraries l WHERE (l.space='company' OR l.owner_id=?)
        AND NOT EXISTS (SELECT 1 FROM library_tombstones t WHERE t.library_id=l.id))'''
    if table in ('kh_sources', 'kh_notes', 'kh_tasks'):
        where += ' AND deleted=0'
    return where, [user['id']]


def overview(store, user):
    store.require_admin(store.current_user(user))
    config = configuration(store.root)
    engine = getattr(store.db, 'engine', 'sqlite')
    connection = {}
    if engine == 'postgresql':
        from psycopg.conninfo import conninfo_to_dict
        parsed = conninfo_to_dict(config['dsn'])
        connection = {key: parsed.get(key, '') for key in ('host', 'port', 'dbname', 'user')}
    tables = []
    for table, (label, columns, _) in TABLES.items():
        where, args = scope(store, user, table)
        count = store.one(f'SELECT COUNT(*) AS n FROM {table} WHERE {where}', args)['n']
        tables.append({'name': table, 'label': label, 'count': count, 'columns': columns.split(',')})
    return {'engine': engine, 'schema': getattr(store.db, 'schema', 'main'), 'connection': connection,
            'data_root': str(store.root),
            'database_directory': config.get('managed_cluster', {}).get('data_dir') if isinstance(config.get('managed_cluster'), dict) else None,
            'originals_directory': str(store.root/'originals'), 'attachments_directory': str(store.root/'note-assets'),
            'tables': tables}


def records(store, user, table, page=1, page_size=25, q=''):
    where, args = scope(store, user, table)
    if page < 1 or not 1 <= page_size <= 100 or len(q) > 200:
        raise ApiError('INVALID_INPUT', '分页或搜索参数无效', 422)
    _, columns, search_column = TABLES[table]
    if q:
        where += f' AND LOWER({search_column}) LIKE ?'
        args.append('%' + q.lower() + '%')
    total = store.one(f'SELECT COUNT(*) AS n FROM {table} WHERE {where}', args)['n']
    rows = store.all(f'SELECT {columns} FROM {table} WHERE {where} ORDER BY id LIMIT ? OFFSET ?',
                     (*args, page_size, (page-1)*page_size))
    return {'items': [{key: value[:500] if isinstance(value, str) else value for key, value in row.items()} for row in rows],
            'total': total, 'page': page, 'page_size': page_size, 'columns': columns.split(',')}


def register(app, store):
    @app.get('/api/kh/admin/data')
    def data_overview(request: Request):
        return {'data': overview(store, get_user(request))}

    @app.get('/api/kh/admin/data/{table}')
    def table_records(table: str, request: Request, page: int = Query(1, ge=1),
                      page_size: int = Query(25, ge=1, le=100), q: str = Query('', max_length=200)):
        return {'data': records(store, get_user(request), table, page, page_size, q)}
