'use client'
import {useEffect,useId,useRef,useState} from 'react'
import {ChevronDown,Plus} from 'lucide-react'
import type {Library} from '@/lib/knowhub'
import {errorText} from '@/lib/knowhub'
import {quadrants,type Task,type TaskQuadrant,type TaskStatus} from '@/lib/notes'
import {taskTimePayload,taskTimeRange} from '@/lib/task-time'
import {TASK_STATES,dateLabel,day} from './workspace-model'

export type TaskBoardView='kanban'|'project'|'quadrant'|'calendar'
export type TaskCreateInput=Pick<Task,'title'|'status'|'quadrant'|'start_at'|'due_at'>
export type TaskCreateContext={key:number;status?:TaskStatus;quadrant?:TaskQuadrant;library?:string;start?:Date}
const labels={kanban:'状态看板',quadrant:'四象限',project:'项目分组',calendar:'日程'}
export default function TaskComposer({view,libraries,project,context,onCreate}:{view:TaskBoardView;libraries:Library[];project:string;context:TaskCreateContext|null;onCreate:(library:string,body:TaskCreateInput)=>Promise<void>}){
 const [title,setTitle]=useState(''),[library,setLibrary]=useState(''),[status,setStatus]=useState<TaskStatus>('todo'),[quadrant,setQuadrant]=useState<TaskQuadrant>('important')
 const [start,setStart]=useState(''),[due,setDue]=useState(''),[zone,setZone]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const [expanded,setExpanded]=useState(false),settingsId=useId()
 const input=useRef<HTMLInputElement>(null),timeEdited=useRef(false),submitting=useRef(false)
 const target=libraries.find(l=>l.id===library)||libraries.find(l=>l.id===project)||libraries[0]
 function range(date=new Date(),minutes=60){const values=taskTimeRange(date,minutes);setStart(values.start);setDue(values.due)}
 useEffect(()=>{range();setZone(Intl.DateTimeFormat().resolvedOptions().timeZone)},[])
 useEffect(()=>{if(project!=='all')setLibrary(project)},[project])
 useEffect(()=>{if(!context)return;setExpanded(true);if(context.status)setStatus(context.status);if(context.quadrant)setQuadrant(context.quadrant);if(context.library)setLibrary(context.library);if(context.start){range(context.start);timeEdited.current=true}else if(!title.trim()&&!timeEdited.current)range();input.current?.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'center'});input.current?.focus()},[context])
 async function submit(){if(!target||!title.trim()||submitting.current)return;setError('');try{const times=taskTimePayload(start,due);submitting.current=true;setBusy(true);await onCreate(target.id,{title:title.trim(),status,quadrant,...times});setTitle('');setExpanded(false);timeEdited.current=false;range()}catch(e){setExpanded(true);setError(errorText(e))}finally{submitting.current=false;setBusy(false)}}
 const fields={
  project:<label className="nw-task-field" key="project"><span>所属项目</span><select aria-label="新任务项目" value={target?.id||''} disabled={busy} onChange={e=>setLibrary(e.target.value)}>{libraries.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>,
  status:<fieldset className="nw-task-field" key="status" disabled={busy}><legend>任务状态</legend><div className="nw-status-choice" aria-label="新任务状态">{TASK_STATES.map(s=><button type="button" key={s.id} aria-pressed={status===s.id} className={status===s.id?'active':''} onClick={()=>setStatus(s.id)}><i style={{background:s.color}}/>{s.label}</button>)}</div></fieldset>,
  quadrant:<label className="nw-task-field" key="quadrant"><span>四象限</span><select aria-label="新任务四象限" value={quadrant} disabled={busy} onChange={e=>setQuadrant(e.target.value as TaskQuadrant)}>{Object.entries(quadrants).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>,
 }
 const order:('project'|'status'|'quadrant')[]=view==='quadrant'?['quadrant','status','project']:view==='kanban'?['status','quadrant','project']:['project','status','quadrant']
 const times=<div className="nw-task-time-range"><label>开始时间<input type="datetime-local" aria-label="新任务开始时间" value={start} disabled={busy} onChange={e=>{timeEdited.current=true;setStart(e.target.value)}}/></label><span className="nw-range-arrow" aria-hidden="true">→</span><label>截止时间<input type="datetime-local" aria-label="新任务截止时间" min={start} value={due} disabled={busy} onChange={e=>{timeEdited.current=true;setDue(e.target.value)}}/></label><div className="nw-duration"><span>电脑本地时间{zone?` · ${zone}`:''}</span><div><button type="button" disabled={busy} onClick={()=>{timeEdited.current=true;range()}}>现在开始</button>{[30,60,120].map(minutes=><button type="button" key={minutes} disabled={busy||!start} onClick={()=>{timeEdited.current=true;range(new Date(start),minutes)}}>{minutes<60?'30 分钟':`${minutes/60} 小时`}</button>)}</div></div></div>
 const timeSummary=start&&due&&Number.isFinite(Date.parse(start))&&Number.isFinite(Date.parse(due))?`${dateLabel(start)} → ${day(new Date(start))===day(new Date(due))?new Date(due).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}):dateLabel(due)}`:'设置开始与截止时间'
 const placement=view==='quadrant'?quadrants[quadrant]:TASK_STATES.find(s=>s.id===status)?.label
 return <form className="nw-composer nw-composer-compact" noValidate aria-label={`${labels[view]}添加待办`} onSubmit={e=>{e.preventDefault();void submit()}}>
  <div className="nw-compose-top"><Plus size={21}/><input ref={input} aria-label="待办标题" value={title} onFocus={()=>{if(!title.trim()&&!timeEdited.current)range()}} onChange={e=>setTitle(e.target.value)} placeholder="添加待办，安排开始与截止时间…" disabled={busy||!libraries.length}/><button className="nw-add-task" disabled={busy||!target||!title.trim()}>{busy?'保存中…':'添加待办'}</button></div>
  <button className="nw-compose-summary" type="button" aria-label={expanded?'收起待办设置':'展开待办设置'} aria-expanded={expanded} aria-controls={settingsId} onClick={()=>setExpanded(value=>!value)}><span className="nw-compose-summary-values"><span title={target?.name}>{target?.name||'选择项目'}</span><span>{timeSummary}</span><span>{placement}</span></span><span className="nw-compose-toggle">{expanded?'收起':'设置'}<ChevronDown size={15}/></span></button>
  <div id={settingsId} hidden={!expanded} className="nw-compose-details">{view==='calendar'&&times}<div className="nw-task-fields">{order.map(key=>fields[key])}</div>{view!=='calendar'&&times}</div>
  {error&&<p className="kn-error" role="alert">{error}</p>}
 </form>
}
