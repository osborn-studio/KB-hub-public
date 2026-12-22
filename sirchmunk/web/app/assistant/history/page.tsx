'use client'

import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  Bot, Brain, FileText, Folder, LoaderCircle,
  MessageSquare, MoreHorizontal, Plus, Search, Send, Settings2, Shield, Square,
  Tag, Trash2, UserRound, X,
} from 'lucide-react'
import { useKnowhub } from '@/context/KnowhubContext'
import { api, errorText, patch, post, remove, type Folder as LibraryFolder } from '@/lib/knowhub'
import '../workspace.css'

type BotInfo = {
  id: string; name: string; system_prompt: string; description?: string; provider?: string
  is_default?: number; model_ref?: string; permission_mode?: 'read' | 'workspace' | 'full'
  folder_id?: string | null; memory_enabled?: boolean; tags?: string[]
}
type GroupInfo = { id: string; name: string; bot_ids: string[] }
type ConversationSummary = { id: string; title: string; bot_id?: string | null; group_id?: string | null; created_at: string }
type Message = { id?: string; role: 'user' | 'assistant' | 'system'; content: string; bot_id?: string | null }
type Conversation = { id: string; title?: string; bot_id?: string | null; messages: Message[]; turns?: Array<{ id: string; status: string }> }
type BotState = { bots: BotInfo[]; groups: GroupInfo[]; conversations: ConversationSummary[] }
type TurnStart = { turn_id: string; conversation_id: string; status: string }
type StreamPacket = { type?: string; data?: { text?: string; message?: string; status?: string; name?: string; code?: string } }

