'use client'
import {useEffect,useRef,useState} from 'react'
import {RefreshCw,LockKeyhole,Settings2} from 'lucide-react'
import {api,post,errorText} from '@/lib/knowhub'
import {ErrorBox} from './UI'
import './feishu-connection.css'

type SyncState={enabled:boolean;configured:boolean;running:boolean;calendar_id:string;table_ids:string[];import_table:string;sync_tasks:boolean;timezone:string;last_sync?:string;change_token?:number;changed?:number;account:{connected:boolean;write_ready:boolean};errors?:{code:string;message:string;task_id?:string}[];options:{id:string;title:string;library_name:string;library_id:string}[]}
const root='/feishu/sync'
function useSync(){
 const [state,setState]=useState<SyncState|null>(null),[error,setError]=useState('')
 const alive=useRef(true),request=useRef(false)
 async function refresh(){if(request.current)return;request.current=true;try{const value=await api<SyncState>(root);if(alive.current){setState(value);setError('')}}catch(e){if(alive.current)setError(errorText(e))}finally{request.current=false}}
 useEffect(()=>{alive.current=true;void refresh();const timer=setInterval(()=>{if(document.visibilityState==='visible')void refresh()},5000);return()=>{alive.current=false;clearInterval(timer)}},[])
 return {state,error,refresh}
}
export function FeishuSyncSettings({calendarId,connected}:{calendarId:string;connected:boolean}){
 const {state,error,refresh}=useSync(),[selected,setSelected]=useState<string[]>([]),[syncTasks,setSyncTasks]=useState(true),[busy,setBusy]=useState(false),[failure,setFailure]=useState(''),[notice,setNotice]=useState('')
 const initialized=useRef(false)
 useEffect(()=>{if(state&&!initialized.current){initialized.current=true;setSelected(state.table_ids);setSyncTasks(state.sync_tasks)}},[state])
 async function save(enabled:boolean){setBusy(true);setFailure('');try{await post(root+'/config',{enabled,calendar_id:calendarId,table_ids:selected,sync_tasks:syncTasks,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone});await refresh();setNotice(enabled?'个人同步已开启，日程会显示在「笔记与待办」。':'已停止自动同步，现有待办已保留。')}catch(e){setFailure(errorText(e))}finally{setBusy(false)}}
 return <section className="kh-feishu-sync-settings" aria-label="个人待办同步设置">
  <header><div><h3><LockKeyhole size={18}/>个人待办同步</h3><p>飞书日程导入「飞书日程」个人分组。只有你能查看和更新。</p></div><span>{state?.running?'正在同步…':state?.enabled?'每 30 秒自动同步':'尚未开启'}</span></header>
  <label className="kh-feishu-check"><input type="checkbox" checked={syncTasks} onChange={e=>setSyncTasks(e.target.checked)}/>同时同步飞书中「我负责的任务」及完成状态</label>
  <fieldset><legend>额外同步的个人待办分组</legend>{state?.options.filter(t=>t.id!==state.import_table).map(t=><label className="kh-feishu-check" key={t.id}><input type="checkbox" checked={selected.includes(t.id)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,t.id]:ids.filter(id=>id!==t.id))}/>{t.library_name} / {t.title}</label>)}{!state?.options.some(t=>t.id!==state.import_table)&&<p>默认仅同步新建的「飞书日程」分组。</p>}</fieldset>
  <p className="kh-feishu-hint">导入最近 30 天及未来 90 天的日程，重复日程按每次日期展示。带完整起止时间的待办会写入日历；无时间待办同步到飞书任务。删除本地待办只解除关联，飞书原日程保留。</p>
  {connected&&!state?.account.write_ready&&<p role="status" className="kh-feishu-notice">当前可导入飞书数据。请点击上方「补充日程与任务读写授权」，开启回写。</p>}
  {(error||failure)&&<ErrorBox error={failure||error}/>}{notice&&<p role="status">{notice}</p>}
  <div className="kh-feishu-actions"><button className="primary" disabled={busy||!connected||!calendarId} onClick={()=>void save(true)}>{busy?'正在保存…':state?.enabled?'保存同步范围':'开启个人同步'}</button>{state?.enabled&&<button disabled={busy||state.running} onClick={()=>void save(false)}>停止同步</button>}<a href="/notes?area=tasks&view=calendar">打开我的待办日程</a></div>
  <SyncResult state={state}/>
 </section>
}
function SyncResult({state}:{state:SyncState|null}){return <>{state?.last_sync&&<p className="kh-feishu-hint">最近同步：{new Date(state.last_sync).toLocaleString('zh-CN',{hour12:false})}</p>}{!!state?.errors?.length&&<div className="kh-feishu-sync-errors" role="status">{state.errors.slice(0,5).map((e,i)=><p key={`${e.task_id||e.code}-${i}`}>{e.message}{e.task_id&&<> <a href={`/notes?area=tasks&task=${encodeURIComponent(e.task_id)}`}>查看待办</a></>}</p>)}</div>}</>}
export function FeishuSyncBar({onChanged}:{onChanged:(tableIds:string[])=>void}){
 const {state,error,refresh}=useSync(),[busy,setBusy]=useState(false),[failure,setFailure]=useState(''),callback=useRef(onChanged),version=useRef<number|undefined>(undefined)
 callback.current=onChanged
 useEffect(()=>{if(state?.change_token!==undefined&&state.change_token!==version.current){if(version.current!==undefined)callback.current(state.table_ids);version.current=state.change_token}},[state?.change_token])
 async function run(){setBusy(true);setFailure('');try{await post(root+'/run',{});await refresh()}catch(e){setFailure(errorText(e))}finally{setBusy(false)}}
 const issues=state?.errors||[],lastSync=state?.last_sync?`最近同步：${new Date(state.last_sync).toLocaleString('zh-CN',{hour12:false})}`:'同步飞书日程与待办'
 return <div className="kh-feishu-sync-tools" role="group" aria-label="飞书同步操作">
  {state?.enabled&&<button type="button" disabled={busy||state.running} title={lastSync} aria-label="立即同步飞书" onClick={()=>void run()}><RefreshCw size={15}/>{busy||state.running?'同步中':'同步'}</button>}
  <a href="/settings?tab=feishu" aria-label="飞书同步设置" title="飞书同步设置"><Settings2 size={16}/></a>
  {!!(error||failure||issues.length)&&<details className="kh-feishu-sync-problem"><summary>同步异常</summary><div role="status">{(error||failure)&&<ErrorBox error={failure||error}/>}<SyncResult state={state}/></div></details>}
 </div>
}
