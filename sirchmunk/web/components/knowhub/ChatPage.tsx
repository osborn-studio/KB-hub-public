'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import {
  MessageSquare,
  Plus,
  Send,
  Square,
  SlidersHorizontal,
  Trash2,
  Pencil,
  Bot,
  X,
  FolderClosed,
  FileText,
  Globe2,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  LoaderCircle,
} from 'lucide-react'
import { useKnowhub } from '@/context/KnowhubContext'
import {
  api,
  Citation,
  ChatAttachment,
  FileCapability,
  Conversation,
  errorText,
  Folder,
  list,
  Message,
  patch,
  post,
  remove,
  Source,
  streamMessage,
  useQuery,
  useResource,
} from '@/lib/knowhub'
import {
  CloseButton,
  Badge,
  Confirm,
  Empty,
  ErrorBox,
  Loading,
  Markdown,
  Modal,
  useDirty,
} from './UI'
import { SourceContent } from './SourceDrawer'
import ChatAnswer from './ChatAnswer'
import ChatHistory from './ChatHistory'
import ChatWelcome from './ChatWelcome'
import LanguageContent from './LanguageContent'
import VoiceInput from './VoiceInput'
const MIN_HISTORY_WIDTH = 192
const MAX_HISTORY_WIDTH = 420

