'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useKnowhub } from '@/context/KnowhubContext'
import { errorText, type Folder } from '@/lib/knowhub'
import {
  notesApi,
  type Note,
  type TaskTable,
  type Task,
  type Summary,
  type TaskStatus,
} from '@/lib/notes'
import { Title, Loading, ErrorBox, Modal } from '../UI'
import NoteEditor from './NoteEditor'
import TaskViews from './TaskViews'
import TaskDetail from './TaskDetail'
import FieldSettings from './FieldSettings'
import { useLibraryCapabilities, LibraryCapabilities } from './LibraryCapabilities'
import './notes.css'
function params() {
  return new URLSearchParams(window.location.search)
}
export default function NotesWorkspace() {
  const { library, libraries, selectLibrary } = useKnowhub()
  const searchParams = useSearchParams()
  const [notes, setNotes] = useState<Note[]>([]),
    [tables, setTables] = useState<TaskTable[]>([]),
    [tasks, setTasks] = useState<Task[]>([]),
    [summary, setSummary] = useState<Summary | null>(null)
  const capabilities = useLibraryCapabilities(library?.id)
  const { bots, skills } = capabilities
  const [folders, setFolders] = useState<Folder[]>([])
  const [folderError, setFolderError] = useState('')
  const [folderLoading, setFolderLoading] = useState(false)
  const [folderReload, setFolderReload] = useState(0)
  const [noteId, setNoteId] = useState(''),
    [tableId, setTableId] = useState(''),
    [queryTaskId, setQueryTaskId] = useState(''),
    [area, setArea] = useState<'notes' | 'tasks'>('notes'),
    [view, setView] = useState('table')
  const [loading, setLoading] = useState(true),
    [taskLoading, setTaskLoading] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [detail, setDetail] = useState<Task | null>(null),
    [fields, setFields] = useState(false),
    [create, setCreate] = useState<'note' | 'table' | 'task' | null>(null),
    [name, setName] = useState(''),
    [taskPriority, setTaskPriority] = useState<'high' | 'medium' | 'low'>('medium'),
    [taskDueAt, setTaskDueAt] = useState('')
  const [reload, setReload] = useState(0)
  const note = notes.find(n => n.id === noteId),
    table = tables.find(t => t.id === tableId)
  const activeTable = useRef('')
  activeTable.current = (library?.id || '') + ':' + tableId
  const lastLocation = useRef(window.location.href)
  const openedTaskLink = useRef('')
  const readLocation = useCallback(() => {
    lastLocation.current = window.location.href
    const q = params()
    setNoteId(q.get('note') || '')
    setTableId(q.get('table') || '')
    setQueryTaskId(q.get('task') || '')
    openedTaskLink.current = ''
    setDetail(null)
    setArea(q.has('table') || q.has('view') ? 'tasks' : 'notes')
    const v = q.get('view')
    setView(v === 'board' || v === 'progress' ? v : 'table')
  }, [])
  useEffect(() => {
    readLocation()
    const onPop = () => {
      const oldLibrary = new URL(lastLocation.current).searchParams.get('library')
      if (
        params().get('library') === oldLibrary &&
        !window.dispatchEvent(new Event('kh-before-navigate', { cancelable: true }))
      ) {
        window.history.pushState(null, '', lastLocation.current)
        return
      }
      readLocation()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [readLocation])
  useEffect(() => {
    const requested = searchParams.get('library')
    if (requested && requested !== library?.id && libraries.some(item => item.id === requested)) {
      selectLibrary(requested, { replace: true })
      return
    }
    if (window.location.href !== lastLocation.current) readLocation()
  }, [searchParams, library?.id, libraries, readLocation])
  useEffect(() => {
    if (!library) {
      setLoading(false)
      return
    }
    let active = true
    setLoading(true)
    setError('')
    setNotes([])
    setTables([])
    setTasks([])
    setDetail(null)
    void Promise.allSettled([notesApi.notes(library.id), notesApi.tables(library.id)]).then(
      result => {
        if (!active) return
        const [n, t] = result
        if (n.status === 'fulfilled') setNotes(n.value)
        if (t.status === 'fulfilled') setTables(t.value)
        const errors = result.flatMap((r, i) =>
          r.status === 'rejected' ? [`${['笔记', '待办表'][i]}：${errorText(r.reason)}`] : []
        )
        setError(errors.join('；'))
        setLoading(false)
      }
    )
    return () => {
      active = false
    }
  }, [library?.id, reload])
  useEffect(() => {
    setFolders([])
    setFolderError('')
    if (!library) {
      setFolderLoading(false)
      return
    }
    let active = true
    setFolderLoading(true)
    void notesApi
      .folders(library.id)
      .then(values => {
        if (active) setFolders(values)
      })
      .catch(e => {
        if (active) setFolderError(errorText(e))
      })
      .finally(() => {
        if (active) setFolderLoading(false)
      })
    return () => {
      active = false
    }
  }, [library?.id, folderReload])
  function deletedNote(value: string) {
    setNotes(old => old.filter(n => n.id !== value))
    setNoteId('')
    const url = new URL(window.location.href)
    url.searchParams.delete('note')
    window.history.replaceState(null, '', url)
    lastLocation.current = url.href
  }
  const refreshTasks = useCallback(async () => {
    if (!tableId) return
    const scope = activeTable.current
    const result = await Promise.allSettled([notesApi.tasks(tableId), notesApi.summary(tableId)])
    if (activeTable.current !== scope) return
    if (result[0].status === 'fulfilled') setTasks(result[0].value)
    if (result[1].status === 'fulfilled') setSummary(result[1].value)
    else setSummary(null)
    const failure = result.find(r => r.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
  }, [tableId])
  useEffect(() => {
    if (!tableId || !tables.some(t => t.id === tableId)) {
      setTasks([])
      setSummary(null)
      return
    }
    let active = true
    setTaskLoading(true)
    setTasks([])
    setSummary(null)
    void Promise.allSettled([notesApi.tasks(tableId), notesApi.summary(tableId)]).then(([t, s]) => {
      if (!active) return
      if (t.status === 'fulfilled') {
        setTasks(t.value)
        if (queryTaskId) {
          const key = (library?.id || '') + ':' + tableId + ':' + queryTaskId
          if (openedTaskLink.current !== key) {
            openedTaskLink.current = key
            const linked = t.value.find(
              task =>
                task.id === queryTaskId &&
                task.table_id === tableId &&
                task.library_id === library?.id &&
                task.permissions.read !== false
            )
            if (linked) setDetail(linked)
            else setError('此待办不存在或没有访问权限。')
          }
        }
      } else setError(errorText(t.reason))
      if (s.status === 'fulfilled') setSummary(s.value)
      else setError(errorText(s.reason))
      setTaskLoading(false)
    })
    return () => {
      active = false
    }
  }, [tableId, tables, queryTaskId, library?.id])
  function navigate(values: { note?: string; table?: string; view?: string }) {
    if (!window.dispatchEvent(new Event('kh-before-navigate', { cancelable: true }))) return
    const url = new URL(window.location.href)
    for (const k of ['note', 'table', 'task', 'view']) url.searchParams.delete(k)
    if (library) url.searchParams.set('library', library.id)
    Object.entries(values).forEach(([k, v]) => {
      if (v) url.searchParams.set(k, v)
    })
    window.history.pushState(null, '', url)
    readLocation()
    setDetail(null)
  }
  const savedNote = (n: Note) => setNotes(old => old.map(v => (v.id === n.id ? n : v)))
  const savedTask = (t: Task) => {
    setTasks(old => old.map(v => (v.id === t.id ? t : v)))
    void refreshTasks().catch(e => setError(errorText(e)))
  }
  async function move(task: Task, status: TaskStatus) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      savedTask(await notesApi.saveTask(task, { status }))
    } catch (e) {
      setError(`${errorText(e)}；状态未变更，请重新加载后重试。`)
    } finally {
      setBusy(false)
    }
  }
  async function createRecord() {
    if (!library || !name.trim()) return
    setBusy(true)
    setError('')
    try {
      if (create === 'note') {
        const n = await notesApi.createNote(library.id, name.trim())
        setNotes(v => [n, ...v])
        navigate({ note: n.id })
      } else if (create === 'table') {
        const t = await notesApi.createTable(library.id, name.trim())
        setTables(v => [...v, t])
        navigate({ table: t.id })
      } else if (create === 'task' && table) {
        const t = await notesApi.createTask(table.id, name.trim(), {
          priority: taskPriority,
          due_at: taskDueAt || null,
        })
        setTasks(v => [...v, t])
        setDetail(t)
        void refreshTasks().catch(e => setError(errorText(e)))
      }
      setCreate(null)
      setName('')
      setTaskPriority('medium')
      setTaskDueAt('')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  if (!library)
    return (
      <div className="kn-workspace">
        <Title title="笔记与待办" description="请先选择一个知识库。" />
      </div>
    )
  return (
    <div className="kn-workspace">
      <Title
        title="笔记与待办"
        description={`${library.name} · 记录知识，推进工作`}
        actions={
          <button
            onClick={() => {
              if (window.dispatchEvent(new Event('kh-before-navigate', { cancelable: true })))
                setReload(v => v + 1)
            }}
            disabled={loading}
          >
            刷新列表
          </button>
        }
      />
      {error && (
        <ErrorBox
          error={error}
          retry={() => {
            if (window.dispatchEvent(new Event('kh-before-navigate', { cancelable: true })))
              setReload(v => v + 1)
          }}
        />
      )}
      <div className="kn-tabs" role="group" aria-label="工作区">
        <button aria-pressed={area === 'notes'} onClick={() => navigate({ note: noteId })}>
          笔记
        </button>
        <button
          aria-pressed={area === 'tasks'}
          onClick={() => navigate({ table: tableId || tables[0]?.id, view })}
        >
          待办
        </button>
      </div>
      {loading ? (
        <Loading />
      ) : (
        <div className="kn-layout">
          <aside className="kn-sidebar">
            <div className="kn-toolbar">
              <h2>{area === 'notes' ? '笔记' : '待办表'}</h2>
              <button
                disabled={!library.permissions.upload && !library.permissions.edit}
                onClick={() => {
                  setName('')
                  setTaskPriority('medium')
                  setTaskDueAt('')
                  setCreate(area === 'notes' ? 'note' : 'table')
                }}
              >
                新建
              </button>
            </div>
            {(area === 'notes' ? notes : tables).map(v => (
              <button
                className="kn-list-item"
                key={v.id}
                aria-current={(area === 'notes' ? noteId : tableId) === v.id ? 'page' : undefined}
                onClick={() => navigate(area === 'notes' ? { note: v.id } : { table: v.id, view })}
              >
                {v.title}
              </button>
            ))}
            {!(area === 'notes' ? notes : tables).length && (
              <p className="kn-muted">暂无{area === 'notes' ? '笔记' : '待办表'}，可从新建开始。</p>
            )}
          </aside>
          <main className="kn-main">
            {area === 'notes' ? (
              note ? (
                <NoteEditor
                  key={note.id}
                  note={note}
                  notes={notes}
                  folders={folders}
                  folderLoading={folderLoading}
                  folderError={folderError}
                  onRetryFolders={() => setFolderReload(v => v + 1)}
                  onDeleted={deletedNote}
                  onSaved={savedNote}
                  onOpenNote={id => navigate({ note: id })}
                  onOpenTask={t => {
                    navigate({ table: t.table_id })
                    setDetail(t)
                  }}
                />
              ) : (
                <div className="kn-empty">
                  {noteId ? '此笔记不存在或没有访问权限。' : '选择一篇笔记，或新建记录。'}
                </div>
              )
            ) : table ? (
              <>
                <div className="kn-toolbar">
                  <h2>{table.title}</h2>
                  <div>
                    <button disabled={!table.permissions.edit} onClick={() => setFields(true)}>
                      自定义字段
                    </button>
                    <button
                      disabled={!table.permissions.edit}
                      onClick={() => {
                        setName('')
                        setTaskPriority('medium')
                        setTaskDueAt('')
                        setCreate('task')
                      }}
                    >
                      新增待办
                    </button>
                  </div>
                </div>
                {taskLoading ? (
                  <Loading />
                ) : (
                  <TaskViews
                    tasks={tasks}
                    table={table}
                    summary={summary}
                    view={view}
                    onView={v => navigate({ table: table.id, view: v })}
                    onOpen={setDetail}
                    onMove={(t, s) => void move(t, s)}
                    busy={busy}
                  />
                )}
              </>
            ) : (
              <div className="kn-empty">
                {tableId ? '此待办表不存在或没有访问权限。' : '选择或新建一张待办表。'}
              </div>
            )}
          </main>
        </div>
      )}
      <LibraryCapabilities value={capabilities} />
      {detail && table && (
        <TaskDetail
          key={detail.id}
          task={detail}
          table={table}
          notes={notes}
          bots={bots}
          skills={skills}
          onSaved={savedTask}
          onClose={() => setDetail(null)}
          onOpenNote={id => navigate({ note: id })}
        />
      )}
      {fields && table && (
        <FieldSettings
          table={table}
          onClose={() => setFields(false)}
          onSaved={t => setTables(v => v.map(x => (x.id === t.id ? t : x)))}
        />
      )}
      {create && (
        <Modal
          title={create === 'note' ? '新建笔记' : create === 'table' ? '新建待办表' : '新建待办'}
          onClose={() => {
            if (!busy) setCreate(null)
          }}
        >
          <div className="kn-workspace">
            {error && (
              <p role="alert" className="kn-error">
                {error}
              </p>
            )}
            <form
              onSubmit={e => {
                e.preventDefault()
                void createRecord()
              }}
            >
              <label className="kn-label">
                名称
                <input
                  autoFocus
                  required
                  maxLength={300}
                  value={name}
                  disabled={busy}
                  onChange={e => setName(e.target.value)}
                />
              </label>
              {create === 'task' && (
                <>
                  <label className="kn-label">
                    优先级
                    <select value={taskPriority} onChange={e => setTaskPriority(e.target.value as typeof taskPriority)}>
                      <option value="high">高优先级</option>
                      <option value="medium">普通</option>
                      <option value="low">低优先级</option>
                    </select>
                  </label>
                  <label className="kn-label">
                    截止日期
                    <input type="date" value={taskDueAt} onChange={e => setTaskDueAt(e.target.value)} />
                  </label>
                </>
              )}
              <button type="submit" disabled={busy || !name.trim()}>
                {busy ? '正在创建…' : '创建'}
              </button>
            </form>
          </div>
        </Modal>
      )}
    </div>
  )
}
