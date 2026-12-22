'use client'
import {useState} from 'react'
import {RefreshCw, Search, Users} from 'lucide-react'
import {useKnowhub} from '@/context/KnowhubContext'
import {date, number, useResource} from '@/lib/knowhub'
import {Empty, ErrorBox, Title} from './UI'
import UsageCity, {type UsageDay} from './UsageCity'
import './usage-page.css'

type Totals = {calls:number;input_tokens:number|null;output_tokens:number|null;total_tokens:number|null;unknown_calls:number}
type Employee = Totals & {id:string;name:string;username:string;active:boolean}
type Usage = Totals & {scope:string;selected_user_id:string|null;members:Employee[];employees:Employee[];models:(Totals & {model:string})[];daily:UsageDay[];daily_models:UsageDay[];start?:string;end?:string;updated_at:string}
export default function UsagePage() {
  const {user}=useKnowhub(), admin=user?.role==='admin'&&user.active
  const [start,setStart]=useState(''),[end,setEnd]=useState(''),[employee,setEmployee]=useState(''),[range,setRange]=useState(''),[search,setSearch]=useState('')
  const resource=useResource<Usage>(`/usage?tz_offset=${-new Date().getTimezoneOffset()}${range?`&${range}`:''}${admin&&employee?`&user_id=${encodeURIComponent(employee)}`:''}`)
  const d=resource.data
  const [directory,setDirectory]=useState<Employee[]>([])
  // Keep the directory available while a different employee's aggregates load.
  const members=d?.members||directory
  function selectEmployee(id:string){if(d?.members)setDirectory(d.members);setEmployee(id)}
  const selected=members.find(m=>m.id===employee)
  const employees=(d?.employees||[]).filter(m=>`${m.name} ${m.username}`.toLowerCase().includes(search.toLowerCase())).sort((a,b)=>(b.total_tokens??-1)-(a.total_tokens??-1)||b.calls-a.calls)
  function applyRange(){const params=new URLSearchParams();if(start)params.set('start',new Date(`${start}T00:00:00`).toISOString());if(end){const until=new Date(`${end}T00:00:00`);until.setDate(until.getDate()+1);params.set('end',until.toISOString())}setRange(params.toString())}
  return <section className="kh-panel kh-usage-page">
    <Title title="Token 消耗" description="查看成员用量，拖动图表探索每天的调用。" actions={<button disabled={resource.loading} onClick={resource.reload}><RefreshCw size={16}/>刷新用量</button>}/>
    <form className="kh-usage-filters" onSubmit={e=>{e.preventDefault();applyRange()}}>
      {admin&&<label className="kh-usage-member"><span><Users size={16}/>公司成员</span><select aria-label="选择员工" value={employee} onChange={e=>selectEmployee(e.target.value)}><option value="">全部成员</option>{members.map(m=><option key={m.id} value={m.id}>{m.name}（{m.username}）{m.active?'':' · 已停用'}</option>)}</select></label>}
      <label>开始日期<input aria-label="开始日期" type="date" value={start} max={end||undefined} onChange={e=>setStart(e.target.value)}/></label>
      <label>结束日期<input aria-label="结束日期" type="date" value={end} min={start||undefined} onChange={e=>setEnd(e.target.value)}/></label>
      <button className="primary">应用日期</button><button type="button" onClick={()=>{setStart('');setEnd('');setRange('')}}>全部期间</button>
    </form>
    {resource.error?<ErrorBox error={resource.error} retry={resource.reload}/>:resource.loading?<div className="kh-usage-skeleton" role="status">正在读取{selected?.name||'成员'}用量…<div/><div/></div>:d&&<>
      <div className="kh-usage-scope"><h2>{admin?(selected?`${selected.name} 的用量`:'全部成员用量'):'我的用量'}</h2><span>{range?'所选日期':'全部期间'} · 更新于 {date(d.updated_at)}</span></div>
      <dl className="kh-usage-totals">{[['总 Token',d.total_tokens],['输入 Token',d.input_tokens],['输出 Token',d.output_tokens],['模型调用',d.calls]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{number(value as number|null)}</dd></div>)}</dl>
      {d.unknown_calls>0&&<p className="kh-usage-note">{d.unknown_calls} 次调用未返回用量，保留为未知，不计作零。</p>}
      <UsageCity key={employee+range} daily={d.daily||[]} models={d.daily_models||[]} start={d.start} end={d.end}/>
      {admin&&<section className="kh-usage-employees" aria-label="员工用量明细">
        <header><div><h2>员工用量</h2><p>点击成员查看其每日趋势和模型明细。</p></div><label className="kh-usage-search"><Search size={16}/><input aria-label="搜索员工" placeholder="搜索姓名或账号" value={search} onChange={e=>setSearch(e.target.value)}/></label>{employee&&<button onClick={()=>selectEmployee('')}>返回全部成员</button>}</header>
        {employees.length?<div className="kh-table-wrap"><table className="kh-table"><thead><tr><th>成员 / 账号</th><th>总 Token</th><th>输入</th><th>输出</th><th>调用次数</th><th>未知用量</th><th>操作</th></tr></thead><tbody>{employees.map(m=><tr key={m.id}><td><strong>{m.name}</strong><small>{m.username}{m.active?'':' · 已停用'}</small></td><td>{number(m.total_tokens)}</td><td>{number(m.input_tokens)}</td><td>{number(m.output_tokens)}</td><td>{number(m.calls)}</td><td>{m.unknown_calls} 次</td><td><button aria-label={`查看 ${m.name} 的用量`} onClick={()=>{selectEmployee(m.id);document.querySelector('.kh-usage-filters')?.scrollIntoView({block:'start'})}}>查看用量</button></td></tr>)}</tbody></table></div>:<Empty title="没有匹配的成员"/>}
      </section>}
      <section className="kh-usage-models"><h2>模型用量</h2>{!d.models.length?<Empty title="此期间没有模型调用记录"/>:<div className="kh-table-wrap"><table className="kh-table"><thead><tr><th>模型</th><th>输入</th><th>输出</th><th>总 Token</th><th>调用次数</th><th>未知用量</th></tr></thead><tbody>{d.models.map((m,i)=><tr key={m.model||i}><td>{m.model||'未知模型'}</td><td>{number(m.input_tokens)}</td><td>{number(m.output_tokens)}</td><td>{number(m.total_tokens)}</td><td>{m.calls}</td><td>{m.unknown_calls} 次</td></tr>)}</tbody></table></div>}</section>
      <p className="kh-usage-note">用量以供应商回执为准；取消或失败的调用仍可能消耗 Token。</p>
    </>}
  </section>
}