export default function ChatPage() {
  const kh = useKnowhub()
  const query = useQuery()
  const history = useResource<Conversation[]>('/conversations')
  const system = useResource<{ model_available?: boolean; qa_model_available?: boolean }>('/system')
  const [selected, setSelected] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [search, setSearch] = useState('')
  const [historyCollapsed, setHistoryCollapsed] = useState(false)
  const workspace = useRef<HTMLDivElement>(null)
  const historyPane = useRef<HTMLElement>(null)
  const historyResize = useRef<HTMLDivElement>(null)
  const resizeOrigin = useRef<{x: number; width: number} | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [webSearch, setWebSearch] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadStatus, setUploadStatus] = useState('')
  const [voiceBusy, setVoiceBusy] = useState(false)
  const [combineLibrary, setCombineLibrary] = useState(false)
  const [attachmentPolling, setAttachmentPolling] = useState(false)
  const [draggingFiles, setDraggingFiles] = useState(false)
  const dragDepth = useRef(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const capabilities = useResource<FileCapability[]>('/file-capabilities')
  const attachments = useResource<ChatAttachment[]>(selected ? `/conversations/${selected}/attachments` : null, attachmentPolling ? 2000 : 0)
  const attached = list(attachments.data)
  const attachmentIds = attached.filter(a => a.source && a.status !== 'unavailable').map(a => a.id)
  function clearFileDrag() {
    dragDepth.current = 0
    setDraggingFiles(false)
  }
  useEffect(() => {
    window.addEventListener('dragend', clearFileDrag)
    window.addEventListener('drop', clearFileDrag)
    window.addEventListener('blur', clearFileDrag)
    return () => {
      window.removeEventListener('dragend', clearFileDrag)
      window.removeEventListener('drop', clearFileDrag)
      window.removeEventListener('blur', clearFileDrag)
    }
  }, [])
  useEffect(() => {
    setAttachmentPolling(attached.some(a => a.source && !['success','failed'].includes(a.source.source_status)))
    if (attached.length) setWebSearch(false)
  }, [attachments.data])
  const webConfig = useResource<{enabled:boolean; configured:boolean}>('/web-search/config')
  const [error, setError] = useState('')
  const [scopeOpen, setScopeOpen] = useState(false)
  const [scope, setScope] = useState<{
    library_ids: string[]
    source_ids: string[]
    folder_ids: string[]
  }>({ library_ids: [], source_ids: [], folder_ids: [] })
  const [citation, setCitation] = useState<Citation | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [card, setCard] = useState<Message | null>(null)
  const [rename, setRename] = useState(false)
  const [title, setTitle] = useState('')
  const abort = useRef<AbortController | null>(null)
  const current = useRef('')
  const viewEpoch = useRef(0)
  const restored = useRef(false)
  const streamingId = useRef('')
  const scopeInitialized = useRef(false)
  const messagePane = useRef<HTMLDivElement>(null)
  const followMessages = useRef(true)
  useDirty(!!draft)
  const sessionKey = `kh-last-conversation:${kh.user?.id || ''}`
  function remember(id: string) {
    try { if (id) sessionStorage.setItem(sessionKey,id); else sessionStorage.removeItem(sessionKey) } catch {}
  }
  useEffect(() => {
    try { setHistoryCollapsed(localStorage.getItem('kh-history-collapsed') === 'true') } catch {}
  }, [])
  function toggleHistory() {
    const value = !historyCollapsed
    setHistoryCollapsed(value)
    try { localStorage.setItem('kh-history-collapsed',String(value)) } catch {}
  }
  function resizeHistory(width: number) {
    const available = workspace.current?.clientWidth ?? 0
    const upper = Math.max(MIN_HISTORY_WIDTH, Math.min(MAX_HISTORY_WIDTH, Math.floor(available * 0.34)))
    const next = Math.min(upper, Math.max(MIN_HISTORY_WIDTH, Math.round(width)))
    workspace.current?.style.setProperty('--kh-history-width', `${next}px`)
    historyResize.current?.setAttribute('aria-valuenow', String(next))
  }
  const qaUnavailable = system.data ? system.data.qa_model_available === false || system.data.model_available === false : false
  useEffect(() => {
    if (!selected && !scopeInitialized.current && kh.libraries.length) {
      scopeInitialized.current = true
      // useQuery hydrates in an effect. Libraries may already be cached during
      // client navigation, so its first empty value must not widen an explicit scope.
      const scopeQuery = new URLSearchParams(window.location.search)
      const requested = scopeQuery.get('library')
      setScope({
        library_ids: requested ? [requested] : kh.libraries.filter(l => l.permissions.answer).map(l => l.id),
        source_ids: scopeQuery.get('source')
          ? [scopeQuery.get('source')!]
          : scopeQuery.get('sources')?.split(',').filter(Boolean) || [],
        folder_ids: scopeQuery.get('folder') ? [scopeQuery.get('folder')!] : [],
      })
    }
  }, [kh.libraries, query, selected])
  useEffect(() => {
    if (!kh.user || restored.current) return
    restored.current = true
    const params = new URLSearchParams(window.location.search)
    let id = params.get('conversation')
    if (!id && !['library','source','sources','folder'].some(key => params.has(key))) {
      try { id = sessionStorage.getItem(sessionKey) } catch {}
    }
    if (id) void open(id)
  }, [kh.user])
  useEffect(() => {
    const pane = messagePane.current
    if (pane && followMessages.current) pane.scrollTop = pane.scrollHeight
  }, [messages])
  useEffect(
    () => () => {
      viewEpoch.current++
      current.current = ''
      abort.current?.abort()
    },
    []
  )
  async function open(id: string) {
    viewEpoch.current++
    followMessages.current = true
    abort.current?.abort()
    streamingId.current = ''
    setBusy(false)
    setStatus('')
    setDraft('')
    setSelected(id)
    current.current = id
    setError('')
    setMessages([])
    try {
      const c = await api<Conversation>(`/conversations/${id}`)
      if (current.current !== id) return
      scopeInitialized.current = true
      setCitation(null)
      setMessages(c.messages || [])
      setBusy((c.messages || []).some(m => m.status === 'running'))
      remember(id)
      const lastWeb = [...(c.messages || [])].reverse().find(m => m.role === 'assistant')
      setWebSearch(lastWeb ? !!lastWeb.web_search?.enabled : !!c.enable_web_search)
      setScope({
        library_ids: c.library_ids || [],
        source_ids: c.source_ids || [],
        folder_ids: c.folder_ids || [],
      })
      setTitle(c.title)
      const u = new URL(window.location.href)
      u.searchParams.set('conversation', id)
      window.history.replaceState(null, '', u)
    } catch (e) {
      if (current.current !== id) return
      setError(errorText(e))
      remember('')
    }
  }
  useEffect(() => {
    if (!selected || !busy) return
    let disposed = false, polling = false
    const timer = setInterval(async () => {
      if (polling || streamingId.current === selected) return
      polling = true
      try {
        const c = await api<Conversation>(`/conversations/${selected}`)
        if (disposed || current.current !== selected) return
        setMessages(c.messages || [])
        setTitle(c.title)
        const running = (c.messages || []).some(m => m.status === 'running')
        setBusy(running)
        if (!running) { setStatus(''); void history.reload() }
      } catch (e) { if (!disposed) setError(errorText(e)) }
      finally { polling = false }
    }, 1500)
    return () => { disposed = true; clearInterval(timer) }
  }, [selected, busy])
  const newChat = () => {
    viewEpoch.current++
    abort.current?.abort()
    streamingId.current = ''
    setBusy(false)
    void history.reload()
    setDraft('')
    remember('')
    current.current = ''
    setCitation(null)
    setSelected('')
    setMessages([])
    setError('')
    setTitle('')
    setStatus('')
    setWebSearch(false)
    setUploadStatus('')
    setCombineLibrary(false)
    const u = new URL(window.location.href)
    u.searchParams.delete('conversation')
    window.history.replaceState(null, '', u)
  }
  async function uploadFiles(files: File[]) {
    if (!files.length) return
    if (!kh.user?.active) { setError('当前账号不可上传文件'); return }
    if (busy || uploading || voiceBusy) { setError('请等待当前回答、上传或语音输入结束后再上传文件'); return }
    if (files.length > 20) { setError('每次最多上传 20 个文件'); return }
    const supported = list(capabilities.data)
    if (!supported.length) { setError('文件能力列表尚未加载，请稍后重试'); return }
    for (const file of files) {
      const extension = '.' + file.name.split('.').pop()?.toLowerCase()
      const capability = supported.find(item => item.extension === extension)
      if (!capability || capability.status === 'dependency_unavailable') { setError(`${file.name}：当前格式或识别依赖尚不可用`); return }
      if (file.size > 500 * 1024 * 1024) { setError(`${file.name}：单个文件不能超过 500 MB`); return }
    }
    setError(''); setUploading(true); setUploadStatus('正在上传并保存原件…')
    const epoch = viewEpoch.current
    try {
      const form = new FormData()
      files.forEach(file => form.append('files', file))
      if (selected) form.append('conversation_id', selected)
      form.append('idempotency_key', crypto.randomUUID())
      const result = await api<{ conversation_id: string; files: { status: string; source?: Source; attachment_id?: string; error?: {message: string} }[] }>('/chat/uploads', { method: 'POST', body: form })
      await kh.refresh(); await history.reload()
      if (viewEpoch.current !== epoch) return
      if (!selected && scope.library_ids.length) await patch(`/conversations/${result.conversation_id}/scope`, scope)
      const conversation = await api<Conversation>(`/conversations/${result.conversation_id}`)
      if (viewEpoch.current !== epoch) return
      setSelected(conversation.id); current.current = conversation.id; remember(conversation.id)
      setMessages(conversation.messages || []); setTitle(conversation.title)
      setScope({ library_ids: conversation.library_ids, source_ids: conversation.source_ids, folder_ids: conversation.folder_ids })
      setWebSearch(false)
      const url = new URL(window.location.href); url.searchParams.set('conversation', conversation.id); window.history.replaceState(null, '', url)
      const rows = await api<ChatAttachment[]>(`/conversations/${conversation.id}/attachments`)
      if (viewEpoch.current !== epoch) return
      attachments.setData(rows)
      const failed = result.files.filter(item => item.status === 'failed')
      if (failed.length) setError(failed.map(item => item.error?.message || '上传失败').join('；'))
      const count = result.files.length - failed.length
      setUploadStatus(count ? `${count} 份原件已保存到“对话上传资料”；现在可以输入问题，系统会等待正文识别完成。` : '文件尚未保存，请检查错误后重试')
      setAttachmentPolling(count > 0)
    } catch (error) { if (viewEpoch.current === epoch) { setError(errorText(error)); setUploadStatus('上传未确认成功，请检查后重试。') } }
    finally { setUploading(false); if (fileInput.current) fileInput.current.value = '' }
  }
  async function detachFile(id: string) {
    try { await remove(`/conversations/${selected}/attachments/${id}`); await attachments.reload(); setUploadStatus('已移除对话引用，知识库中的原件仍保留。') }
    catch (error) { setError(errorText(error)) }
  }
  async function send(text = draft) {
    if (!text.trim() || busy || uploading || voiceBusy || (!scope.library_ids.length && !webSearch && !attachmentIds.length) || qaUnavailable) return
    followMessages.current = true
    setError('')
    setBusy(true)
    setStatus('正在生成回答…')
    let id = selected
    const epoch = viewEpoch.current
    const active = new AbortController()
    abort.current = active
    let historyUpdated = false
    try {
      if (!id) {
        const c = await post<Conversation>('/conversations', {...scope, enable_web_search: webSearch})
        id = c.id
        if (viewEpoch.current === epoch) {
        setSelected(id)
        current.current = id
        remember(id)
        setTitle(c.title || text.slice(0, 30))
        const u = new URL(window.location.href)
        u.searchParams.set('conversation', id)
        window.history.replaceState(null, '', u)
        }
      }
      if (viewEpoch.current === epoch) {
      setDraft('')
      setMessages(old => [
        ...old,
        { role: 'user', content: text },
        { role: 'assistant', content: '', status: 'running' },
      ])
      streamingId.current = id
      }
      // A creation request can finish after navigation. Submit its question once
      // without letting its callbacks replace the newly selected conversation.
      const signal = active.signal.aborted ? new AbortController().signal : active.signal
      await streamMessage(
        id,
        text,
        (event, data) => {
          if (viewEpoch.current !== epoch || current.current !== id) return
          const d = data as Record<string, unknown>
          if (!historyUpdated) { historyUpdated = true; void history.reload() }
          if (event === 'status')
            setStatus(
              String(d.message || '正在生成回答…')
            )
          if (event === 'delta') {
            const token =
              typeof data === 'string' ? data : String(d.content || d.text || d.delta || '')
            setMessages(old =>
              old.map((m, i) => (i === old.length - 1 ? { ...m, content: m.content + token } : m))
            )
          }
          if (event === 'citations') {
            const citations = Array.isArray(data) ? data : d.citations || []
            setMessages(old =>
              old.map((m, i) =>
                i === old.length - 1 ? { ...m, citations: citations as Citation[] } : m
              )
            )
          }
          if (event === 'reset') {
            setMessages(old =>
              old.map((m, i) =>
                i === old.length - 1 ? { ...m, content: String(d.content || ''), citations: [] } : m
              )
            )
            if (d.message) setError(String(d.message))
          }
          if (event === 'error') {
            const message=typeof data === 'string' ? data : String(d.message || '回答失败')
            setMessages(old=>old.map((m,i)=>i===old.length-1?{...m,error:{code:String(d.code||'ANSWER_FAILED'),message}}:m))
          }
          if (event === 'done') {
            setStatus('')
            setMessages(old =>
              old.map((m, i) =>
                i === old.length - 1 ? { ...m, status: String(d.status || 'done') } : m
              )
            )
          }
        },
        signal,
        webSearch && !attachmentIds.length,
        { attachment_ids: attachmentIds, combine_library: combineLibrary }
      )
      await history.reload()
      if (webSearch) await kh.refresh()
    } catch (e) {
      if (viewEpoch.current === epoch && !(e instanceof Error && e.name === 'AbortError')) setError(errorText(e))
    } finally {
      if (viewEpoch.current === epoch) {
        streamingId.current = ''
        setStatus('')
        // A lost response connection is not proof that server work stopped.
        try { if (id) await openFinished(id); else setBusy(false) }
        catch { if (viewEpoch.current === epoch) setBusy(false) }
      }
    }
  }
  async function openFinished(id: string) {
    const c = await api<Conversation>(`/conversations/${id}`)
    if (current.current === id) {
      setMessages(c.messages || [])
      setTitle(c.title)
      setBusy((c.messages || []).some(m => m.status === 'running'))
    }
  }
  async function stop() {
    if (!selected) return
    const id = selected, epoch = viewEpoch.current, controller = abort.current
    setStatus('正在停止…')
    try {
      const result = await post<{status:string}>(`/conversations/${id}/stop`)
      controller?.abort()
      if (viewEpoch.current !== epoch) return
      await openFinished(id)
      if (viewEpoch.current !== epoch) return
      setBusy(false)
      setStatus(result.status === 'completed' ? '回答已完成，引用资料已保存' : '已停止')
    } catch (e) {
      if (viewEpoch.current === epoch) setError(errorText(e))
    }
  }
  const composer = (
    <div className="kh-composer-dock">
      <div className="kh-toolbar kh-scope-bar">
        <span className="kh-badge">
          {scope.library_ids.length
            ? scope.source_ids.length || scope.folder_ids.length
              ? `${scope.library_ids.length} 个知识库 · ${scope.folder_ids.length} 个文件夹 · ${scope.source_ids.length} 份文件`
              : `全部可访问文件 · ${scope.library_ids.length} 个知识库`
            : webSearch ? '仅搜索公开网页' : '请选择知识库或开启联网搜索'}
        </span>
        <button className="push" disabled={busy} onClick={() => setScopeOpen(true)}>
          <SlidersHorizontal size={16} />
          检索范围
        </button>
      </div>
      {qaUnavailable && (
        <div className="kh-error" role="status">
          当前尚未配置可用的问答模型，发送已暂停。
          {kh.user?.role === 'admin' ? (
            <Link href="/settings?tab=models">前往配置模型</Link>
          ) : (
            <span>请联系管理员完成模型配置。</span>
          )}
        </div>
      )}
      <form
        className="kh-composer"
        onSubmit={e => {
          e.preventDefault()
          void send()
        }}
      >
        <input ref={fileInput} className="kh-sr" type="file" aria-label="选择对话附件" multiple accept={list(capabilities.data).filter(c => c.status !== 'dependency_unavailable').map(c => c.extension).join(',')} onChange={e => void uploadFiles(Array.from(e.target.files || []))}/>
        {capabilities.loading && !capabilities.data && <small role="status">正在加载可上传的文件格式…</small>}
        {capabilities.error && <div className="kh-error" role="alert"><span>文件上传暂不可用：{capabilities.error}</span><button type="button" disabled={capabilities.loading} onClick={() => void capabilities.reload()}>重新加载文件格式</button></div>}
        {!!attached.length && <div className="kh-chat-attachments" aria-label="本轮引用附件">
          {attached.map(a => <div className="kh-attachment" key={a.id}>
            <FileText size={17}/><span><strong>{a.source?.name || '附件不可用'}</strong><small>{!a.source ? '资料或权限已变化' : a.source.source_status === 'failed' ? a.source.status_detail || '正文识别失败' : a.source.current_version === a.version_id ? '正文已就绪，可引用' : '原件已保存，正文识别中…'}</small></span>
            {a.source?.source_status === 'failed' && <button type="button" disabled={busy || uploading} onClick={() => { void post(`/sources/${a.source!.id}/retry`).then(() => attachments.reload()).catch(e => setError(errorText(e))) }}>重试识别</button>}
            <button type="button" aria-label={`移除附件 ${a.source?.name || ''}`} title="移除引用，保留知识库原件" disabled={busy || uploading} onClick={() => void detachFile(a.id)}><X size={16}/></button>
          </div>)}
          <label className="kh-attachment-combine"><input type="checkbox" checked={combineLibrary} disabled={busy} onChange={e => setCombineLibrary(e.target.checked)}/>同时检索当前知识库范围内的其他资料</label>
        </div>}
        <label className="kh-sr" htmlFor="question">
          研究问题
        </label>
        <textarea
          id="question"
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onPaste={e => { const files = Array.from(e.clipboardData.files); if (files.length) { e.preventDefault(); void uploadFiles(files) } }}
          rows={2}
          placeholder={webSearch ? "输入问题，搜索公开网页…" : "输入你的问题…"}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
        />
        {uploadStatus && <small className="kh-upload-status" role="status">{uploadStatus}</small>}
        <footer>
        <div className="kh-composer-tools" role="group" aria-label="对话附件与语音">
          <button className="kh-chat-upload-button" type="button" disabled={busy || uploading || voiceBusy || !kh.user?.active || !capabilities.data} aria-label="上传文件" onClick={() => fileInput.current?.click()}>{uploading ? <LoaderCircle className="kh-spin" size={18}/> : <Paperclip size={18}/>}<span>{uploading ? '正在上传…' : '上传文件'}</span></button>

          <button type="button" role="switch" aria-checked={webSearch} aria-label="联网搜索" title={attached.length ? '附件问答使用已上传原文' : webConfig.data?.enabled === false ? '联网服务尚未启用，请在设置中配置' : webSearch ? '已开启联网搜索' : '开启联网搜索'} className={`kh-search-pill ${webSearch ? 'is-on' : ''}`}
            disabled={busy || uploading || !!attached.length || webConfig.data?.enabled === false} onClick={() => setWebSearch(value => !value)}><Globe2 size={20}/><span>联网搜索</span></button>
          <VoiceInput key={selected || 'new'} disabled={busy || uploading || !kh.user?.active} onBusy={setVoiceBusy} onError={setError} onText={text => { setDraft(value => value ? value + '\n' + text : text); setUploadStatus('语音已转为文字，请确认输入框内容后发送。') }}/>
        </div>

          {busy ? (
            <button type="button" onClick={() => void stop()}>
              <Square size={15} />
              停止
            </button>
          ) : (
            <button
              className="primary kh-composer-send"
              aria-label="发送消息" title="发送消息"
              disabled={!draft.trim() || uploading || voiceBusy || (!scope.library_ids.length && !webSearch && !attachmentIds.length) || !kh.user?.active || qaUnavailable}
            >
              <Send size={21} />
            </button>
          )}
        </footer>
      </form>
      {status && <small className="kh-composer-status" role="status">{status}</small>}
    </div>
  )
  return (
    <div ref={workspace} className={`kh-split kh-chat-workspace ${historyCollapsed ? 'kh-history-collapsed' : ''} ${citation ? 'kh-has-citation' : ''}`}>
      <aside ref={historyPane} id="kh-chat-history" className="kh-panel kh-context">
        <div className="kh-history-heading"><strong hidden={historyCollapsed}>历史对话</strong>
          <button className="kh-icon" aria-label={historyCollapsed ? '展开历史对话' : '收起历史对话'} title={historyCollapsed ? '展开历史对话' : '收起历史对话'} aria-expanded={!historyCollapsed} aria-controls="kh-history-body" onClick={toggleHistory}>
            {historyCollapsed ? <PanelLeftOpen size={19}/> : <PanelLeftClose size={19}/>}
          </button>
        </div>
        <button className="primary" aria-label="新建对话" title="新建对话" onClick={newChat}>
          <Plus size={16} />
          {!historyCollapsed && '新建对话'}
        </button>
        <div id="kh-history-body" hidden={historyCollapsed}>
        <input
          aria-label="搜索历史对话"
          placeholder="搜索历史对话"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <ChatHistory
          items={list(history.data)}
          loading={history.loading}
          error={history.error}
          reload={history.reload}
          search={search}
          selected={selected}
          busy={false}
          onOpen={id => void open(id)}
        />
        <p className="kh-muted" style={{ marginTop: 32, fontSize: 12 }}>
          对话自动保存，仅本人可见。
        </p>
        </div>
      </aside>
      {!historyCollapsed && (
        <div ref={historyResize} className="kh-history-resize" role="separator" tabIndex={0}
          aria-label="调整历史栏宽度" aria-orientation="vertical" aria-controls="kh-chat-history"
          aria-valuemin={MIN_HISTORY_WIDTH} aria-valuemax={MAX_HISTORY_WIDTH}
          onFocus={event => {
            if (historyPane.current) event.currentTarget.setAttribute('aria-valuenow', String(historyPane.current.offsetWidth))
          }}
          onPointerDown={event => {
            if (event.button !== 0 || !historyPane.current) return
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            resizeOrigin.current = {x: event.clientX, width: historyPane.current.offsetWidth}
          }}
          onPointerMove={event => {
            const start = resizeOrigin.current
            if (start) resizeHistory(start.width + event.clientX - start.x)
          }}
          onLostPointerCapture={() => { resizeOrigin.current = null }}
          onKeyDown={event => {
            const currentWidth = historyPane.current?.offsetWidth ?? MIN_HISTORY_WIDTH
            const widths: Partial<Record<string, number>> = {ArrowLeft: currentWidth - 16, ArrowRight: currentWidth + 16, Home: MIN_HISTORY_WIDTH, End: MAX_HISTORY_WIDTH}
            const width = widths[event.key]
            if (width === undefined) return
            event.preventDefault()
            resizeHistory(width)
          }}
        />
      )}
      <section className="kh-panel kh-chat-main" aria-label="对话文件上传区"
        onDragEnter={e => {
          if (!Array.from(e.dataTransfer.types).includes('Files')) return
          e.preventDefault()
          dragDepth.current++
          setDraggingFiles(true)
        }}
        onDragOver={e => {
          if (!Array.from(e.dataTransfer.types).includes('Files')) return
          e.preventDefault()
          e.dataTransfer.dropEffect = busy || uploading || voiceBusy || !kh.user?.active || !capabilities.data ? 'none' : 'copy'
        }}
        onDragLeave={e => {
          if (!Array.from(e.dataTransfer.types).includes('Files')) return
          e.preventDefault()
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (!dragDepth.current) setDraggingFiles(false)
        }}
        onDrop={e => {
          if (!Array.from(e.dataTransfer.types).includes('Files') && !e.dataTransfer.files.length) return
          e.preventDefault()
          clearFileDrag()
          void uploadFiles(Array.from(e.dataTransfer.files))
        }}>
        {draggingFiles && <div className="kh-chat-drop-overlay" role="status"><Paperclip size={32}/><strong>{busy || uploading || voiceBusy ? '请等待当前操作结束后再上传' : !kh.user?.active ? '当前账号不可上传文件' : !capabilities.data ? '文件格式尚未加载，请稍后重试' : '松开文件，上传到当前对话'}</strong><span>原件自动保存到知识库“对话上传资料”</span></div>}
        {selected && (
          <div className="kh-toolbar">
            <h2>{title || '研究对话'}</h2>
            <div className="kh-actions push">
              <button aria-label="重命名对话" disabled={busy} onClick={() => setRename(true)}>
                <Pencil size={15} />
              </button>
              <button aria-label="删除对话" disabled={busy} onClick={() => setDeleting(true)}>
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        )}
        {error && <ErrorBox error={error} />}{' '}
        {!messages.length ? (
          <>
            <div className="kh-chat-empty">
              <ChatWelcome onPrompt={setDraft}>{composer}</ChatWelcome>
            </div>
          </>
        ) : (
          <>
            <div ref={messagePane} className="kh-chat-messages" onScroll={event => {
              const pane = event.currentTarget
              followMessages.current = pane.scrollHeight - pane.clientHeight - pane.scrollTop < 32
            }}>
              {messages.map((m, i) => (
                <article key={m.id || i} className={`kh-message ${m.role}`}>
                  <div className="kh-message-header">
                    <span className="kh-message-author">
                      <span className={m.role === 'user' ? 'kh-avatar' : 'kh-avatar kh-bot-avatar'}>
                        {m.role === 'user' ? (
                          (kh.user?.name || '我').slice(0, 1)
                        ) : (
                          <Bot size={19} />
                        )}
                      </span>
                      <strong>{m.role === 'user' ? kh.user?.name || '你' : 'Knowhub'}</strong>
                    </span>
                    {m.status && <Badge value={m.status} />}
                  </div>
                  <LanguageContent contentRef={{kind:'message',id:m.id || '',scope:'answer',context:{conversation_id:selected}}} text={m.content} disabled={m.role!=='assistant'||m.status!=='completed'||busy} label="当前回答">
                  {({text: readingText, actions}) => <>
                  {m.role === 'assistant'
                    ? <ChatAnswer text={readingText} citations={m.citations} onCitation={setCitation} />
                    : <Markdown>{readingText}</Markdown>}
                  {m.role==='assistant'&&m.error&&<div className="kh-error" role="alert"><strong>回答未完成</strong><p>{m.error.message}</p>{kh.user?.role==='admin'&&m.id&&<p><a href={`/settings?tab=runtime&q=${encodeURIComponent(m.id)}`}>查看本次运行日志 →</a></p>}</div>}
                  {!m.content && busy && i === messages.length - 1 && (
                    <Loading text={status || '正在生成回答…'} />
                  )}
                  {m.role === 'assistant' && !busy && (
                    <div className="kh-actions">
                      <button
                        className="kh-link-button"
                        onClick={() => void send(messages[i - 1]?.content || '')}
                      >
                        重新回答
                      </button>
                      {m.status==='completed' && m.id && m.content && actions}
                    </div>
                  )}
                  </>}
                  </LanguageContent>
                </article>
              ))}
            </div>
            {composer}
          </>
        )}
      </section>
      {card && <CardForm conversationId={selected} message={card} onClose={() => setCard(null)} />}{' '}
      {scopeOpen && (
        <ScopeModal
          initial={scope}
          onClose={() => setScopeOpen(false)}
          onSave={value => {
            scopeInitialized.current = true
            if (selected && attached.length) {
              void patch(`/conversations/${selected}/scope`, value).then(() => { setScope(value); setScopeOpen(false) }).catch(e => setError(errorText(e)))
              return
            }
            if (selected) newChat()
            setScope(value)
            setScopeOpen(false)
          }}
        />
      )}
      {citation && (
        <aside id="kh-chat-evidence" className="kh-chat-evidence" aria-label="原文引用">
          <header>
            <h3>原文引用</h3>
            <button className="kh-icon" aria-label="关闭原文引用" onClick={() => setCitation(null)}>
              <X size={18} />
            </button>
          </header>
          <SourceContent citation={citation} compact />
        </aside>
      )}{' '}
      {deleting && (
        <Confirm
          title="删除此对话？"
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await remove(`/conversations/${selected}`)
            newChat()
            await history.reload()
          }}
        >
          仅删除此对话，不删除原件或知识卡片。
        </Confirm>
      )}
      {rename && (
        <Modal title="重命名对话" onClose={() => setRename(false)}>
          <form
            onSubmit={async e => {
              e.preventDefault()
              try {
                await patch(`/conversations/${selected}`, { title })
                setRename(false)
                await history.reload()
              } catch (e) {
                setError(errorText(e))
              }
            }}
          >
            <label className="kh-field">
              <span>对话名称</span>
              <input required value={title} onChange={e => setTitle(e.target.value)} />
            </label>
            <div className="kh-form-actions">
              <button className="primary">保存</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
function ScopeModal({
  initial,
  onClose,
  onSave,
}: {
  initial: { library_ids: string[]; source_ids: string[]; folder_ids: string[] }
  onClose: () => void
  onSave: (value: typeof initial) => void
}) {
  const kh = useKnowhub()
  const [libraryIds, setLibraryIds] = useState(
    initial.library_ids
  )
  const [libraryId, setLibraryId] = useState(initial.library_ids[0] || kh.libraries.find(l => l.permissions.answer)?.id || '')
  const [sourceIds, setSourceIds] = useState(initial.source_ids)
  const [folderIds, setFolderIds] = useState(initial.folder_ids)
  const [fileSearch, setFileSearch] = useState('')
  const [fileQuery, setFileQuery] = useState('')
  const [filePage, setFilePage] = useState(1)
  useEffect(() => {
    const timer = setTimeout(() => { setFileQuery(fileSearch.trim()); setFilePage(1) }, 250)
    return () => clearTimeout(timer)
  }, [fileSearch])
  const sources = useResource<{items: Source[]; total: number; page: number; page_size: number}>(
    libraryId && libraryIds.includes(libraryId)
      ? `/libraries/${libraryId}/sources?page=${filePage}&page_size=50&q=${encodeURIComponent(fileQuery)}` : null)
  const folders = useResource<Folder[]>(libraryId ? `/libraries/${libraryId}/folders` : null)
  const toggle = (ids: string[], id: string) =>
    ids.includes(id) ? ids.filter(v => v !== id) : [...ids, id]
  const pickLibrary = (id: string) => {
    setLibraryIds(old => {
      const next = toggle(old, id)
      if (!next.includes(id)) {
        setSourceIds([])
        setFolderIds([])
      }
      return next
    })
  }
  return (
    <Modal title="检索范围" onClose={onClose}>
      <div className="kh-form">
        <p className="kh-muted">
          默认搜索具有“可回答”权限的资料。选择文件夹或文件后，仅搜索明确选中的内容。更改已有对话范围会新建对话。
        </p>
        <div className="kh-scope-groups">
          {(['personal', 'company'] as const).map(space => (
            <section key={space}>
              <h3>{space === 'personal' ? '个人知识库' : '公司知识库'}</h3>
              {kh.libraries
                .filter(l => l.space === space)
                .map(l => (
                  <div key={l.id} className="kh-scope-library">
                    <label className="kh-check">
                      <input
                        type="checkbox"
                        checked={libraryIds.includes(l.id)}
                        disabled={!l.permissions.answer}
                        onChange={() => pickLibrary(l.id)}
                      />
                      <span>{l.name}{!l.permissions.answer && ' · 仅可查看'}</span>
                    </label>
                    <button
                      type="button"
                      aria-label={`浏览${l.name}文件夹`}
                      disabled={!libraryIds.includes(l.id)}
                      onClick={() => { setLibraryId(l.id); setFilePage(1) }}
                    >
                      {libraryId === l.id ? '正在浏览' : '展开文件'}
                    </button>
                  </div>
                ))}
            </section>
          ))}
        </div>
        {libraryId && libraryIds.includes(libraryId) && (
          <section className="kh-scope-files">
            <h3>{kh.libraries.find(l => l.id === libraryId)?.name} · 文件夹与文件</h3>
            {sources.error && <ErrorBox error={sources.error} />}
            <button
              type="button"
              onClick={() => {
                setFolderIds([])
                setSourceIds([])
              }}
            >
              清除文件细选，搜索所选知识库全部文件
            </button>
            {folders.error && <ErrorBox error={folders.error} />}
            <details>
              <summary>按文件夹选择（{list(folders.data).length} 个）</summary>
              <ScopeTree folders={list(folders.data).filter(f => f.permissions?.answer)} sources={[]} folderIds={folderIds}
                sourceIds={sourceIds} onFolder={id => setFolderIds(toggle(folderIds,id))}
                onSource={id => setSourceIds(toggle(sourceIds,id))} />
            </details>
            <label>查找文件
              <input type="search" value={fileSearch} placeholder="输入文件名，例如劳动合同法"
                onChange={e => setFileSearch(e.target.value)} />
            </label>
            <div className="kh-scope-list" aria-busy={sources.loading}>
              {sources.loading ? <p className="kh-muted">正在查找文件…</p> :
                list(sources.data?.items).map(source => (
                  <label className="kh-check" key={source.id}>
                    <input type="checkbox" disabled={!source.permissions.answer} checked={sourceIds.includes(source.id)}
                      onChange={() => setSourceIds(toggle(sourceIds,source.id))} />
                    <FileText size={15} />{source.name}{!source.permissions.answer && ' · 仅可查看'}
                  </label>
                ))}
              {!sources.loading && sources.data?.total === 0 && <p className="kh-muted">未找到匹配文件</p>}
            </div>
            <div className="kh-form-actions">
              <span>共 {sources.data?.total ?? 0} 份 · 第 {filePage} / {Math.max(1,Math.ceil((sources.data?.total ?? 0)/50))} 页</span>
              <button type="button" disabled={sources.loading || filePage <= 1}
                onClick={() => setFilePage(page => page-1)}>上一页</button>
              <button type="button" disabled={sources.loading || filePage*50 >= (sources.data?.total ?? 0)}
                onClick={() => setFilePage(page => page+1)}>下一页</button>
            </div>
          </section>
        )}
        <small>
          {folderIds.length || sourceIds.length
            ? `仅搜索所选的 ${folderIds.length} 个文件夹和 ${sourceIds.length} 份文件。`
            : `未选具体文件，搜索 ${libraryIds.length} 个知识库内的全部文件。`}
        </small>
        <div className="kh-form-actions">
          <CloseButton />
          <button
            className="primary"
            onClick={() =>
              onSave({ library_ids: libraryIds, source_ids: sourceIds, folder_ids: folderIds })
            }
          >
            使用此范围
          </button>
        </div>
      </div>
    </Modal>
  )
}
function ScopeTree({
  folders,
  sources,
  folderIds,
  sourceIds,
  onFolder,
  onSource,
}: {
  folders: Folder[]
  sources: Source[]
  folderIds: string[]
  sourceIds: string[]
  onFolder: (id: string) => void
  onSource: (id: string) => void
}) {
  const render = (parent: string | null, visited = new Set<string>()): React.ReactNode => (
    <>
      {folders
        .filter(f => (f.parent_id || null) === parent && !visited.has(f.id))
        .map(f => (
          <div key={f.id} className="kh-scope-branch">
            <label className="kh-check">
              <input
                type="checkbox"
                checked={folderIds.includes(f.id)}
                onChange={() => onFolder(f.id)}
              />
              <FolderClosed size={16} />
              {f.name}
            </label>
            <div style={{ paddingLeft: 24 }}>{render(f.id, new Set([...visited, f.id]))}</div>
          </div>
        ))}
      {sources
        .filter(s => (s.folder_id || null) === parent)
        .map(s => (
          <label className="kh-check" key={s.id}>
            <input
              type="checkbox"
              checked={sourceIds.includes(s.id)}
              onChange={() => onSource(s.id)}
            />
            <FileText size={15} />
            {s.name}
          </label>
        ))}
    </>
  )
  return <div className="kh-scope-list">{render(null)}</div>
}
function CardForm({
  conversationId,
  message,
  onClose,
}: {
  conversationId: string
  message: Message
  onClose: () => void
}) {
  const kh = useKnowhub()
  const [libraryId, setLibraryId] = useState(kh.library?.permissions.upload ? kh.library.id : '')
  const [folder, setFolder] = useState('')
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState('')
  const folders = useResource<Folder[]>(libraryId ? `/libraries/${libraryId}/folders` : null)
  return (
    <Modal title="保存知识卡片" dirty={!created && !!title} onClose={onClose}>
      {created ? (
        <div className="kh-form">
          <p>知识卡片已保存，保留此回答的来源与版本。</p>
          <Link className="kh-button primary" href={`/library?library=${libraryId}&page=${created}`}>
            返回知识库
          </Link>
          <button onClick={onClose}>留在对话</button>
        </div>
      ) : (
        <form
          className="kh-form"
          onSubmit={async e => {
            e.preventDefault()
            setBusy(true)
            try {
              const card = await post<{ id: string; page_id?: string }>(
                `/conversations/${conversationId}/cards`,
                { message_id: message.id, library_id: libraryId, folder_id: folder || null, title }
              )
              setCreated(card.page_id || card.id)
            } catch (e) {
              setError(errorText(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          <label className="kh-field">
            <span>卡片名称</span>
            <input required value={title} onChange={e => setTitle(e.target.value)} />
          </label>
          <label className="kh-field">
            <span>目标知识库</span>
            <select
              required
              value={libraryId}
              onChange={e => {
                setLibraryId(e.target.value)
                setFolder('')
              }}
            >
              <option value="">请选择</option>
              {kh.libraries
                .filter(l => l.permissions.upload)
                .map(l => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="kh-field">
            <span>目标目录</span>
            <select value={folder} onChange={e => setFolder(e.target.value)}>
              <option value="">根目录</option>
              {list(folders.data).map(f => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <h3>回答来源</h3>
          {message.citations?.map((c, i) => (
            <p className="kh-muted" key={i}>
              [{i + 1}] {c.name || c.source_name || '原文证据'} ·{' '}
              {c.version_id || c.version || '回答时版本'}
            </p>
          ))}
          {error && <ErrorBox error={error} />}
          <div className="kh-form-actions">
            <button className="primary" disabled={busy || !libraryId}>
              {busy ? '保存中…' : '保存卡片'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}
