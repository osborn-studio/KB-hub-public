'use client'
import {useEffect, useState} from 'react'
import {Cable, Check, Copy, KeyRound, RefreshCw, Unplug} from 'lucide-react'
import {api, errorText, post} from '@/lib/knowhub'
import {Modal, ErrorBox} from './UI'
import './knowledge-mcp.css'

export type Configuration={library?:{id:string;name:string}|null;url:string;configured:boolean;transport:string;scope:string;tools:{name:string;description:string}[];access:{mode:string;expires_at:number}|null;token?:string}
export default function KnowledgeMcp({legal=false,onUpdated}:{legal?:boolean;onUpdated?:()=>void}){
  const [open,setOpen]=useState(false)
  return <><button className="kh-mcp-open" onClick={()=>setOpen(true)}><Cable size={16}/>{legal?'配置法律资料库 MCP':'配置通用 MCP'}</button>{open&&<McpPanel legal={legal} onClose={()=>{setOpen(false);onUpdated?.()}}/>}</>
}
function McpPanel({onClose,legal}:{onClose:()=>void;legal:boolean}){
  const route=legal?'/legal/mcp/access':'/mcp/access'
  const [config,setConfig]=useState<Configuration|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[copied,setCopied]=useState(''),[mode,setMode]=useState('read_write')
  useEffect(()=>{let live=true;api<Configuration>(route).then(v=>{if(live){setConfig(v);setMode(v.access?.mode||'read_write')}}).catch(e=>{if(live)setError(errorText(e))});return()=>{live=false}},[])
  const example=(token='<YOUR_MCP_TOKEN>')=>JSON.stringify({mcpServers:{[legal?'knowhub-legal':'knowhub']:{url:config?.url||'',headers:{Authorization:'Bearer '+token}}}},null,2)
  async function copy(text:string,label:string){try{await navigator.clipboard.writeText(text);setCopied(label)}catch{setError('未能复制，请手动选择并复制配置内容。')}}
  async function generate(){setBusy(true);setError('');try{setConfig(await post<Configuration>(route,{mode}));setCopied('')}catch(e){setError(errorText(e))}finally{setBusy(false)}}
  async function revoke(){setBusy(true);setError('');try{await api(route,{method:'DELETE'});setConfig(current=>current?{...current,configured:false,access:null,token:undefined}:null)}catch(e){setError(errorText(e))}finally{setBusy(false)}}
  return <Modal title={legal?'法律资料库 MCP':'连接知识库 MCP'} onClose={onClose}><div className="kh-mcp-panel">
    <p className="kh-mcp-intro">{legal?'专用于法律资料库。批量导入前检查重复，自动跳过相同文件；不会写入其他知识库。':'将知识库连接到支持 MCP 的客户端，直接检索资料、读取文件和保存笔记。'}</p>
    {error&&<ErrorBox error={error}/>}
    {!config?<p role="status">正在读取连接配置…</p>:<>
      <div className="kh-mcp-status"><span className={config.configured?'ready':''}/>{config.configured?'已授权连接':'接口已就绪，生成令牌后连接'}<small>Streamable HTTP</small></div>
      <label className="kh-mcp-address">连接地址<div><input aria-label="MCP 连接地址" readOnly value={config.url}/><button title="复制连接地址" onClick={()=>void copy(config.url,'地址')}><Copy size={15}/></button></div></label>
      <div className="kh-mcp-access"><div><KeyRound size={18}/><strong>访问权限</strong></div><select aria-label="MCP 访问权限" value={mode} onChange={e=>setMode(e.target.value)} disabled={busy}><option value="read_write">{legal?'检索、查重与导入':'检索与编辑'}</option><option value="read_only">只读检索</option></select><p>遵守当前账号的知识库权限。{config.access?`授权有效至 ${new Date(config.access.expires_at*1000).toLocaleDateString('zh-CN')}。`:'令牌默认有效期为 30 天。'}</p><div className="kh-actions"><button className="primary" disabled={busy} onClick={()=>void generate()}>{config.configured?<RefreshCw size={14}/>:<KeyRound size={14}/>} {busy?'处理中…':config.configured?'重新生成令牌':'生成访问令牌'}</button>{config.configured&&<button disabled={busy} onClick={()=>void revoke()}><Unplug size={14}/>撤销授权</button>}</div>{config.token&&<div className="kh-mcp-key"><input type="password" aria-label="新生成的 MCP 令牌" readOnly value={config.token}/><button onClick={()=>void copy(config.token!,'令牌')}>复制令牌</button><small>请立即复制保存；关闭窗口后不再显示。重新生成会使旧令牌失效。</small></div>}</div>
      <div className="kh-mcp-example"><header><strong>客户端配置</strong><button disabled={!config.token} onClick={()=>void copy(example(config.token),'配置')}><Copy size={14}/>复制完整配置</button></header><pre>{example()}</pre><p>客户端选择 HTTP / Streamable HTTP。将令牌填入 Authorization 请求头；本机客户端使用上面的地址。</p></div>
      <details className="kh-mcp-tools"><summary>{config.tools.length} 个可用工具</summary>{config.tools.map(t=><div key={t.name}><code>{t.name}</code><p>{t.description}</p></div>)}</details>
      {copied&&<p className="kh-mcp-copied" role="status"><Check size={15}/>{copied}已复制</p>}
    </>}
  </div></Modal>
}
