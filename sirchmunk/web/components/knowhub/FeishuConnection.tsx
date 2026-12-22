'use client'
import {useEffect,useRef,useState} from 'react'
import {CalendarDays,Check,Copy,ExternalLink,ListTodo,RefreshCw} from 'lucide-react'
import {api,post,useResource,useQuery,errorText} from '@/lib/knowhub'
import {ErrorBox,Loading} from './UI'
import './feishu-connection.css'
import {FeishuSyncSettings} from './FeishuSyncPanel'

type Account={write_ready:boolean;connected:boolean;display_name:string;calendar_id:string;tasklist_id:string}
type Registration={app_id:string;app_name:string;redirect_urls:string[];allow_refresh_token:boolean}
type Calendar={calendar_id:string;summary:string;role:string;type?:string}
type Tasklist={guid:string;name:string}
type Resource<T>={items:T[];has_more:boolean;page_token:string;identity:'app'|'user'}
type Status={app_id:string;has_secret:boolean;calendar_name:string;local_area:string;sync_enabled:boolean;account:Account;last_check:null|{checked_at:string;app_valid:boolean;resources:{name:string;code:number;accessible:boolean;items:Record<string,string>[];has_more:boolean}[]}}
type EventTime={timestamp?:string;date?:string;timezone?:string}
type FeishuEvent={event_id:string;summary:string;start_time:EventTime;end_time:EventTime;status:string}
type Task={guid:string;summary:string;start?:{timestamp:string;is_all_day:boolean};due?:{timestamp:string;is_all_day:boolean};completed_at?:string}
const root='/admin/feishu-connection'
const day=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
const eventTime=(t?:EventTime)=>t?.timestamp?new Date(Number(t.timestamp)*1000).toLocaleString('zh-CN',{hour12:false}):t?.date||'未设置'
const taskTime=(t?:Task['due'])=>t?.timestamp?(t.is_all_day?new Date(Number(t.timestamp)).toLocaleDateString('zh-CN'):new Date(Number(t.timestamp)).toLocaleString('zh-CN',{hour12:false})):'未设置'
function usePages<T>(path:string|null){
 const first=useResource<Resource<T>>(path),[extra,setExtra]=useState<T[]>([]),[next,setNext]=useState<Resource<T>|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const pending=useRef<AbortController|null>(null)
 useEffect(()=>{pending.current?.abort();pending.current=null;setExtra([]);setNext(null);setError('');setBusy(false);return()=>{pending.current?.abort();pending.current=null}},[path,first.data])
 const state=next||first.data
 async function more(){if(!path||!state?.page_token||pending.current)return;const controller=new AbortController();pending.current=controller;setBusy(true);setError('');try{const value=await api<Resource<T>>(`${path}${path.includes('?')?'&':'?'}page_token=${encodeURIComponent(state.page_token)}`,{signal:controller.signal});if(!controller.signal.aborted){setExtra(rows=>[...rows,...value.items]);setNext(value)}}catch(e){if(!controller.signal.aborted)setError(errorText(e))}finally{if(pending.current===controller){pending.current=null;setBusy(false)}}}
 async function reload(){pending.current?.abort();pending.current=null;setExtra([]);setNext(null);setBusy(false);setError('');await first.reload()}
 return {...first,reload,items:[...(first.data?.items||[]),...extra],hasMore:!!state?.has_more,more,busy,error:error||first.error}
}
export default function FeishuConnection(){
 const resource=useResource<Status>(root),query=useQuery()
 const [checked,setChecked]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[callback,setCallback]=useState('')
 const data=checked||resource.data
 const registration=useResource<Registration>(data?.has_secret?root+'/registration':null)
 const [calendar,setCalendar]=useState(''),[tasklist,setTasklist]=useState(''),[tab,setTab]=useState<'events'|'tasks'>('events')
 const [start,setStart]=useState(()=>day(new Date())),[end,setEnd]=useState(()=>{const d=new Date();d.setDate(d.getDate()+30);return day(d)})
 const calendars=usePages<Calendar>(data?.account.connected?root+'/resources/calendars':null)
 const tasklists=usePages<Tasklist>(data?.account.connected?root+'/resources/tasklists':null)
 const [eventQuery,setEventQuery]=useState('')
 const events=usePages<FeishuEvent>(eventQuery?root+'/resources/events?'+eventQuery:null)
 const tasks=usePages<Task>(tab==='tasks'&&data?.account.connected?root+'/resources/tasks'+(tasklist?'?tasklist_id='+encodeURIComponent(tasklist):''):null)
 useEffect(()=>setCallback(window.location.origin+'/api/kh/feishu/oauth/callback'),[])
 useEffect(()=>{if(data?.account.calendar_id)setCalendar(data.account.calendar_id);if(data?.account.tasklist_id)setTasklist(data.account.tasklist_id)},[data?.account.calendar_id,data?.account.tasklist_id])
 useEffect(()=>{if(!calendar&&calendars.items.length){const matches=calendars.items.filter(c=>c.summary===data?.calendar_name);if(matches.length===1)setCalendar(matches[0].calendar_id)}},[calendar,calendars.items,data?.calendar_name])
 useEffect(()=>setEventQuery(''),[calendar])
 async function refresh(){setBusy(true);setError('');try{setChecked(await api<Status>(root));await Promise.all([registration.reload(),calendars.reload(),tasklists.reload()]);if(eventQuery)await events.reload();if(tab==='tasks'&&data?.account.connected)await tasks.reload()}catch(e){setError(errorText(e))}finally{setBusy(false)}}
 async function authorize(){setBusy(true);setError('');try{const value=await post<{url:string}>(root+'/authorize',{});window.location.assign(value.url)}catch(e){setError(errorText(e));setBusy(false)}}
 async function bind(){setBusy(true);setError('');try{const account=await post<Account>(root+'/binding',{calendar_id:calendar,tasklist_id:tasklist});setChecked(current=>current?{...current,account}:data?{...data,account}:null);setNotice('已保存当前账号的日历与任务清单。')}catch(e){setError(errorText(e))}finally{setBusy(false)}}
 async function disconnect(){if(!window.confirm('解除当前知识库账号的飞书授权？飞书中的日程与任务会保留。'))return;setBusy(true);try{await post(root+'/disconnect',{});setChecked(null);setCalendar('');setTasklist('');setEventQuery('');await resource.reload();await Promise.all([calendars.reload(),tasklists.reload()])}catch(e){setError(errorText(e))}finally{setBusy(false)}}
 function loadEvents(){setError('');if(!calendar)return;const from=new Date(start+'T00:00:00'),until=new Date(end+'T00:00:00');until.setDate(until.getDate()+1);if(!Number.isFinite(+from)||!Number.isFinite(+until)||+until<=+from||+until-+from>93*86400000){setError('请选择不超过 93 天的有效日期范围。');return}const q=new URLSearchParams({calendar_id:calendar,start:String(Math.floor(+from/1000)),end:String(Math.floor(+until/1000))}).toString();if(q===eventQuery)void events.reload();else setEventQuery(q)}
 return <section className="kh-feishu" aria-label="飞书日历与任务">
  <header><div><h2>飞书日历与任务</h2><p>仅连接你自己的日历与任务。其他成员无法查看，也无法修改你的同步配置。</p></div><span className={'kh-feishu-state '+(data?.account.connected?'connected':'')}>{data?.account.connected?<><Check size={15}/>个人账号已连接</>:'等待个人账号授权'}</span></header>
  {resource.error?<ErrorBox error={resource.error} retry={resource.reload}/>:resource.loading?<Loading/>:data&&<>
   {query.get('feishu_auth')==='connected'&&<p role="status" className="kh-feishu-notice">个人账号授权成功，正在读取可访问的日历。</p>}
   {query.get('feishu_auth')==='denied'&&<p role="status">你已取消飞书授权，可以随时重新连接。</p>}
   {query.get('feishu_auth')==='failed'&&<p role="alert" className="kh-feishu-error">授权未完成。请确认飞书重定向地址、用户身份权限已开通并发布，然后重新授权。</p>}
   <div className="kh-feishu-account"><div><strong>{data.account.connected?data.account.display_name:'连接你的飞书账号'}</strong><p>{data.account.connected?'授权凭据已加密保存，支持自动续期。':`应用权限已开通后，还需授权个人账号，才能读取“${data.calendar_name||'个人'}”日历。`}</p></div><div className="kh-feishu-actions"><button className="primary" disabled={busy||!data.has_secret} onClick={()=>void authorize()}><ExternalLink size={16}/>{data.account.connected?(data.account.write_ready?'重新授权个人账号':'补充日程与任务读写授权'):'授权飞书个人账号'}</button><button disabled={busy||!data.has_secret} onClick={()=>void refresh()}><RefreshCw size={15}/>{busy?'正在更新…':'刷新飞书数据'}</button>{data.account.connected&&<button disabled={busy} onClick={()=>void disconnect()}>解除连接</button>}</div></div>
   {!data.account.connected&&<details className="kh-feishu-setup" open><summary>首次授权：配置返回地址</summary><p>在飞书应用「安全设置 → 重定向 URL」添加以下地址，保存后点击上方授权按钮。</p><div className="kh-feishu-copy"><code>{callback}</code><button onClick={()=>void navigator.clipboard.writeText(callback).then(()=>setNotice('返回地址已复制。')).catch(()=>setError('复制失败，请选中地址手动复制。'))}><Copy size={15}/>复制地址</button></div><a href={`https://open.feishu.cn/app/${encodeURIComponent(data.app_id)}`} target="_blank" rel="noreferrer">打开飞书应用后台</a></details>}
   {error&&<ErrorBox error={error}/>} {notice&&<p role="status" className="kh-feishu-notice">{notice}</p>}
   {registration.error&&<ErrorBox error={registration.error} retry={registration.reload}/>}
   {registration.data&&<div className="kh-feishu-registration"><p>当前飞书应用：<strong>{registration.data.app_name}</strong> <code>{registration.data.app_id}</code></p>{registration.data.redirect_urls.some(url=>url.split('#')[0].split('?')[0]===callback)?<p className="kh-feishu-notice">返回地址已在当前应用生效。</p>:<p className="kh-feishu-error" role="alert">返回地址尚未在当前应用生效。飞书接口返回 {registration.data.redirect_urls.length} 个登记地址；请核对上方应用 ID、保存配置，并检查待发布修改。</p>}</div>}
   <div className="kh-feishu-resources"><label><span><CalendarDays size={17}/>查看日历</span><select aria-label="飞书日历" value={calendar} onChange={e=>setCalendar(e.target.value)}><option value="">请选择日历</option>{calendars.items.map(c=><option key={c.calendar_id} value={c.calendar_id}>{c.summary} · {({owner:'所有者',writer:'可编辑',reader:'可查看',free_busy_reader:'仅忙闲'} as Record<string,string>)[c.role]||c.role}</option>)}</select></label><label><span><ListTodo size={17}/>任务范围</span><select aria-label="飞书任务清单" value={tasklist} onChange={e=>setTasklist(e.target.value)}><option value="">我负责的任务</option>{tasklists.items.map(t=><option key={t.guid} value={t.guid}>{t.name}</option>)}</select></label><button disabled={busy||!data.account.connected||!calendar} onClick={()=>void bind()}>保存选择</button></div>
   {calendars.error&&<ErrorBox error={calendars.error} retry={calendars.reload}/>} {tasklists.error&&<ErrorBox error={tasklists.error} retry={tasklists.reload}/>}
   <div className="kh-feishu-more">{calendars.hasMore&&<button disabled={calendars.busy} onClick={()=>void calendars.more()}>加载更多日历</button>}{tasklists.hasMore&&<button disabled={tasklists.busy} onClick={()=>void tasklists.more()}>加载更多任务清单</button>}</div>
   {!calendars.loading&&!calendars.error&&!calendars.items.some(c=>c.summary===data.calendar_name)&&<p role="status" className="kh-feishu-hint">{calendars.data?.identity==='app'?'当前为应用身份；':'当前账号'}尚未找到“{data.calendar_name}”。{calendars.hasMore?'可继续加载日历。':data.account.connected?'请确认该日历已共享给当前飞书账号。':'请先完成上方个人账号授权。'}</p>}
   <FeishuSyncSettings calendarId={calendar} connected={data.account.connected}/>
   <nav className="kh-tabs" aria-label="飞书内容"><button className={tab==='events'?'active':''} onClick={()=>setTab('events')}><CalendarDays size={16}/>日历日程</button><button className={tab==='tasks'?'active':''} onClick={()=>setTab('tasks')}><ListTodo size={16}/>飞书待办</button></nav>
   {tab==='events'?<><form className="kh-feishu-dates" onSubmit={e=>{e.preventDefault();loadEvents()}}><label>开始日期<input aria-label="日程开始日期" type="date" required max={end} value={start} onChange={e=>setStart(e.target.value)}/></label><label>截止日期<input aria-label="日程截止日期" type="date" required min={start} value={end} onChange={e=>setEnd(e.target.value)}/></label><button className="primary" disabled={!calendar||events.loading}>查询日程</button></form>{events.error?<ErrorBox error={events.error} retry={events.reload}/>:events.loading?<Loading/>:eventQuery?<><p className="kh-feishu-count">已读取 {events.items.length} 条日程</p>{events.items.length?<div className="kh-table-wrap"><table className="kh-table"><thead><tr><th>日程</th><th>开始</th><th>截止</th><th>状态</th></tr></thead><tbody>{events.items.map(e=><tr key={e.event_id}><td>{e.summary||'未命名日程'}</td><td>{eventTime(e.start_time)}</td><td>{eventTime(e.end_time)}</td><td>{e.status==='cancelled'?'已取消':'正常'}</td></tr>)}</tbody></table></div>:<p className="kh-feishu-empty">所选日期内没有日程。</p>}{events.hasMore&&<button disabled={events.busy} onClick={()=>void events.more()}>加载更多日程</button>}</>:<p className="kh-feishu-empty">选择日历和日期，点击“查询日程”。</p>}</>:!data.account.connected?<p className="kh-feishu-empty">完成个人账号授权后，可读取你负责的任务。</p>:tasks.error?<ErrorBox error={tasks.error} retry={tasks.reload}/>:tasks.loading?<Loading/>:<><p className="kh-feishu-count">已读取 {tasks.items.length} 条任务</p>{tasks.items.length?<div className="kh-table-wrap"><table className="kh-table"><thead><tr><th>任务</th><th>开始</th><th>截止</th><th>状态</th></tr></thead><tbody>{tasks.items.map(t=><tr key={t.guid}><td>{t.summary}</td><td>{taskTime(t.start)}</td><td>{taskTime(t.due)}</td><td>{t.completed_at&&t.completed_at!=='0'?'已完成':'待完成'}</td></tr>)}</tbody></table></div>:<p className="kh-feishu-empty">当前范围内没有任务。</p>}{tasks.hasMore&&<button disabled={tasks.busy} onClick={()=>void tasks.more()}>加载更多任务</button>}</>}

  </>}
 </section>
}