const modelOptions = [['knowledge-default', '知识库默认模型'], ['deepseek-v4.1-flash', 'DeepSeek V4.1 Flash'], ['deepseek-v3', 'DeepSeek V3']] as const
const permissionOptions = [['read', '仅可查看'], ['workspace', '工作区内修改'], ['full', '完全权限']] as const
const botTones = ['blue', 'cyan', 'amber', 'slate', 'violet'] as const
function botInitial(name: string) { return name.trim().slice(0, 1) || 'B' }
function formatConversationDate(value: string) { const date = new Date(value); return Number.isNaN(date.valueOf()) ? '' : date.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' }) }
function botTone(index: number) { return botTones[Math.max(0, index) % botTones.length] }

export default function AssistantPage() {
  const kh = useKnowhub(); const libraryId = kh.library?.id || ''
  const [state, setState] = useState<BotState | null>(null), [folders, setFolders] = useState<LibraryFolder[]>([]), [selectedBotId, setSelectedBotId] = useState(''), [conversation, setConversation] = useState<Conversation | null>(null), [selectedConversationId, setSelectedConversationId] = useState(''), [draft, setDraft] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [streaming, setStreaming] = useState(''), [runStatus, setRunStatus] = useState(''), [turnId, setTurnId] = useState(''), [inspectorOpen, setInspectorOpen] = useState(true), [savingBot, setSavingBot] = useState(false), [creatingBot, setCreatingBot] = useState(false), [draftBot, setDraftBot] = useState<BotInfo | null>(null)
  const abortRef = useRef<AbortController | null>(null); const endRef = useRef<HTMLDivElement>(null)
  const selectedBot = useMemo(() => state?.bots.find(bot => bot.id === selectedBotId) || null, [state, selectedBotId])
  const botConversations = useMemo(() => (state?.conversations || []).filter(item => item.bot_id === selectedBotId), [state, selectedBotId])

  useEffect(() => {
    setState(null); setConversation(null); setSelectedBotId(''); setSelectedConversationId(''); setError(''); setStreaming('')
    if (!libraryId) return
    let live = true
    void Promise.all([api<BotState>(`/bot/state?library_id=${encodeURIComponent(libraryId)}`), api<LibraryFolder[]>(`/libraries/${encodeURIComponent(libraryId)}/folders`)]).then(([value, folderValue]) => {
      if (!live) return
      setState(value); setFolders(folderValue || []); const first = value.bots[0]; setSelectedBotId(first?.id || '')
      const firstConversation = value.conversations.find(item => item.bot_id === first?.id)
      if (firstConversation) { setSelectedConversationId(firstConversation.id); void api<Conversation>(`/bot/conversations/${encodeURIComponent(firstConversation.id)}?library_id=${encodeURIComponent(libraryId)}`).then(setConversation).catch(e => setError(errorText(e))) }
    }).catch(e => { if (live) setError(errorText(e)) })
    return () => { live = false; abortRef.current?.abort() }
  }, [libraryId])
  useEffect(() => { setDraftBot(selectedBot ? { ...selectedBot, tags: selectedBot.tags || [] } : null) }, [selectedBot])
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [conversation?.messages.length, streaming])

  async function selectBot(botId: string) {
    setSelectedBotId(botId); setConversation(null); setSelectedConversationId(''); setStreaming(''); setRunStatus('')
    const history = state?.conversations.find(item => item.bot_id === botId); if (!history || !libraryId) return
    setSelectedConversationId(history.id); try { setConversation(await api<Conversation>(`/bot/conversations/${encodeURIComponent(history.id)}?library_id=${encodeURIComponent(libraryId)}`)) } catch (e) { setError(errorText(e)) }
  }
  async function openConversation(id: string) {
    if (!libraryId) return; setSelectedConversationId(id); setError('')
    try { setConversation(await api<Conversation>(`/bot/conversations/${encodeURIComponent(id)}?library_id=${encodeURIComponent(libraryId)}`)) } catch (e) { setError(errorText(e)) }
  }
  async function ensureConversation() {
    if (!libraryId || !selectedBotId) throw new Error('当前知识库没有可用 Bot')
    if (conversation && conversation.bot_id === selectedBotId) return conversation
    const created = await post<Conversation>('/bot/conversations', { library_id: libraryId, bot_id: selectedBotId, title: '新探索对话' })
    setConversation(created); setSelectedConversationId(created.id); setState(current => current ? { ...current, conversations: [{ id: created.id, title: created.title || '新探索对话', bot_id: selectedBotId, created_at: new Date().toISOString() }, ...current.conversations] } : current); return created
  }
  async function send(event: FormEvent) {
    event.preventDefault(); const content = draft.trim(); if (!content || busy || !libraryId) return
    setDraft(''); setError(''); setBusy(true); setStreaming(''); setRunStatus('正在读取授权资料…')
    try {
      const convo = await ensureConversation(); const started = await post<TurnStart>(`/bot/conversations/${encodeURIComponent(convo.id)}/messages`, { library_id: libraryId, content }); setTurnId(started.turn_id)
      const controller = new AbortController(); abortRef.current = controller; const response = await fetch(`/api/kh/bot/turns/${encodeURIComponent(started.turn_id)}/events?library_id=${encodeURIComponent(libraryId)}`, { credentials: 'same-origin', signal: controller.signal, cache: 'no-store' })
      if (!response.ok || !response.body) throw new Error(`Bot 连接失败（${response.status}）`)
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ''; let answer = ''
      const consume = (chunk: string) => { buffer += chunk; const packets = buffer.split('\n\n'); buffer = packets.pop() || ''; for (const packet of packets) { const data = packet.split('\n').find(line => line.startsWith('data: '))?.slice(6); if (!data) continue; const parsed = JSON.parse(data) as StreamPacket; if (parsed.type === 'delta' && parsed.data?.text) { answer += parsed.data.text; setStreaming(answer); setRunStatus('正在生成回答…') } if (parsed.type === 'tool') setRunStatus(parsed.data?.status === 'completed' ? `已完成：${parsed.data.name || '知识库工具'}` : `正在执行：${parsed.data?.name || '知识库工具'}…`); if (parsed.type === 'status') setRunStatus(parsed.data?.status === 'delegating' ? '正在协调 Bot 工作…' : 'Bot 正在处理…'); if (parsed.type === 'error') throw new Error(parsed.data?.message || 'Bot 执行失败'); if (parsed.type === 'done') setRunStatus(parsed.data?.status === 'completed' ? '已完成' : '本轮已结束') } }
      while (true) { const { value, done } = await reader.read(); if (done) break; consume(decoder.decode(value, { stream: true })) }
      setConversation(await api<Conversation>(`/bot/conversations/${encodeURIComponent(convo.id)}?library_id=${encodeURIComponent(libraryId)}`)); setStreaming('')
    } catch (e) { if ((e as Error)?.name !== 'AbortError') setError(errorText(e)) } finally { abortRef.current = null; setTurnId(''); setBusy(false) }
  }
  async function cancel() { if (turnId && libraryId) await post(`/bot/turns/${encodeURIComponent(turnId)}/cancel`, { library_id: libraryId }).catch(e => setError(errorText(e))); abortRef.current?.abort(); setBusy(false); setStreaming(''); setRunStatus('已停止') }
  async function createBot() {
    if (!libraryId || creatingBot) return; setCreatingBot(true); setError('')
    try { const created = await post<BotInfo>('/bot/bots', { library_id: libraryId, name: '新知识 Bot', system_prompt: '' }); const next = await api<BotState>(`/bot/state?library_id=${encodeURIComponent(libraryId)}`); setState(next); setSelectedBotId(created.id); setConversation(null); setSelectedConversationId('') } catch (e) { setError(errorText(e)) } finally { setCreatingBot(false) }
  }
  async function saveBot() {
    if (!draftBot || !libraryId) return; setSavingBot(true); setError('')
    try { const saved = await patch<BotInfo>(`/bot/bots/${encodeURIComponent(draftBot.id)}?library_id=${encodeURIComponent(libraryId)}`, { library_id: libraryId, name: draftBot.name, system_prompt: draftBot.system_prompt, description: draftBot.description || '', model_ref: draftBot.model_ref || 'knowledge-default', permission_mode: draftBot.permission_mode || 'read', folder_id: draftBot.folder_id || null, memory_enabled: draftBot.memory_enabled !== false, tags: draftBot.tags || [] }); setState(current => current ? { ...current, bots: current.bots.map(bot => bot.id === saved.id ? { ...bot, ...saved } : bot) } : current); setDraftBot({ ...draftBot, ...saved }); kh.notify('Bot 设置已保存') } catch (e) { setError(errorText(e)) } finally { setSavingBot(false) }
  }
  async function deleteBot() {
    if (!draftBot || draftBot.is_default || !libraryId || !window.confirm(`删除“${draftBot.name}”？`)) return
    try { await remove(`/bot/bots/${encodeURIComponent(draftBot.id)}?library_id=${encodeURIComponent(libraryId)}`); const next = await api<BotState>(`/bot/state?library_id=${encodeURIComponent(libraryId)}`); setState(next); setSelectedBotId(next.bots[0]?.id || ''); setConversation(null) } catch (e) { setError(errorText(e)) }
  }

  if (!libraryId) return <section className="kh-bot-empty"><Bot size={30} /><h1>先选择知识库</h1><p>请先选择一个知识库，再使用知识库 Bot。</p><Link href="/library">打开知识库</Link></section>
  return <section className="kh-bot-workbench" aria-label="知识库 Bot 工作台">
    <aside className="kh-bot-rail"><div className="kh-bot-rail-head"><span className="kh-bot-rail-mark"><Bot size={18} /></span><button onClick={() => setInspectorOpen(value => !value)} title="切换 Bot 详情"><Settings2 size={16} /></button></div><div className="kh-bot-rail-label">我的 Bot</div><div className="kh-bot-rail-list">{state?.bots.map((bot, index) => <button key={bot.id} className={bot.id === selectedBotId ? 'is-active' : ''} onClick={() => void selectBot(bot.id)} title={bot.name}><span className={`kh-bot-avatar ${botTone(index)}`}>{botInitial(bot.name)}</span><small>{bot.name}</small></button>)}</div><button className="kh-bot-rail-add" onClick={() => void createBot()} disabled={creatingBot} title="新建 Bot"><Plus size={18} /></button><Link className="kh-bot-rail-notes" href={`/notes?library=${encodeURIComponent(libraryId)}`} title="笔记与待办"><FileText size={16} /></Link></aside>
    <main className="kh-bot-chat"><header className="kh-bot-chat-head"><div className="kh-bot-title"><span className={`kh-bot-avatar large ${botTone(state?.bots.findIndex(bot => bot.id === selectedBotId) ?? 0)}`}>{botInitial(selectedBot?.name || 'Bot')}</span><div><h1>{selectedBot?.name || '知识库 Bot'}</h1><p>{kh.library?.name} · 原生知识库引擎</p></div></div><div className="kh-bot-head-actions"><span className="kh-bot-ready"><i />已连接</span><button onClick={() => setConversation(null)} title="新建对话"><Plus size={16} />新对话</button><button title="更多操作"><MoreHorizontal size={17} /></button></div></header><div className="kh-bot-conversation-bar"><div className="kh-bot-conversation-label"><MessageSquare size={14} />历史对话</div><div className="kh-bot-conversation-list">{botConversations.slice(0, 8).map(item => <button key={item.id} className={item.id === selectedConversationId ? 'is-active' : ''} onClick={() => void openConversation(item.id)}>{item.title || '新探索对话'}<small>{formatConversationDate(item.created_at)}</small></button>)}{!botConversations.length && <span>发送第一条消息开始工作</span>}</div><Search size={15} className="kh-bot-search-icon" /></div>{error && <div className="kh-bot-error" role="alert">{error}<button onClick={() => setError('')}><X size={14} /></button></div>}<div className="kh-bot-messages" aria-live="polite">{!conversation?.messages.length && !streaming && <div className="kh-bot-welcome"><span className={`kh-bot-welcome-icon ${botTone(state?.bots.findIndex(bot => bot.id === selectedBotId) ?? 0)}`}><Bot size={26} /></span><h2>让知识库 Bot 帮你工作</h2><p>它会先读取当前知识库的授权资料，再给出带依据的回答。</p><div className="kh-bot-suggestions"><button onClick={() => setDraft('总结当前知识库的重点内容')}>总结当前知识库</button><button onClick={() => setDraft('帮我找出需要跟进的事项')}>找出待跟进事项</button></div></div>}{conversation?.messages.filter(message => message.role !== 'system').map((message, index) => <article key={message.id || index} className={`kh-bot-message ${message.role}`}><span className="kh-bot-message-avatar">{message.role === 'user' ? <UserRound size={15} /> : <Bot size={15} />}</span><div className="kh-bot-message-body"><small>{message.role === 'user' ? '你' : selectedBot?.name || '知识库 Bot'}</small><p>{message.content}</p></div></article>)}{streaming && <article className="kh-bot-message assistant"><span className="kh-bot-message-avatar"><Bot size={15} /></span><div className="kh-bot-message-body"><small>{selectedBot?.name || '知识库 Bot'}</small><p>{streaming}<span className="kh-bot-cursor" /></p></div></article>}{busy && !streaming && <div className="kh-bot-thinking"><LoaderCircle size={15} />{runStatus || 'Bot 正在处理…'}</div>}<div ref={endRef} /></div><form className="kh-bot-composer" onSubmit={send}><div className="kh-bot-composer-meta">{runStatus && <span><i />{runStatus}</span>}<small>仅使用当前知识库授权资料</small></div><div className="kh-bot-composer-row"><textarea value={draft} disabled={busy} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(event) } }} placeholder={`给 ${selectedBot?.name || '知识库 Bot'} 发消息…`} aria-label="发送消息" rows={2} />{busy ? <button type="button" className="stop" onClick={() => void cancel()} title="停止生成"><Square size={17} /></button> : <button type="submit" disabled={!draft.trim()} title="发送消息"><Send size={17} /></button>}</div></form></main>
    {inspectorOpen && <aside className="kh-bot-inspector"><div className="kh-bot-inspector-head"><span>Bot 详情</span><button onClick={() => setInspectorOpen(false)} title="关闭详情"><X size={16} /></button></div>{draftBot && <><div className="kh-bot-profile"><span className="kh-bot-avatar xl">{botInitial(draftBot.name)}</span><input value={draftBot.name} onChange={event => setDraftBot({ ...draftBot, name: event.target.value })} aria-label="Bot 名称" /><span className="kh-bot-provider">KnowHub 原生 Bot</span></div><label className="kh-bot-field"><span><FileText size={14} />简介</span><textarea value={draftBot.description || ''} onChange={event => setDraftBot({ ...draftBot, description: event.target.value })} rows={4} placeholder="描述这个 Bot 的工作方式" /></label><label className="kh-bot-field"><span><Brain size={14} />模型</span><select value={draftBot.model_ref || 'knowledge-default'} onChange={event => setDraftBot({ ...draftBot, model_ref: event.target.value })}>{modelOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label className="kh-bot-field"><span><Shield size={14} />权限</span><select value={draftBot.permission_mode || 'read'} onChange={event => setDraftBot({ ...draftBot, permission_mode: event.target.value as BotInfo['permission_mode'] })}>{permissionOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select><small>实际访问仍受当前知识库授权范围限制。</small></label><label className="kh-bot-field"><span><Folder size={14} />工作文件夹</span><select value={draftBot.folder_id || ''} onChange={event => setDraftBot({ ...draftBot, folder_id: event.target.value || null })}><option value="">总工作区</option>{folders.map(folder => <option value={folder.id} key={folder.id}>{folder.name}</option>)}</select></label><label className="kh-bot-switch"><input type="checkbox" checked={draftBot.memory_enabled !== false} onChange={event => setDraftBot({ ...draftBot, memory_enabled: event.target.checked })} /><span><Brain size={14} />启用 Bot 记忆</span></label><label className="kh-bot-field"><span><Tag size={14} />标签</span><input value={(draftBot.tags || []).join(', ')} onChange={event => setDraftBot({ ...draftBot, tags: event.target.value.split(',').map(tag => tag.trim()).filter(Boolean).slice(0, 8) })} placeholder="研究, 汇报" /></label><div className="kh-bot-inspector-stats"><span><b>{conversation?.turns?.length || 0}</b> 轮对话</span><span><b>{conversation?.messages.filter(message => message.role === 'assistant').length || 0}</b> 条回答</span></div><button className="kh-bot-save" onClick={() => void saveBot()} disabled={savingBot}>{savingBot ? '保存中…' : '保存设置'}</button>{!draftBot.is_default && <button className="kh-bot-delete" onClick={() => void deleteBot()}><Trash2 size={14} />删除 Bot</button>}</>}</aside>}
  </section>
}
