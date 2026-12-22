'use client'
import {useEffect, useState} from 'react'
import Link from 'next/link'
import {Bot, ExternalLink, LoaderCircle, RefreshCw} from 'lucide-react'
import {api, post, errorText} from '@/lib/knowhub'
import '@/app/assistant/source.css'

type Connection = {state:'idle'|'starting'|'ready'|'failed'; frame_url:string|null; message?:string; version:string}

// The shared shell retains the iframe and conversation across route changes.
export default function BotWorkspace() {
  const [connection,setConnection]=useState<Connection|null>(null)
  const [error,setError]=useState(''), [attempt,setAttempt]=useState(0)
  useEffect(()=>{
    setError('')
    let live=true
    let timer:ReturnType<typeof setTimeout>
    const receive=(value:Connection)=>{
      if(!live)return
      setConnection(value)
      if(value.state==='starting')timer=setTimeout(()=>void poll(),1200)
      if(value.state==='failed')setError(value.message||'Bot 连接失败，请重试')
    }
    const poll=async()=>{
      try{receive(await api<Connection>('/ds-bot/status'))}
      catch(e){if(live)setError(errorText(e))}
    }
    void post<Connection>('/ds-bot/prepare',{}).then(receive).catch(e=>{if(live)setError(errorText(e))})
    return()=>{live=false;clearTimeout(timer)}
  },[attempt])
  return <section className="kh-source-bot" aria-label="kbot 全局工作区">
    <header className="kh-source-bot-bar"><span><Bot size={16}/><strong>全部知识库</strong></span><div>
      <Link href="/assistant/history">此前对话</Link>
      {connection?.frame_url&&<a href={connection.frame_url} target="_blank" rel="noreferrer" title="在独立窗口打开 Bot"><ExternalLink size={15}/></a>}
      {connection?.state!=='ready'&&<button onClick={()=>setAttempt(v=>v+1)} aria-label="重新连接 Bot"><RefreshCw size={15}/></button>}
    </div></header>
    {connection?.state==='ready'&&connection.frame_url?
      <iframe className="kh-source-bot-frame" title="kbot" src={connection.frame_url} allow="microphone; camera; clipboard-write; fullscreen"/>:
      <div className="kh-source-bot-empty" role="status">{error?<Bot size={32}/>:<LoaderCircle className="kh-spin" size={32}/>}
        <h1>{error?'Bot 暂未连接':'正在连接你的 Bot'}</h1><p>{error||'首次打开后持续连接，可处理全部知识库，切换页面后继续使用。'}</p>
        {error&&<button onClick={()=>setAttempt(v=>v+1)}>重新连接</button>}
      </div>}
  </section>
}
