'use client'

import {useEffect, useRef, useState} from 'react'
import Link from 'next/link'
import {FileCode2, Plus, RefreshCw, Save, Upload} from 'lucide-react'
import {api, errorText} from '@/lib/knowhub'
import {useDirty} from '../UI'

type NativeBot = {id:string;name:string;role?:string;capabilities?:string[];packs?:string[]}
type Capability = {name:string;kind:string;description?:string;content?:string;items?:string[];updatedAt?:number}
type Team = {bots:NativeBot[];capabilities:Capability[];readOnly?:string|null}
type Connection = {state:string;frame_url:string|null;message?:string}
type Draft = {name:string;description:string;content:string;original?:Capability}
function attached(bot:NativeBot, items:Capability[]) {
  const names=new Set(bot.capabilities||[])
  for(const name of bot.packs||[]) for(const child of items.find(c=>c.name===name)?.items||[]) names.add(child)
  return items.filter(c=>c.kind==='skill'&&names.has(c.name))
}
async function native<T>(frame:string,endpoint:string,payload:unknown={},signal?:AbortSignal):Promise<T> {
  if(!frame.startsWith('/api/kh/assistant/frame/')) throw new Error('Bot 工作区地址无效，请重新连接。')
  const response=await fetch(frame+'api/bot',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint,payload}),signal:signal||AbortSignal.timeout(20000)})
  const result=await response.json()
  if(!response.ok||!result.ok) throw new Error(result.error?.message||`Bot 请求失败（${response.status}）`)
  return result.value as T
}

