'use client'
import {useEffect,useState} from 'react'
import {Cable,Scale,Copy,Check,FileSearch,Files,ShieldCheck} from 'lucide-react'
import {api,errorText} from '@/lib/knowhub'
import KnowledgeMcp,{type Configuration} from './KnowledgeMcp'
import {ErrorBox} from './UI'
import './knowledge-mcp.css'

export default function McpSettings(){
 const [legal,setLegal]=useState<Configuration|null>(null),[general,setGeneral]=useState<Configuration|null>(null),[error,setError]=useState(''),[copied,setCopied]=useState(false)
 async function load(){setError('');const [a,b]=await Promise.allSettled([api<Configuration>('/legal/mcp/access'),api<Configuration>('/mcp/access')]);if(a.status==='fulfilled')setLegal(a.value);else setError(errorText(a.reason));if(b.status==='fulfilled')setGeneral(b.value)}
 useEffect(()=>{void load()},[])
 const sample={name:'kh_legal_check_duplicates',arguments:{files:[{filename:'法律资料样本.txt',text_content:'请在这里填入需要导入的法律原文。'}]}}
 return <div className="kh-mcp-settings">
  <section className="kh-legal-mcp-card"><header><span><Scale size={25}/></span><div><h2>法律资料库 MCP</h2><p>专用导入与查重入口</p></div><b>{legal?.configured?'已生成访问令牌':legal?.library?'接口已就绪':'未连接'}</b></header>
   {error&&<ErrorBox error={error} retry={()=>void load()}/>}
   <div className="kh-legal-target"><strong>目标知识库</strong><span>{legal?.library?.name||'等待配置'}</span>{legal?.library&&<a href={`/library?library=${legal.library.id}`}>打开法律资料库</a>}</div>
   <label className="kh-legal-address">MCP 连接地址<div><input readOnly aria-label="法律资料库 MCP 地址" value={legal?.url||''}/><button aria-label="复制法律 MCP 地址" disabled={!legal} onClick={async()=>{try{await navigator.clipboard.writeText(legal!.url);setCopied(true)}catch{setError('复制失败，请手动复制地址')}}}>{copied?<Check size={17}/>:<Copy size={17}/>}</button></div></label>
   <div className="kh-legal-features"><div><Files size={20}/><strong>批量导入</strong><p>每批最多 10 个文件，单文件 8 MiB，整批 16 MiB。支持 TXT、Markdown、PDF、DOCX、HTML。</p></div><div><FileSearch size={20}/><strong>先查重，再导入</strong><p>相同原件自动跳过；MCP 导入记录支持规范化全文查重。同名但内容不同的资料保留，并标记为版本线索。</p></div><div><ShieldCheck size={20}/><strong>法律资料库专用权限</strong><p>独立令牌，仅访问此库。可选择只读查重或允许导入，随时撤销授权。</p></div></div>
   <div className="kh-actions"><KnowledgeMcp legal onUpdated={()=>void load()}/><span className="kh-muted">HTTP / Streamable HTTP · Bearer 令牌</span></div>
   <details className="kh-legal-guide"><summary>查看导入与查重调用示例</summary><ol><li>配置连接，复制包含令牌的客户端配置。</li><li>调用 <code>kh_legal_check_duplicates</code>，查看每个文件的重复结果。</li><li>用相同参数调用 <code>kh_legal_import_files</code>，自动跳过重复项。</li><li>调用 <code>kh_legal_list_files</code>，检查文件处理状态；处理完成后检索和读取。</li></ol><pre>{JSON.stringify(sample,null,2)}</pre><p>二进制文件使用 <code>content_base64</code>，与 <code>text_content</code> 二选一。查重比较内容，不自动合并不同版本。</p></details>
  </section>
  <section className="kh-general-mcp-card"><Cable size={23}/><div><h3>通用知识库 MCP</h3><p>访问当前账号授权的其他知识库，支持检索、文件和笔记读写。</p>{general&&<code>{general.url}</code>}</div><KnowledgeMcp onUpdated={()=>void load()}/></section>
 </div>
}
