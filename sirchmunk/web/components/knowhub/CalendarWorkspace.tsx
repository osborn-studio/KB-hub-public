'use client'
import {useEffect,useMemo,useRef,useState} from 'react'
import {CalendarDays,ChevronLeft,ChevronRight,Clock3,MapPin,Plus,Search,Users,Video} from 'lucide-react'
import {useKnowhub} from '@/context/KnowhubContext'
import {errorText} from '@/lib/knowhub'
import {addDays,calendarApi,localDate,localDateTime,midnight,type CalendarEvent,type EventDraft} from '@/lib/calendar'
import {CloseButton,ErrorBox,Loading,Modal,useDirty} from './UI'
import './calendar.css'
import type {Task} from '@/lib/notes'

type View='day'|'week'|'month'
const weekdays=['周日','周一','周二','周三','周四','周五','周六']
const clock=(d:Date)=>d.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
const stamp=(d:Date)=>d.toLocaleDateString('zh-CN',{month:'long',day:'numeric'})
const overlaps=(event:CalendarEvent,day:Date)=>new Date(event.start_at)<addDays(day,1)&&new Date(event.end_at)>day

function positioned(events:CalendarEvent[],day:Date){
 const start=day.getTime(),end=addDays(day,1).getTime()
 const rows=events.filter(e=>!e.all_day&&overlaps(e,day)).map(event=>({event,from:Math.max(start,new Date(event.start_at).getTime()),to:Math.min(end,new Date(event.end_at).getTime()),lane:0}))
 rows.sort((a,b)=>a.from-b.from||b.to-a.to)
 const lanes:number[]=[]
 for(const row of rows){let lane=lanes.findIndex(until=>until<=row.from);if(lane<0)lane=lanes.length;lanes[lane]=row.to;row.lane=lane}
 return rows.map(row=>({...row,top:(row.from-start)/(end-start)*1440,height:Math.max(24,(row.to-row.from)/(end-start)*1440),left:row.lane/lanes.length*100,width:100/lanes.length}))
}

