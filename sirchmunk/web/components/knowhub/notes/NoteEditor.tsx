'use client'
import { useEffect, useRef, useState } from 'react'
import { ApiError, errorText, type Folder } from '@/lib/knowhub'
import { notesApi, type Note, type Task } from '@/lib/notes'
import { Confirm, useDirty } from '../UI'
import { useKnowhub } from '@/context/KnowhubContext'
import MarkdownEditor from './MarkdownEditor'
const indexLabels: Record<string, string> = {
  queued: '等待索引',
  processing: '索引处理中',
  ready: '索引就绪',
  failed: '索引失败',
}
export default function NoteEditor({
  note,
  notes,
  folders,
  folderLoading,
  folderError,
  onRetryFolders,
  onDeleted,
  onSaved,
  onOpenNote,
  onOpenTask,
}: {
  note: Note
  notes: Note[]
  folders: Folder[]
  folderLoading: boolean
  folderError: string
  onRetryFolders: () => void
  onDeleted: (id: string) => void
  onSaved: (note: Note) => void
  onOpenNote: (id: string) => void
  onOpenTask: (task: Task) => void
}) {
  const { user } = useKnowhub()
  const draftKey = 'kh-note-draft:' + user?.id + ':' + note.id
  const [recovery, setRecovery] = useState<{
    title: string
    markdown: string
    revision: number
    folder_id?: string | null
  } | null>(() => {
    try {
      const v = JSON.parse(sessionStorage.getItem(draftKey) || 'null')
      return v && typeof v.title === 'string' && typeof v.markdown === 'string' ? v : null
    } catch {
      return null
    }
  })
  const [indexStatus, setIndexStatus] = useState(note.index_status)
  const [base, setBase] = useState(note),
    [title, setTitle] = useState(note.title),
    [markdown, setMarkdown] = useState(note.markdown),
    [folderId, setFolderId] = useState(note.folder_id || '')
  const [deleting, setDeleting] = useState(false)
  const [composing, setComposing] = useState(false)
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState(''),
    [auto, setAuto] = useState(false)
  const [links, setLinks] = useState<{ notes: Note[]; tasks: Task[] }>({ notes: [], tasks: [] }),
    [link, setLink] = useState(''),
    [epoch, setEpoch] = useState(0)
  const lock = useRef(false),
    live = useRef({ title, markdown, folder_id: folderId || null })
  live.current = { title, markdown, folder_id: folderId || null }
  const dirty =
    title !== base.title || markdown !== base.markdown || folderId !== (base.folder_id || '')
  useDirty(dirty)
  useEffect(() => {
    if (!dirty) {
      if (!recovery) {
        try {
          sessionStorage.removeItem(draftKey)
        } catch {}
      }
      return
    }
    if (recovery) setRecovery(null)
    try {
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({ title, markdown, folder_id: folderId || null, revision: base.revision })
      )
    } catch {
      setMessage('浏览器草稿暂存不可用，请保持页面打开并及时手工保存。')
    }
  }, [dirty, title, markdown, folderId, base.revision, draftKey, recovery])
  const editable = base.permissions.edit === true
  useEffect(() => {
    setIndexStatus(base.index_status)
    if (!['queued', 'processing'].includes(base.index_status)) return
    let active = true
    const timer = setInterval(() => {
      void notesApi
        .note(base.id)
        .then(fresh => {
          if (active && fresh.revision === base.revision) {
            setIndexStatus(fresh.index_status)
            if (!['queued', 'processing'].includes(fresh.index_status)) clearInterval(timer)
          }
        })
        .catch(e => {
          if (active) setMessage('索引状态更新失败：' + errorText(e))
        })
    }, 5000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [base.id, base.revision, base.index_status])
  useEffect(() => {
    let active = true
    notesApi
      .backlinks(note.id)
      .then(v => {
        if (active) setLinks(v)
      })
      .catch(e => {
        if (active) setError(errorText(e))
      })
    return () => {
      active = false
    }
  }, [note.id, base.revision])
  async function save() {
    if (lock.current || !editable) return
    lock.current = true
    setBusy(true)
    setError('')
    const draft = { ...live.current }
    try {
      const saved = await notesApi.saveNote(base, draft)
      setBase(saved)
      onSaved(saved)
      setRecovery(null)
      if (
        live.current.title === draft.title &&
        live.current.markdown === draft.markdown &&
        live.current.folder_id === draft.folder_id
      ) {
        try {
          sessionStorage.removeItem(draftKey)
        } catch {}
      }
      setMessage('已保存；索引状态以服务器返回为准')
    } catch (e) {
      setAuto(false)
      setError(
        e instanceof ApiError && e.status === 409
          ? '保存冲突：服务器已有更新。草稿已保留，请复制正文后重新加载并合并。'
          : `${errorText(e)}；草稿仍保留在此页面`
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!auto || !dirty || busy || error || composing) return
    const timer = setTimeout(() => void save(), 1800)
    return () => clearTimeout(timer)
  }, [auto, dirty, title, markdown, folderId, busy, error, composing])
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        if (dirty) void save()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [base, dirty, editable])
  const outgoing = notes.filter(
    n =>
      n.id !== note.id &&
      (markdown.includes(`note=${encodeURIComponent(n.id)}`) ||
        markdown.includes(`[[${n.id}]]`) ||
        markdown.includes(`[[${n.id}|`))
  )
  return (
    <section
      className="kn-note"
      onCompositionStartCapture={() => setComposing(true)}
      onCompositionEndCapture={() => setComposing(false)}
    >
      <div className="kn-toolbar">
        <span>
          笔记 · 索引 {indexLabels[indexStatus] || indexStatus || '未知'} · 版本 {base.revision}
        </span>
        <div>
          <button
            className="danger"
            disabled={!base.permissions.delete || busy}
            onClick={() => setDeleting(true)}
          >
            删除笔记
          </button>
          <label>
            <input
              type="checkbox"
              checked={auto}
              disabled={!editable}
              onChange={e => setAuto(e.target.checked)}
            />{' '}
            自动保存
          </label>
          <button disabled={!editable || busy || !dirty} onClick={() => void save()}>
            {busy ? '保存中…' : dirty ? '保存修改' : '已保存'}
          </button>
        </div>
      </div>
      {recovery && (
        <div className="kn-preview">
          <p>
            发现此浏览器暂存的未保存草稿（基于版本 {recovery.revision}）。可恢复后核对，再手工保存。
          </p>
          <button
            disabled={!editable}
            onClick={() => {
              setTitle(recovery.title)
              setMarkdown(recovery.markdown)
              if (recovery.folder_id !== undefined) setFolderId(recovery.folder_id || '')
              setEpoch(v => v + 1)
              setRecovery(null)
            }}
          >
            恢复草稿
          </button>
          <button
            onClick={() => {
              try {
                sessionStorage.removeItem(draftKey)
              } catch {}
              setRecovery(null)
            }}
          >
            丢弃暂存草稿
          </button>
        </div>
      )}
      {error && (
        <div className="kn-error" role="alert">
          {error}
          <button
            onClick={async () => {
              if (dirty && !window.confirm('重新加载会放弃当前草稿，继续？')) return
              try {
                const fresh = await notesApi.note(note.id)
                setBase(fresh)
                setTitle(fresh.title)
                setMarkdown(fresh.markdown)
                setFolderId(fresh.folder_id || '')
                setEpoch(v => v + 1)
                setError('')
                onSaved(fresh)
              } catch (e) {
                setError(errorText(e))
              }
            }}
          >
            重新加载服务器版本
          </button>
        </div>
      )}
      <p role="status" className="kn-muted">
        {dirty ? '有未保存修改' : message || '正文与服务器一致'}
      </p>
      <label className="kn-label">
        笔记标题
        <input value={title} readOnly={!editable} onChange={e => setTitle(e.target.value)} />
      </label>
      <label className="kn-label">
        所在文件夹
        <select
          aria-label="所在文件夹"
          value={folderId}
          disabled={!editable || busy || folderLoading || Boolean(folderError)}
          onChange={e => setFolderId(e.target.value)}
        >
          <option value="">知识库根目录</option>
          {folderId && !folders.some(f => f.id === folderId) && (
            <option value={folderId}>当前文件夹（不在可选列表）</option>
          )}
          {folders.map(f => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      {folderLoading && (
        <p role="status" className="kn-muted">
          正在加载可访问文件夹…
        </p>
      )}
      {folderError && (
        <p className="kn-error" role="alert">
          文件夹加载失败：{folderError}
          <button onClick={onRetryFolders}>重试文件夹</button>
        </p>
      )}
      <p className="kn-muted">选择目标文件夹后点击保存；服务器将验证目标文件夹的权限。</p>
      <MarkdownEditor
        key={`${note.id}:${epoch}`}
        noteId={note.id}
        value={markdown}
        onChange={setMarkdown}
        readOnly={!editable}
      />
      <div className="kn-links">
        <label className="kn-label">
          关联笔记
          <select value={link} disabled={!editable} onChange={e => setLink(e.target.value)}>
            <option value="">选择当前库的笔记</option>
            {notes
              .filter(n => n.id !== note.id)
              .map(n => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
          </select>
        </label>
        <button
          disabled={!link || !editable}
          onClick={() => {
            const n = notes.find(n => n.id === link)
            if (n) {
              setMarkdown(v => `${v}\n\n[[${n.id}|${n.title}]]`)
              setEpoch(v => v + 1)
              setLink('')
            }
          }}
        >
          插入双向链接
        </button>
      </div>
      <div className="kn-link-columns">
        <div>
          <h3>链接到</h3>
          {outgoing.length ? (
            outgoing.map(n => (
              <button key={n.id} onClick={() => onOpenNote(n.id)}>
                {n.title}
              </button>
            ))
          ) : (
            <p className="kn-muted">暂无外链</p>
          )}
        </div>
        <div>
          <h3>反向链接</h3>
          {links.notes.map(n => (
            <button key={n.id} onClick={() => onOpenNote(n.id)}>
              {n.title}
            </button>
          ))}
          {links.tasks.map(t => (
            <button key={t.id} onClick={() => onOpenTask(t)}>
              待办：{t.title}
            </button>
          ))}
          {!links.notes.length && !links.tasks.length && (
            <p className="kn-muted">暂无可访问的反链</p>
          )}
        </div>
      </div>
      {deleting && (
        <Confirm
          title="删除此笔记？"
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            if (lock.current) throw new Error('请等待保存完成后重试')
            await notesApi.deleteNote(base)
            try {
              sessionStorage.removeItem(draftKey)
            } catch {}
            onDeleted(base.id)
          }}
        >
          仅删除“{base.title}”这条笔记及其笔记记录。未保存修改将丢弃；不会删除知识库中其他原有文件。
        </Confirm>
      )}
    </section>
  )
}
