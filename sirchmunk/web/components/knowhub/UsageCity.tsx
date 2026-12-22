'use client'
import {useEffect, useMemo, useRef, useState} from 'react'
import {Box, CalendarDays, ChevronLeft, ChevronRight, Grid2X2, Move, RotateCcw, Rotate3D, ZoomIn, ZoomOut, Zap} from 'lucide-react'
import './usage-city.css'

export type UsageDay = {day:string;model?:string;calls:number;input_tokens:number|null;output_tokens:number|null;total_tokens:number|null;unknown_calls:number}
const dayKey=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
const shift=(d:Date,n:number)=>{const next=new Date(d);next.setDate(next.getDate()+n);return next}
const fmt=(n:number)=>new Intl.NumberFormat('zh-CN').format(n)
const colors=['#edf5fa','#c8eaff','#85d0f5','#42b1e8','#128ac9','#08649c']
const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n))
export default function UsageCity({daily,models,start,end}:{daily:UsageDay[];models:UsageDay[];start?:string|null;end?:string|null}) {
 const [weeks,setWeeks]=useState(12),[view,setView]=useState<'3d'|'2d'>('3d'),[selected,setSelected]=useState('')
 const [camera,setCamera]=useState({angle:.65,pitch:.48,zoom:1,x:0,y:0}),[mode,setMode]=useState<'rotate'|'pan'>('rotate'),[dragging,setDragging]=useState(false)
 const {angle,pitch,zoom}=camera
 const drag=useRef<{id:number;x:number;y:number;camera:typeof camera;pan:boolean;units:number}|null>(null),moved=useRef(false)
 const frame=useRef(0),pending=useRef(camera)
 useEffect(()=>()=>cancelAnimationFrame(frame.current),[])
 const update=(next:typeof camera)=>{pending.current=next;if(!frame.current)frame.current=requestAnimationFrame(()=>{frame.current=0;setCamera(pending.current)})}
 const reset=()=>{cancelAnimationFrame(frame.current);frame.current=0;setCamera({angle:.65,pitch:.48,zoom:1,x:0,y:0})}
 const changeZoom=(delta:number)=>setCamera(c=>({...c,zoom:clamp(c.zoom+delta,.6,2.5)}))
 const days=useMemo(()=>{const until=end?new Date(new Date(end).getTime()-1):new Date();const first=shift(until,-weeks*7+1);const from=start?new Date(start):null;const byDay=new Map(daily.map(d=>[d.day,d]));return Array.from({length:weeks*7},(_,i)=>dayKey(shift(first,i))).filter(day=>!from||day>=dayKey(from)).map(day=>byDay.get(day)||{day,calls:0,total_tokens:0,input_tokens:0,output_tokens:0,unknown_calls:0})},[daily,weeks,start,end])
 const active=days.find(d=>d.day===selected)||days[days.length-1]
 const max=Math.max(1,...days.map(d=>d.total_tokens||0)),unknown=days.reduce((sum,d)=>sum+d.unknown_calls,0)
 const columns=Math.max(1,Math.ceil(days.length/7))
 const shade=(d:UsageDay)=>d.total_tokens?Math.max(1,Math.ceil(d.total_tokens/max*5)):0
 const project=(x:number,y:number,z:number)=>[x*Math.cos(angle)-y*Math.sin(angle),(x*Math.sin(angle)+y*Math.cos(angle))*pitch-z]
 const points=(vertices:number[][])=>vertices.map(p=>project(p[0],p[1],p[2]).join(',')).join(' ')
 const cells=days.map((day,i)=>{const x=Math.floor(i/7)*34,y=(i%7)*34,h=day.total_tokens?8+64*day.total_tokens/max:2;return {day,x,y,h,depth:x*Math.sin(angle)+y*Math.cos(angle)}}).sort((a,b)=>a.depth-b.depth)
 // A stable viewport avoids resizing the scene under the pointer during rotation.
 const extent=Math.hypot(columns*34,7*34)+100
 const center=project(columns*34/2,7*34/2,0)
 const sceneHeight=(extent-100)*.48+100
 const vb=`${-extent/2} ${-sceneHeight/2-30} ${extent} ${sceneHeight}`
 const choose=(day:string)=>{if(!moved.current)setSelected(day)}
 return <section className="uc-city" aria-label="每日 Token 用量">
  <header className="uc-heading"><div><span className="uc-symbol"><Zap size={21}/></span><div><h2>Token 用量城市</h2><p>拖动旋转或平移，点击柱体查看当天用量。</p></div></div><div className="uc-controls"><select aria-label="用量展示周期" value={weeks} onChange={e=>setWeeks(Number(e.target.value))}>{[4,12,24].map(n=><option key={n} value={n}>{n} 周</option>)}</select><div className="uc-toggle">{(['3d','2d'] as const).map(v=><button key={v} aria-pressed={view===v} onClick={()=>setView(v)}>{v==='3d'?<Box size={17}/>:<Grid2X2 size={17}/>} {v.toUpperCase()}</button>)}</div></div></header>
  {view==='3d'&&<div className="uc-camera-tools" aria-label="图表交互工具"><div className="uc-toggle"><button aria-pressed={mode==='rotate'} onClick={()=>setMode('rotate')}><Rotate3D size={16}/>旋转</button><button aria-pressed={mode==='pan'} onClick={()=>setMode('pan')}><Move size={16}/>平移</button></div><div className="uc-controls"><button aria-label="缩小图表" disabled={zoom<=.6} onClick={()=>changeZoom(-.2)}><ZoomOut size={16}/></button><output aria-label="图表缩放比例">{Math.round(zoom*100)}%</output><button aria-label="放大图表" disabled={zoom>=2.5} onClick={()=>changeZoom(.2)}><ZoomIn size={16}/></button><button onClick={reset}><RotateCcw size={16}/>复位视角</button></div></div>}
  <div className="uc-caption"><span><CalendarDays size={16}/>{days[0]?.day||'—'} — {days.at(-1)?.day||'—'}</span><span>{view==='3d'?'方向键调整 · + / − 缩放 · Home 复位':'点击方格查看当天'}</span></div>
  {!days.length?<p className="uc-empty">所选时间范围没有可展示的日期。</p>:view==='3d'?<svg className="uc-scene" viewBox={vb} tabIndex={0} aria-label="每日 Token 三维柱状图，可拖拽旋转和平移" data-angle={angle.toFixed(3)} data-pitch={pitch.toFixed(3)} data-pan={`${camera.x.toFixed(1)},${camera.y.toFixed(1)}`} data-dragging={dragging||undefined}
   onPointerDown={e=>{if(e.button!==0||drag.current)return;drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,camera,pan:mode==='pan'||e.shiftKey,units:Math.max(extent/e.currentTarget.clientWidth,sceneHeight/e.currentTarget.clientHeight)};moved.current=false;e.currentTarget.focus()}}
   onPointerMove={e=>{const d=drag.current;if(!d||e.pointerId!==d.id)return;const dx=e.clientX-d.x,dy=e.clientY-d.y;if(!moved.current&&Math.hypot(dx,dy)<5)return;e.currentTarget.setPointerCapture(e.pointerId);moved.current=true;setDragging(true);update(d.pan?{...d.camera,x:d.camera.x+dx*d.units,y:d.camera.y+dy*d.units}:{...d.camera,angle:d.camera.angle+dx*.009,pitch:clamp(d.camera.pitch+dy*.002,.2,.85)})}}
   onPointerUp={e=>{if(drag.current?.id===e.pointerId){drag.current=null;setDragging(false)}}}
   onPointerCancel={()=>{drag.current=null;setDragging(false)}} onLostPointerCapture={()=>{drag.current=null;setDragging(false)}} onPointerLeave={()=>{if(!moved.current)drag.current=null}}
   onKeyDown={e=>{if(e.target!==e.currentTarget)return;const step=24;switch(e.key){case 'ArrowLeft':setCamera(c=>mode==='pan'?{...c,x:c.x-step}:{...c,angle:c.angle-.15});break;case 'ArrowRight':setCamera(c=>mode==='pan'?{...c,x:c.x+step}:{...c,angle:c.angle+.15});break;case 'ArrowUp':setCamera(c=>mode==='pan'?{...c,y:c.y-step}:{...c,pitch:clamp(c.pitch+.05,.2,.85)});break;case 'ArrowDown':setCamera(c=>mode==='pan'?{...c,y:c.y+step}:{...c,pitch:clamp(c.pitch-.05,.2,.85)});break;case '+':case '=':changeZoom(.2);break;case '-':changeZoom(-.2);break;case 'Home':reset();break;default:return}e.preventDefault()}}>
   <g transform={`translate(${camera.x} ${camera.y}) scale(${zoom}) translate(${-center[0]} ${-center[1]})`}>
   {cells.map(({day,x,y,h})=><g key={day.day} role="button" tabIndex={0} aria-label={`${day.day}，${day.total_tokens===null?'用量未知':fmt(day.total_tokens)+' Token'}，${day.calls} 次调用`} onClick={()=>choose(day.day)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(day.day)}}} className="uc-building" data-selected={active?.day===day.day||undefined}>
    <title>{day.day} · {day.total_tokens===null?'未知':fmt(day.total_tokens)+' Token'} · {day.calls} 次调用</title>
    <polygon points={points([[x,y,0],[x+32,y,0],[x+32,y+32,0],[x,y+32,0]])} fill="#f2f8fc"/>
    <polygon points={points([[x,y+(Math.cos(angle)>=0?29:0),0],[x+29,y+(Math.cos(angle)>=0?29:0),0],[x+29,y+(Math.cos(angle)>=0?29:0),h],[x,y+(Math.cos(angle)>=0?29:0),h]])} fill={colors[shade(day)]}/>
    <polygon points={points([[x+(Math.sin(angle)>=0?29:0),y,0],[x+(Math.sin(angle)>=0?29:0),y+29,0],[x+(Math.sin(angle)>=0?29:0),y+29,h],[x+(Math.sin(angle)>=0?29:0),y,h]])} fill={colors[shade(day)]} style={{filter:'brightness(.82)'}}/>
    <polygon className="uc-roof" points={points([[x,y,h],[x+29,y,h],[x+29,y+29,h],[x,y+29,h]])} fill={colors[shade(day)]} stroke={active?.day===day.day?'#054c78':day.unknown_calls?'#526c80':'transparent'} strokeWidth={active?.day===day.day?1.8:.6} strokeDasharray={day.total_tokens===null?'2 2':undefined}/>
   </g>)}
   </g>
  </svg>:<div className="uc-heatmap-scroll"><div className="uc-heatmap" style={{gridTemplateColumns:`repeat(${columns},minmax(16px,1fr))`}}>{days.map(d=><button key={d.day} aria-label={`${d.day}，${d.total_tokens===null?'未知':fmt(d.total_tokens)+' Token'}`} aria-pressed={active?.day===d.day} style={{background:colors[shade(d)]}} onClick={()=>setSelected(d.day)} title={`${d.day} · ${d.total_tokens??'未知'} Token`}/>)}</div></div>}
  <div className="uc-caption"><span>{unknown?`${unknown} 次调用用量未知，未作为零用量计入。`:'柱高按供应商返回的实际 Token 计算。'}</span><span className="uc-legend">0 {colors.map(c=><i key={c} style={{background:c}}/>)} {fmt(max)}+</span></div>
  {active&&<><footer className="uc-day"><div><strong>{active.day}</strong><p>{active.total_tokens===null?'用量未知':`${fmt(active.total_tokens)} Token`} · {active.calls} 次调用{active.unknown_calls?` · ${active.unknown_calls} 次未知`:''}</p></div><div className="uc-controls"><input aria-label="查看用量日期" type="date" min={days[0]?.day} max={days.at(-1)?.day} value={active.day} onChange={e=>setSelected(e.target.value)}/><button aria-label="前一天" disabled={active===days[0]} onClick={()=>setSelected(days[days.indexOf(active)-1].day)}><ChevronLeft size={18}/></button><button aria-label="后一天" disabled={active===days.at(-1)} onClick={()=>setSelected(days[days.indexOf(active)+1].day)}><ChevronRight size={18}/></button></div></footer><details className="uc-details"><summary>当天调用明细</summary>{models.filter(m=>m.day===active.day).length?<div className="kh-table-wrap"><table className="kh-table"><thead><tr><th>模型</th><th>调用</th><th>输入</th><th>输出</th><th>总量</th><th>未知调用</th></tr></thead><tbody>{models.filter(m=>m.day===active.day).map((m,i)=><tr key={m.model||i}><td>{m.model||'未知模型'}</td><td>{m.calls}</td><td>{m.input_tokens===null?'未知':fmt(m.input_tokens)}</td><td>{m.output_tokens===null?'未知':fmt(m.output_tokens)}</td><td>{m.total_tokens===null?'未知':fmt(m.total_tokens)}</td><td>{m.unknown_calls}</td></tr>)}</tbody></table></div>:<p>当天没有模型调用。</p>}</details></>}
 </section>
}
