'use client'
import {useState} from 'react'
import {useResource} from '@/lib/knowhub'
import {ErrorBox,Loading} from './UI'

type Overview={engine:string;schema:string;connection:Record<string,string>;data_root:string;database_directory:string|null;originals_directory:string;attachments_directory:string;tables:{name:string;label:string;count:number;columns:string[]}[]}
type Records={items:Record<string,unknown>[];columns:string[];total:number;page:number;page_size:number}
const LABELS:Record<string,string>={id:'记录 ID',library_id:'知识库 ID',folder_id:'文件夹 ID',parent_id:'上级文件夹',name:'名称',title:'标题',space:'空间',owner_id:'所有者 ID',created_at:'创建时间',updated_at:'更新时间',mime:'文件类型',size:'字节数',current_version:'当前版本',revision:'版本号',source_id:'来源文件 ID',status:'状态',priority:'优先级',due_at:'截止时间',start_at:'开始时间',end_at:'结束时间',all_day:'全天'}
export default function DataBrowser(){
 const [table,setTable]=useState('libraries'),[page,setPage]=useState(1),[search,setSearch]=useState(''),[q,setQ]=useState('')
 const info=useResource<Overview>('/admin/data'),rows=useResource<Records>(`/admin/data/${table}?page=${page}&page_size=25&q=${encodeURIComponent(q)}`)
 return <div className="kh-data-browser">
  <h2>数据管理</h2><p className="kh-muted">查看当前服务的数据位置与业务记录。这里为只读视图；修改资料请使用知识库、笔记或待办页面。</p>
  {info.error?<ErrorBox error={info.error} retry={info.reload}/>:info.loading?<Loading/>:info.data&&<>
   <dl className="kh-data-locations">{[['数据库',`${info.data.engine} · ${info.data.connection.dbname||''} · ${info.data.schema}`],['数据库地址',info.data.connection.host?`${info.data.connection.host}:${info.data.connection.port||'5432'}`:'本地文件'],['数据库文件目录',info.data.database_directory||'由数据库服务管理'],['业务数据目录',info.data.data_root],['原件与笔记正文',info.data.originals_directory],['笔记图片附件',info.data.attachments_directory]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
   <p className="kh-muted">笔记内容按版本保存为文件，数据库保存目录、权限、版本关系、待办和日程。备份时需要同时备份数据库和业务数据目录。仅显示你有权访问的资料，不展示密码、密钥和会话。</p>
   <div className="kh-toolbar"><label>数据表 <select aria-label="数据表" value={table} onChange={e=>{setTable(e.target.value);setPage(1);setQ('');setSearch('')}}>{info.data.tables.map(t=><option key={t.name} value={t.name}>{t.label} · {t.name}（{t.count}）</option>)}</select></label><form onSubmit={e=>{e.preventDefault();setPage(1);setQ(search)}}><input aria-label="搜索后台记录" placeholder="搜索名称或标题" value={search} onChange={e=>setSearch(e.target.value)} maxLength={200}/><button>搜索</button></form><button onClick={()=>{void rows.reload();void info.reload()}}>刷新数据</button></div>
  </>}
  {rows.error?<ErrorBox error={rows.error} retry={rows.reload}/>:rows.loading?<Loading/>:rows.data&&<><div className="kh-table-wrap"><table className="kh-table"><thead><tr>{rows.data.columns.map(c=><th key={c}>{LABELS[c]||c}<small className="kh-muted" style={{display:'block'}}>{c}</small></th>)}</tr></thead><tbody>{rows.data.items.map((r,i)=><tr key={String(r.id??i)}>{rows.data!.columns.map(c=><td key={c} style={{maxWidth:300,overflowWrap:'anywhere'}}>{r[c]==null?'—':String(r[c])}</td>)}</tr>)}</tbody></table>{!rows.data.items.length&&<p>没有匹配的记录。</p>}</div><nav className="kh-toolbar" aria-label="后台数据分页"><span>共 {rows.data.total} 条 · 第 {page} 页 · 每页 25 条</span><button disabled={page===1} onClick={()=>setPage(p=>p-1)}>上一页</button><button disabled={page*25>=rows.data.total} onClick={()=>setPage(p=>p+1)}>下一页</button></nav></>}
  <style>{`.kh-data-locations{margin:20px 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px}.kh-data-locations dt{font-size:13px;color:#68758a;margin-bottom:6px}.kh-data-locations dd{margin:0;overflow-wrap:anywhere}.kh-data-browser .kh-toolbar{flex-wrap:wrap;margin:20px 0}.kh-data-browser form{display:flex;gap:8px;max-width:100%}.kh-data-browser form input{min-width:0}.kh-data-browser button{white-space:nowrap;flex-shrink:0}`}</style>
 </div>
}