export default function BotSkillsWorkspace() {
  const [team,setTeam]=useState<Team|null>(null),[frame,setFrame]=useState(''),[connecting,setConnecting]=useState(true)
  const [connectionError,setConnectionError]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[retry,setRetry]=useState(0)
  const [selected,setSelected]=useState(''),[search,setSearch]=useState('')
  const [draft,setDraft]=useState<Draft|null>(null),[base,setBase]=useState(''),[busy,setBusy]=useState(false)
  const live=useRef(true)
  useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  const dirty=!!draft&&JSON.stringify(draft)!==base
  useDirty(dirty)
  function leaveEditor(){if(busy)return false;if(dirty&&!window.confirm('当前 Skill 有未保存的修改，确定放弃？'))return false;setDraft(null);setNotice('');setError('');return true}
  function edit(value:Draft){if(!leaveEditor())return;setDraft(value);setBase(JSON.stringify(value))}
  useEffect(()=>{
    setTeam(null);setFrame('');setConnectionError('');setConnecting(true)
    const controller=new AbortController()
    let timer:ReturnType<typeof setTimeout>
    const deadline=setTimeout(()=>{setConnecting(false);setConnectionError('连接 Skill 工作区超时，请重试。');controller.abort()},45000)
    const fail=(e:unknown)=>{if(!controller.signal.aborted){setConnectionError(errorText(e));setConnecting(false);clearTimeout(deadline)}}
    const receive=async(value:Connection)=>{
      if(controller.signal.aborted)return
      if(value.state==='ready'&&value.frame_url){
        const state=await native<Team>(value.frame_url,'state',{},controller.signal)
        if(controller.signal.aborted)return
        setFrame(value.frame_url);setTeam(state);setConnecting(false);clearTimeout(deadline)
      } else if(value.state==='starting') {
        timer=setTimeout(()=>{void api<Connection>('/ds-bot/status',{signal:controller.signal}).then(receive).catch(fail)},1000)
      } else throw new Error(value.message||'Skill 工作区未就绪，请到助手页检查连接。')
    }
    void api<Connection>('/ds-bot/prepare',{method:'POST',body:JSON.stringify({take_over:false}),signal:controller.signal}).then(receive).catch(fail)
    return()=>{controller.abort();clearTimeout(timer);clearTimeout(deadline)}
  },[retry])
  const bot=team?.bots.find(b=>b.id===selected)
  const skills=team?.capabilities.filter(c=>c.kind==='skill')||[]
  const shown=(bot?attached(bot,team?.capabilities||[]):skills).filter(c=>`${c.name} ${c.description||''}`.toLowerCase().includes(search.toLowerCase()))
  const editable=!!frame&&!team?.readOnly
  async function refreshTeam(){if(!frame||busy)return;setBusy(true);setError('');try{setTeam(await native<Team>(frame,'state'))}catch(e){setError(errorText(e))}finally{setBusy(false)}}
  async function save(){
    if(!draft||busy||!editable)return
    setBusy(true);setError('');setNotice('')
    try {
      const current=await native<Team>(frame,'state')
      const existing=current.capabilities.find(c=>c.name===draft.name.trim())
      if(draft.original ? JSON.stringify(existing)!==JSON.stringify(draft.original) : !!existing)throw new Error('该 Skill 已发生变化或名称已存在，请重新打开最新内容。')
      const value=await native<Capability>(frame,'capability-save',{name:draft.name.trim(),kind:'skill',description:draft.description,content:draft.content})
      const verified=await native<Team>(frame,'state')
      const actual=verified.capabilities.find(c=>c.name===value.name)
      if(actual?.content!==draft.content.trim())throw new Error('保存后校验未通过，请刷新核对。')
      if(!live.current)return
      const saved={...draft,content:actual.content||'',original:actual}
      setTeam(verified);setDraft(saved);setBase(JSON.stringify(saved));setNotice('Skill 已保存，并重新读取核对内容。')
    }catch(e){if(live.current)setError(errorText(e))}finally{if(live.current)setBusy(false)}
  }
  async function importFile(file:File|undefined){
    if(!file||!draft)return
    if(file.size>1024*1024){setError('Skill 文件请控制在 1 MB 以内。');return}
    if(!/\.md$/i.test(file.name)){setError('请选择 Markdown（.md）文件；多文件 Skill 请在 Bot 中管理。');return}
    try{const content=await file.text();setDraft(current=>current===draft?{...draft,content}:current)}catch(e){setError(errorText(e))}
  }
  return <section className="kh-bot-workspace" aria-label="Skill 管理">
    <div className="kh-bot-toolbar"><div><h2>Skill 技能库</h2><p className="kh-skill-description">当前账号的共享技能，可供多个 Bot 使用。</p></div><Link href="/assistant">打开 kbot 工作区</Link></div>
    {error&&<p role="alert" className="kh-skill-error">{error}</p>}{notice&&<p role="status" className="kh-plugins-notice">{notice}</p>}
    {connecting&&<p role="status">正在读取 Skill…</p>}
    {connectionError&&<div className="kh-skill-error" role="alert"><p>{connectionError}</p><button onClick={()=>setRetry(v=>v+1)}>重新连接</button><Link href="/assistant">到助手页检查</Link></div>}
    {team&&<section className="kh-skill-list">
      <header className="kh-skill-controls"><label>搜索 Skill<input aria-label="搜索 Skill" placeholder="名称或说明" value={search} onChange={e=>setSearch(e.target.value)}/></label><label>使用技能的 Bot<select aria-label="按 Bot 查看 Skill" value={selected} onChange={e=>{if(leaveEditor())setSelected(e.target.value)}}><option value="">全部共享 Skill</option>{team.bots.map(b=><option value={b.id} key={b.id}>{b.name}</option>)}</select></label><div className="kh-plugin-actions"><button disabled={busy} onClick={()=>void refreshTeam()} aria-label="刷新 Skill"><RefreshCw size={16}/></button><button disabled={busy||!editable} onClick={()=>edit({name:'',description:'',content:''})}><Plus size={16}/>新建 / 导入 Skill</button></div></header>
      <p className="kh-skill-description">{shown.length} 个 Skill{bot?` · ${bot.name}`:''}</p>
      {shown.map(c=><button key={c.name} className="kh-skill-row" onClick={()=>edit({name:c.name,description:c.description||'',content:c.content||'',original:c})}><FileCode2 size={19}/><span><strong>{c.name}</strong><small>{c.description||'查看保存的 Skill 内容'}</small></span><span>查看 / 编辑</span></button>)}
      {!shown.length&&<p className="kh-skill-empty">{search||bot?'没有匹配的 Skill，请调整筛选条件。':'还没有共享 Skill。点击“新建 / 导入 Skill”添加。'}</p>}
      {team.readOnly&&<p role="status">当前工作区只读：{team.readOnly}</p>}
    </section>}
    {draft&&<form className="kh-skill-editor" onSubmit={e=>{e.preventDefault();void save()}}>
      <header><h2>Skill 内容</h2><span>{dirty?'有未保存修改':draft.original?'已保存':'新建'}</span></header><p>共享定义的修改会影响使用它的 Bot；保存后可在 Bot 中安装。</p>
      <label>名称<input aria-label="Skill 名称" required maxLength={32} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="例如 hr-month-close" disabled={busy||!editable||!!draft.original} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
      <label>说明<input aria-label="Skill 说明" disabled={busy||!editable} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/></label>
      <label>Skill 正文<textarea aria-label="Skill 正文" required rows={14} disabled={busy||!editable} spellCheck={false} value={draft.content} onChange={e=>setDraft({...draft,content:e.target.value})}/></label>
      <footer><label className="kh-skill-upload"><Upload size={16}/>导入 .md 文件<input aria-label="导入 Skill 文件" type="file" accept=".md,text/markdown" disabled={busy||!editable} onChange={e=>{void importFile(e.target.files?.[0]);e.target.value=''}}/></label><div><button type="button" disabled={busy} onClick={leaveEditor}>关闭</button><button type="submit" className="kh-skill-save" disabled={busy||!editable||!dirty||!draft.name.trim()||!draft.content.trim()}><Save size={16}/>{busy?'保存并校验中…':'保存内容'}</button></div></footer>
    </form>}
  </section>
}