function EventEditor({event,initial,library,canCreate,onClose,onSaved}:{event:CalendarEvent|null;initial:Date;library:string;canCreate:boolean;onClose:()=>void;onSaved:()=>void}){
 const seed=useMemo(()=>({title:event?.title||'',start_at:localDateTime(event?new Date(event.start_at):initial),end_at:localDateTime(event?new Date(event.end_at):new Date(initial.getTime()+3600000)),all_day:event?.all_day||false,participants:event?.participants||'',location:event?.location||'',meeting_url:event?.meeting_url||'',description:event?.description||''}),[event,initial])
 const [draft,setDraft]=useState(seed),[busy,setBusy]=useState(false),[error,setError]=useState(''),[deleting,setDeleting]=useState(false)
 const dirty=JSON.stringify(seed)!==JSON.stringify(draft),editable=event?!!event.permissions.edit:canCreate
 useDirty(dirty)
 const update=(values:Partial<typeof draft>)=>setDraft(d=>({...d,...values}))
 async function save(){setBusy(true);setError('');try{const from=new Date(draft.start_at),until=new Date(draft.end_at);if(!Number.isFinite(from.getTime())||!Number.isFinite(until.getTime())||until<=from)throw Error('结束时间必须晚于开始时间');const body:EventDraft={...draft,start_at:from.toISOString(),end_at:until.toISOString()};if(event)await calendarApi.update(event,body);else await calendarApi.create(library,body);onSaved()}catch(e){setError(errorText(e))}finally{setBusy(false)}}
 return <Modal title={event?'日程详情':'创建日程'} dirty={dirty} onClose={onClose}>
  <form className="kc-editor" onSubmit={e=>{e.preventDefault();void save()}}>
   {error&&<ErrorBox error={error}/>}
   <fieldset disabled={busy||!editable}>
    <label className="kc-title-field"><span>主题</span><input autoFocus required maxLength={240} placeholder="添加日程主题" value={draft.title} onChange={e=>update({title:e.target.value})}/></label>
    <label className="kc-check"><input type="checkbox" checked={draft.all_day} onChange={e=>{const on=e.target.checked;const from=midnight(new Date(draft.start_at));update(on?{all_day:true,start_at:localDateTime(from),end_at:localDateTime(addDays(from,1))}:{all_day:false})}}/>全天日程</label>
    <div className="kc-date-fields"><Clock3 size={18}/><label>开始时间<input aria-label="日程开始时间" required type={draft.all_day?'date':'datetime-local'} value={draft.all_day?draft.start_at.slice(0,10):draft.start_at} onChange={e=>update({start_at:draft.all_day?e.target.value+'T00:00':e.target.value})}/></label><label>{draft.all_day?'结束日期（不含当天）':'结束时间'}<input aria-label="日程结束时间" required type={draft.all_day?'date':'datetime-local'} value={draft.all_day?draft.end_at.slice(0,10):draft.end_at} onChange={e=>update({end_at:draft.all_day?e.target.value+'T00:00':e.target.value})}/></label></div>
    <label className="kc-edit-row"><Users size={18}/><span>参与人<input placeholder="姓名或邮箱，以逗号分隔" value={draft.participants} onChange={e=>update({participants:e.target.value})}/><small>记录参与信息，不发送邀请。</small></span></label>
    <label className="kc-edit-row"><MapPin size={18}/><span>地点<input placeholder="添加地点" value={draft.location} onChange={e=>update({location:e.target.value})}/></span></label>
    <label className="kc-edit-row"><Video size={18}/><span>会议链接<input type="url" placeholder="https://" value={draft.meeting_url} onChange={e=>update({meeting_url:e.target.value})}/></span></label>
    <label className="kc-edit-row"><CalendarDays size={18}/><span>描述<textarea rows={3} placeholder="添加议程或备注" value={draft.description} onChange={e=>update({description:e.target.value})}/></span></label>
   </fieldset>
   {event?.meeting_url&&<a href={event.meeting_url} target="_blank" rel="noreferrer">打开会议链接</a>}
   <footer>{event?.permissions.delete&&<button className="kc-delete" type="button" disabled={busy} onClick={async()=>{if(!deleting){setDeleting(true);return}setBusy(true);try{await calendarApi.remove(event);onSaved()}catch(e){setError(errorText(e))}finally{setBusy(false)}}}>{deleting?'确认删除日程':'删除日程'}</button>}<CloseButton disabled={busy}/>{editable&&<button className="primary" disabled={busy}>{busy?'保存中…':'保存日程'}</button>}</footer>
  </form>
 </Modal>
}

