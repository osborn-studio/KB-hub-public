'use client';
import {useEffect,useState} from 'react';
import {date,useQuery,useResource} from '@/lib/knowhub';
import {Empty,ErrorBox,Loading} from './UI';

type Entry={id:string;created_at:string;level:string;component:string;code:string;message:string;task_id?:string;conversation_id?:string;source_id?:string;call_id?:string;details:Record<string,string>};
const names:Record<string,string>={model:'模型调用',chat:'知识问答',files:'文件与 Wiki',ocr:'图片与扫描件 OCR',api:'服务接口',system:'服务运行'};
export default function RuntimeLogs(){
 const query=useQuery(),[mode,setMode]=useState('local'),[level,setLevel]=useState(''),[component,setComponent]=useState(''),[input,setInput]=useState(''),[q,setQ]=useState(''),[page,setPage]=useState(1),[auto,setAuto]=useState(false);
 useEffect(()=>{const value=query.get('q')||'';setInput(value);setQ(value);setPage(1);},[query]);
 const local=useResource<{items:Entry[];total:number;page_size:number}>(mode==='local'?`/runtime-logs?level=${level}&component=${component}&q=${encodeURIComponent(q)}&page=${page}`:null,auto?10000:undefined);
 const industries=useResource<{key:string;name:string;features?:{editorial:boolean}}[]>('/hotspot/industries');
 const [industry,setIndustry]=useState('');const selected=industry||industries.data?.find(x=>x.features?.editorial)?.key;
 const engine=useResource<{items:Entry[]}>(mode==='engine'&&selected?`/hotspot/${encodeURIComponent(selected)}/editorial/logs`:null,auto?10000:undefined);
 const data=mode==='local'?local:engine;
 const [notice,setNotice]=useState(''),[manualCopy,setManualCopy]=useState('');
 async function copyDiagnostic(row:Entry){
  const value=JSON.stringify(row,null,2);
  try{await navigator.clipboard.writeText(value);setNotice('已复制脱敏诊断信息');setManualCopy('');return;}catch{}
  const input=document.createElement('textarea');input.value=value;input.style.position='fixed';input.style.left='-9999px';document.body.appendChild(input);input.select();
  try{if(document.execCommand('copy')){setNotice('已复制脱敏诊断信息');setManualCopy('');return;}}catch{}finally{input.remove();}
  setManualCopy(value);setNotice('当前桌面限制自动复制，已展开诊断内容，可全选复制。');
 }
 return <div className="kh-runtime"><h2>运行日志</h2><p className="kh-muted">查看错误原因与关联任务。日志不记录问题正文、资料内容或密钥；知识库日志持久保存，热点日志展示最近采集与生成任务。</p>
 <div className="kh-toolbar"><button className={mode==='local'?'primary':''} onClick={()=>setMode('local')}>知识库与问答</button><button className={mode==='engine'?'primary':''} onClick={()=>setMode('engine')}>热点采编</button><label className="kh-check"><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/>每 10 秒刷新</label><button onClick={data.reload}>刷新日志</button></div>
 {mode==='local'?<form className="kh-toolbar" onSubmit={e=>{e.preventDefault();setQ(input);setPage(1);}}><select aria-label="日志级别" value={level} onChange={e=>{setLevel(e.target.value);setPage(1);}}><option value="">全部级别</option><option value="error">错误</option><option value="warning">警告 / 重试</option><option value="info">正常运行</option></select><select aria-label="日志模块" value={component} onChange={e=>{setComponent(e.target.value);setPage(1);}}><option value="">全部环节</option>{Object.entries(names).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select><input aria-label="搜索运行日志" placeholder="错误代码、任务编号或原因" value={input} onChange={e=>setInput(e.target.value)}/><button type="submit">搜索</button><button type="button" onClick={()=>{setQ('');setInput('');setLevel('');setComponent('');setPage(1);}}>清空筛选</button></form>:<label>行业 <select aria-label="日志行业" value={selected||''} onChange={e=>setIndustry(e.target.value)}>{industries.data?.filter(x=>x.features?.editorial).map(x=><option key={x.key} value={x.key}>{x.name}</option>)}</select></label>}
 {notice&&<p role="status">{notice}</p>}{manualCopy&&<textarea aria-label="手动复制诊断信息" readOnly rows={8} value={manualCopy} onFocus={e=>e.currentTarget.select()}/>}{data.error?<ErrorBox error={data.error} retry={data.reload}/>:data.loading&&!data.data?<Loading/>:!data.data?.items.length?<Empty title="暂无匹配的运行日志"/>:<div className="kh-audit-list">{data.data.items.map(row=><details key={row.id} className="kh-audit-item"><summary><span className={`kh-badge ${row.level==='error'?'bad':row.level==='warning'?'warning':'good'}`}>{row.level==='error'?'错误':row.level==='warning'?'警告':'正常'}</span><span><strong>{names[row.component]||row.component} · {row.message}</strong><small>{row.code}</small></span><time>{date(row.created_at)}</time></summary><div className="kh-audit-detail"><p>日志编号：{row.id}</p>{row.task_id&&<p>任务编号：{row.task_id}</p>}{row.call_id&&<p>调用编号：{row.call_id}</p>}{Object.entries(row.details||{}).map(([k,v])=><p key={k}>{({model:'模型',purpose:'用途',http_status:'HTTP 状态',exception_type:'异常类型',stage:'处理阶段',attempt:'尝试次数',path:'接口',method:'请求方式',config_version:'配置版本'} as Record<string,string>)[k]||k}：{v}</p>)}<div className="kh-actions">{row.conversation_id&&<a className="kh-button" href={`/?conversation=${encodeURIComponent(row.conversation_id)}`}>打开相关对话</a>}{row.source_id&&<a className="kh-button" href={`/library?source=${encodeURIComponent(row.source_id)}`}>查看文件处理结果</a>}<button onClick={()=>void copyDiagnostic(row)}>复制诊断信息</button></div></div></details>)}</div>}
 {mode==='local'&&local.data&&<div className="kh-actions"><span>共 {local.data.total} 条 · 第 {page} 页</span><button disabled={page===1} onClick={()=>setPage(p=>p-1)}>上一页</button><button disabled={page*50>=local.data.total} onClick={()=>setPage(p=>p+1)}>下一页</button></div>}
 </div>;
}