export default function CalendarWorkspace({embedded=false,taskItems,taskScope,canCreateTask=false,onTaskOpen,onTaskCreate}:{embedded?:boolean;taskItems?:Task[];taskScope?:string;canCreateTask?:boolean;onTaskOpen?:(task:Task)=>void;onTaskCreate?:(start:Date)=>void}){
 const taskMode=taskItems!==undefined
 const kh=useKnowhub(),[libraryId,setLibraryId]=useState(''),[anchor,setAnchor]=useState(()=>midnight(new Date())),[view,setView]=useState<View>('week'),[events,setEvents]=useState<CalendarEvent[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[search,setSearch]=useState(''),[revision,setRevision]=useState(0),[shown,setShown]=useState(true),[editor,setEditor]=useState<{event:CalendarEvent|null;initial:Date}|null>(null)
 const scroller=useRef<HTMLDivElement>(null)
 const library=embedded?kh.library:kh.libraries.find(l=>l.id===libraryId)||kh.library||kh.libraries[0]
 const monthStart=new Date(anchor.getFullYear(),anchor.getMonth(),1),monthGrid=addDays(monthStart,-monthStart.getDay())
 const start=view==='day'?midnight(anchor):view==='week'?addDays(midnight(anchor),-anchor.getDay()):monthGrid
 const count=view==='day'?1:view==='week'?7:42,end=addDays(start,count),rangeKey=start.toISOString()+end.toISOString()
 const days=Array.from({length:count},(_,i)=>addDays(start,i)),miniDays=Array.from({length:42},(_,i)=>addDays(monthGrid,i))
 useEffect(()=>{if(taskMode){setLoading(false);return}if(!library){setLoading(false);return}let live=true;setLoading(true);setError('');setEvents([]);calendarApi.list(library.id,start,end).then(rows=>{if(live)setEvents(rows)}).catch(e=>{if(live)setError(errorText(e))}).finally(()=>{if(live)setLoading(false)});return()=>{live=false}},[library?.id,rangeKey,revision,taskMode])
 useEffect(()=>{if(scroller.current&&view!=='month')scroller.current.scrollTop=8*60},[view])
 const taskEvents:CalendarEvent[]=(taskItems||[]).filter(t=>t.due_at&&Number.isFinite(Date.parse(t.due_at))).map(t=>{const due=new Date(t.due_at!),from=t.start_at?new Date(t.start_at):midnight(due);return {id:t.id,library_id:t.library_id,owner_id:'',title:(t.start_at?'':clock(due)+' 截止 · ')+t.title,start_at:from.toISOString(),end_at:(t.start_at?due:addDays(from,1)).toISOString(),all_day:!t.start_at,participants:'',location:'',meeting_url:'',description:t.description,revision:t.revision,permissions:t.permissions}})
 const visible=shown?(taskMode?taskEvents:events).filter(e=>!search||`${e.title} ${e.participants} ${e.description} ${e.location}`.toLowerCase().includes(search.toLowerCase())):[]
 const today=localDate(new Date()),canCreate=taskMode?canCreateTask:!!library?.permissions.upload
 const create=(day:Date,hour=day.getHours(),minute=day.getMinutes())=>{if(!canCreate)return;const initial=new Date(day);initial.setHours(hour,minute,0,0);if(taskMode){onTaskCreate?.(initial);return}setEditor({event:null,initial})}
 const openEvent=(event:CalendarEvent,initial:Date)=>{if(taskMode){const task=taskItems?.find(t=>t.id===event.id);if(task)onTaskOpen?.(task)}else setEditor({event,initial})}
 const createOnDate=(date:Date)=>{const current=new Date();create(date,current.getHours(),current.getMinutes())}
 const move=(n:number)=>setAnchor(d=>view==='month'?new Date(d.getFullYear(),d.getMonth()+n,1):addDays(d,n*(view==='week'?7:1)))
 const selectedDate=localDate(anchor)
 return <section className={`kc-workspace ${embedded?'kc-embedded':''}`}>
  <header className="kc-top">{!embedded&&<h1><CalendarDays size={21}/>日程</h1>}<button className="primary" disabled={!canCreate} onClick={()=>create(new Date())}><Plus size={17}/>{taskMode?'添加待办':'创建日程'}</button></header>
  <div className="kc-layout"><aside className="kc-sidebar">
   <div className="kc-mini-title"><strong>{anchor.getFullYear()}年{anchor.getMonth()+1}月</strong><button aria-label="上一月" onClick={()=>setAnchor(d=>new Date(d.getFullYear(),d.getMonth()-1,1))}><ChevronLeft size={17}/></button><button aria-label="下一月" onClick={()=>setAnchor(d=>new Date(d.getFullYear(),d.getMonth()+1,1))}><ChevronRight size={17}/></button></div>
   <div className="kc-mini-grid">{weekdays.map(d=><span key={d}>{d.slice(1)}</span>)}{miniDays.map(d=><button key={localDate(d)} aria-label={`选择日期 ${localDate(d)}`} aria-pressed={selectedDate===localDate(d)} data-other={d.getMonth()!==anchor.getMonth()||undefined} data-today={localDate(d)===today||undefined} onClick={()=>setAnchor(d)}>{d.getDate()}</button>)}</div>
   <label className="kc-search"><Search size={16}/><input aria-label="搜索日程" placeholder="搜索日程或参与人" value={search} onChange={e=>setSearch(e.target.value)}/></label>
   {!embedded&&<label className="kc-library-label">知识库<select aria-label="日程知识库" value={library?.id||''} onChange={e=>{setLibraryId(e.target.value);setEditor(null)}}>{kh.libraries.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
   <h3>我的日历</h3><label className="kc-check"><input type="checkbox" checked={shown} onChange={e=>setShown(e.target.checked)}/>{taskMode?taskScope:library?.name||'未选择知识库'}</label><p className="kc-sidebar-note">{taskMode?'显示同一批待办的开始至截止区间。点击时间段添加待办，点击卡片修改。':'日程随知识库保存，对有访问权限的成员可见。'}</p>
  </aside><div className="kc-main">
   <div className="kc-toolbar"><div><button onClick={()=>setAnchor(midnight(new Date()))}>今天</button><button aria-label="上一周期" onClick={()=>move(-1)}><ChevronLeft size={20}/></button><button aria-label="下一周期" onClick={()=>move(1)}><ChevronRight size={20}/></button><strong>{view==='month'?`${anchor.getFullYear()}年${anchor.getMonth()+1}月`:`${start.getFullYear()}年${stamp(start)}${count>1?' — '+stamp(addDays(end,-1)):''}`}</strong></div><div className="kc-view">{(['day','week','month'] as const).map((key,i)=><button key={key} aria-pressed={view===key} onClick={()=>setView(key)}>{['日','周','月'][i]}</button>)}</div></div>
   {error&&<ErrorBox error={error} retry={()=>setRevision(n=>n+1)}/>} {!taskMode&&!library&&<p className="kc-empty">请先创建或加入一个知识库。</p>}
   {loading&&<div className="kc-loading"><Loading text="正在加载日程…"/></div>}
   {view==='month'?<div className="kc-month-scroll"><div className="kc-month">{weekdays.map(d=><div className="kc-month-head" key={d}>{d}</div>)}{days.map(d=><div className="kc-month-cell" key={localDate(d)} data-other={d.getMonth()!==anchor.getMonth()||undefined}><button className="kc-month-date" data-today={localDate(d)===today||undefined} aria-label={`在 ${localDate(d)} ${taskMode?'添加待办':'创建日程'}`} disabled={!canCreate||loading} onClick={()=>createOnDate(d)}>{d.getDate()}</button>{visible.filter(e=>overlaps(e,d)).map(e=><button className="kc-month-event" key={e.id} onClick={()=>openEvent(e,d)}>{e.all_day?'全天':clock(new Date(e.start_at))} {e.title}</button>)}</div>)}</div></div>:<div className="kc-time-scroll" ref={scroller}>
    <div className={`kc-time-board ${view==='day'?'kc-day-board':''}`} style={{gridTemplateColumns:`64px repeat(${count},minmax(100px,1fr))`}}>
     <div className="kc-timezone">GMT{new Date().getTimezoneOffset()<=0?'+':'−'}{Math.abs(new Date().getTimezoneOffset())/60}</div>{days.map(d=><div className="kc-day-heading" key={localDate(d)} data-today={localDate(d)===today||undefined}><span>{weekdays[d.getDay()]}</span><strong>{d.getDate()}</strong></div>)}
     <div className="kc-all-label">全天</div>{days.map(d=><div className="kc-all-day" key={localDate(d)}>{visible.filter(e=>e.all_day&&overlaps(e,d)).map(e=><button key={e.id} onClick={()=>openEvent(e,d)}>{e.title}</button>)}</div>)}
     <div className="kc-hours">{Array.from({length:24},(_,h)=><span key={h} style={{top:h*60}}>{String(h).padStart(2,'0')}:00</span>)}</div>
     {days.map(d=><div className="kc-day-column" key={localDate(d)}>{Array.from({length:48},(_,slot)=><button className="kc-slot" key={slot} aria-label={`${localDate(d)} ${String(Math.floor(slot/2)).padStart(2,'0')}:${slot%2?'30':'00'} ${taskMode?'添加待办':'创建日程'}`} disabled={!canCreate||loading} onClick={()=>create(d,Math.floor(slot/2),(slot%2)*30)}/>)}{positioned(visible,d).map(({event,top,height,left,width})=><button className="kc-event" key={event.id} style={{top,height,left:`calc(${left}% + 2px)`,width:`calc(${width}% - 4px)`}} onClick={()=>openEvent(event,d)} title={`${event.title} ${clock(new Date(event.start_at))}–${clock(new Date(event.end_at))}`}><strong>{event.title}</strong><span>{clock(new Date(event.start_at))}–{clock(new Date(event.end_at))}</span>{height>65&&event.location&&<small>{event.location}</small>}</button>)}</div>)}
    </div>
   </div>}
  </div></div>
  {!taskMode&&editor&&library&&<EventEditor key={editor.event?.id||editor.initial.toISOString()} event={editor.event} initial={editor.initial} library={library.id} canCreate={canCreate} onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);setRevision(n=>n+1)}}/>}
 </section>
}
