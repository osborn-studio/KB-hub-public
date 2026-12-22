'use client'
import {useEffect, useMemo, useRef, useState} from 'react'
import {forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, SimulationNodeDatum} from 'd3'
import {Maximize2, Minimize2, RotateCcw, Scan} from 'lucide-react'
import {Citation} from '@/lib/knowhub'
import {Empty} from './UI'

export type GraphNode = {id:string; title:string; type:string; page_id?:string; version_id?:string; statements?:{text:string; citations?:Citation[]}[]}
export type GraphData = {nodes:GraphNode[]; edges:{source:string; target:string; type:string}[]; evidence_count?:number}
type Point = {x:number; y:number}
type View = Point & {scale:number}
type SimNode = SimulationNodeDatum & {id:string}
type Props = {data:GraphData; onSelect:(node:GraphNode)=>void; kind?:'wiki'|'clusters'}
type Drag = {pointer:number; id?:string; start:Point; position:Point; view:View; moved:boolean}
const palette:Record<string,string> = {source:'#5797ff', topic:'#21c197', conflict:'#fb943f', cluster:'#9a60f3'}
const clamp = (value:number, min:number, max:number) => Math.max(min, Math.min(max, value))

// Simulate once, never while dragging. Multiple relationship types do not multiply a spring's pull.
function layout(data:GraphData, selected:string) {
  const degree = new Map<string,number>()
  for (const edge of data.edges) for (const id of [edge.source, edge.target]) degree.set(id, (degree.get(id)||0)+1)
  const ranked = [...data.nodes].sort((a,b)=>(degree.get(b.id)||0)-(degree.get(a.id)||0)||a.id.localeCompare(b.id))
  const visible = ranked.slice(0,100)
  const focus = data.nodes.find(n=>n.id===selected)
  if (focus && !visible.some(n=>n.id===focus.id)) visible[visible.length-1]=focus
  const ids = new Set(visible.map(n=>n.id))
  const edges = data.edges.filter(e=>e.source!==e.target && ids.has(e.source) && ids.has(e.target))
  const links = [...new Map(edges.map(e=>[[e.source,e.target].sort().join('\u0000'), {source:e.source,target:e.target}])).values()]
  const nodes:SimNode[] = visible.map(n=>({id:n.id}))
  const simulation = forceSimulation(nodes).stop()
    .force('charge',forceManyBody().strength(-900))
    .force('link',forceLink<SimNode, {source:string;target:string}>(links).id(n=>n.id).distance(190).strength(.09))
    .force('collision',forceCollide<SimNode>(88).iterations(3))
    .force('x',forceX(0).strength(.04))
    .force('y',forceY(0).strength(.05))
    .force('center',forceCenter(0,0))
  simulation.tick(220)
  return {ids:visible.map(n=>n.id), edges, degree, positions:new Map(nodes.map(n=>[n.id,{x:n.x||0,y:n.y||0}]))}
}

export default function Graph({data,onSelect,kind='wiki'}:Props) {
  // Scope changes reset the scene; unrelated parent renders (opening details) do not.
  const signature=JSON.stringify([kind,data.nodes.map(n=>n.id).sort(),data.edges.map(e=>[e.source,e.target,e.type]).sort()])
  if (!data.nodes.length) return <Empty title="当前范围暂无图谱节点"/>
  return <InteractiveGraph key={signature} signature={signature} data={data} onSelect={onSelect} kind={kind}/>
}

function InteractiveGraph({data,onSelect,kind,signature}:Props & {signature:string}) {
  const [chosen,setChosen]=useState(''), [search,setSearch]=useState(''), [labels,setLabels]=useState(true)
  const [manual,setManual]=useState<Map<string,Point>>(new Map())
  const [view,setView]=useState<View>({x:0,y:0,scale:1}), viewRef=useRef(view)
  const [size,setSize]=useState({width:900,height:560}), [dragging,setDragging]=useState(false)
  const [fullscreen,setFullscreen]=useState(false), [notice,setNotice]=useState('')
  const [focusRequest,setFocusRequest]=useState<string|null>(null)
  const root=useRef<HTMLDivElement>(null), svg=useRef<SVGSVGElement>(null), drag=useRef<Drag|null>(null)
  const overflowChosen=data.nodes.length>100?chosen:''
  // Stable topology is intentional: metadata refreshes must not undo manual placement.
  const scene=useMemo(()=>layout(data,overflowChosen),[signature,overflowChosen])
  const positions=new Map(scene.positions)
  for (const [id,p] of manual) if (positions.has(id)) positions.set(id,p)
  const positionsRef=useRef(positions); positionsRef.current=positions
  const nodes=new Map(data.nodes.map(n=>[n.id,n]))
  const neighbors=new Set(scene.edges.filter(e=>e.source===chosen||e.target===chosen).flatMap(e=>[e.source,e.target]))
  neighbors.add(chosen)
  const updateView=(next:View)=>{viewRef.current=next;setView(next)}
  const open=(id:string)=>{const node=nodes.get(id);if(node){setChosen(id);onSelect(node)}}
  const point=(clientX:number,clientY:number):Point=>{
    const matrix=svg.current?.getScreenCTM()
    if (!matrix) return {x:0,y:0}
    const p=new DOMPoint(clientX,clientY).matrixTransform(matrix.inverse())
    return {x:p.x,y:p.y}
  }
  const fit=(points=positionsRef.current)=>{
    const values=[...points.values()];if(!values.length)return
    const minX=Math.min(...values.map(p=>p.x))-95,maxX=Math.max(...values.map(p=>p.x))+95
    const minY=Math.min(...values.map(p=>p.y))-55,maxY=Math.max(...values.map(p=>p.y))+75
    const scale=clamp(Math.min((size.width-40)/(maxX-minX),(size.height-40)/(maxY-minY)),.15,1.5)
    updateView({scale,x:size.width/2-(minX+maxX)/2*scale,y:size.height/2-(minY+maxY)/2*scale})
  }
  const zoom=(factor:number,anchor={x:size.width/2,y:size.height/2})=>{
    const old=viewRef.current,scale=clamp(old.scale*factor,.15,3)
    updateView({scale,x:anchor.x-(anchor.x-old.x)*scale/old.scale,y:anchor.y-(anchor.y-old.y)*scale/old.scale})
  }
  useEffect(()=>{
    const element=svg.current;if(!element)return
    const observer=new ResizeObserver(([entry])=>{
      const {width,height}=entry.contentRect
      if(width>0&&height>0)setSize({width,height})
    })
    observer.observe(element);return()=>observer.disconnect()
  },[])
  useEffect(()=>{fit()},[size.width,size.height,scene])
  useEffect(()=>{
    if(!focusRequest)return
    const p=positionsRef.current.get(focusRequest);if(!p)return
    const scale=Math.max(1,viewRef.current.scale)
    updateView({scale,x:size.width/2-p.x*scale,y:size.height/2-p.y*scale})
    setFocusRequest(null)
  },[focusRequest,scene,size])
  useEffect(()=>{
    const element=svg.current;if(!element)return
    const wheel=(event:WheelEvent)=>{
      event.preventDefault()
      if(drag.current)return
      const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?size.height:1)
      zoom(Math.exp(clamp(-delta*.002,-.5,.5)),point(event.clientX,event.clientY))
    }
    element.addEventListener('wheel',wheel,{passive:false})
    return()=>element.removeEventListener('wheel',wheel)
  },[size])
  useEffect(()=>{
    const changed=()=>setFullscreen(!!document.fullscreenElement?.contains(root.current))
    document.addEventListener('fullscreenchange',changed)
    return()=>document.removeEventListener('fullscreenchange',changed)
  },[])
  const toggleFullscreen=async()=>{
    try {
      if(fullscreen)await document.exitFullscreen()
      else await (root.current?.closest('.kh-graph-layout')||root.current)?.requestFullscreen()
      setNotice('')
    } catch {setNotice('浏览器未能进入全屏，可继续拖动和缩放图谱。')}
  }
  const finish=(event:React.PointerEvent,cancelled=false)=>{
    const current=drag.current;if(!current||current.pointer!==event.pointerId)return
    drag.current=null;setDragging(false)
    if(svg.current?.hasPointerCapture(event.pointerId))svg.current.releasePointerCapture(event.pointerId)
    if(!cancelled&&!current.moved&&current.id)open(current.id)
  }
  const locate=(id:string)=>{open(id);setSearch('');setFocusRequest(id)}
  const matches=data.nodes.filter(n=>n.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()))

  return <div ref={root} className="kh-graph-explorer kh-interactive-graph">
    <div className="kh-toolbar kh-graph-toolbar">
      <input aria-label="查找节点" value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜索并定位节点"/>
      <div className="kh-graph-zoom-controls">
        <button aria-label="缩小图谱" onClick={()=>zoom(1/1.2)}>−</button>
        <output className="kh-graph-zoom" aria-label="缩放比例">{Math.round(view.scale*100)}%</output>
        <button aria-label="放大图谱" onClick={()=>zoom(1.2)}>＋</button>
      </div>
      <button onClick={()=>fit()}><Scan size={15}/>适应画布</button>
      <button onClick={()=>{setManual(new Map());fit(scene.positions)}} title="还原所有拖动位置，重新展开节点"><RotateCcw size={15}/>重新布局</button>
      <button aria-label={fullscreen?'退出全屏':'全屏查看图谱'} onClick={()=>void toggleFullscreen()}>{fullscreen?<Minimize2 size={16}/>:<Maximize2 size={16}/>}<span>{fullscreen?'退出全屏':'全屏'}</span></button>
    </div>
    {search&&<div className="kh-graph-search-results">{matches.slice(0,15).map(n=><button key={n.id} onClick={()=>locate(n.id)}>{n.title}</button>)}{!matches.length&&<p>未找到匹配节点</p>}</div>}
    <div className="kh-graph-options"><label className="kh-check"><input type="checkbox" checked={labels} onChange={e=>setLabels(e.target.checked)} aria-label="显示节点名称"/>显示名称</label><span>{data.nodes.length} 个节点 · {data.edges.length} 条关系</span><span className="kh-muted">{manual.size?`已调整 ${manual.size} 个节点`:'拖动节点可调整位置'}</span></div>
    <div className={`kh-graph ${dragging?'is-dragging':''}`}>
      <svg ref={svg} viewBox={`0 0 ${size.width} ${size.height}`} aria-label={kind==='wiki'?'Wiki 证据关系图':'知识簇关联图'} tabIndex={0}
        onPointerDown={event=>{
          if(event.button!==0||drag.current)return
          event.preventDefault()
          const id=(event.target as Element).closest<SVGGElement>('[data-node-id]')?.dataset.nodeId
          const start=point(event.clientX,event.clientY)
          drag.current={pointer:event.pointerId,id,start,position:id?positionsRef.current.get(id)!:start,view:{...viewRef.current},moved:false}
          svg.current!.setPointerCapture(event.pointerId)
        }}
        onPointerMove={event=>{
          const current=drag.current;if(!current||current.pointer!==event.pointerId)return
          const next=point(event.clientX,event.clientY),dx=next.x-current.start.x,dy=next.y-current.start.y
          if(!current.moved&&Math.hypot(dx,dy)<4)return
          current.moved=true;setDragging(true)
          if(current.id){
            const p={x:current.position.x+dx/current.view.scale,y:current.position.y+dy/current.view.scale}
            positionsRef.current.set(current.id,p)
            setManual(old=>new Map(old).set(current.id!,p))
          }else updateView({...current.view,x:current.view.x+dx,y:current.view.y+dy})
        }}
        onPointerUp={event=>finish(event)} onPointerCancel={event=>finish(event,true)} onLostPointerCapture={event=>finish(event,true)}
        onKeyDown={event=>{
          if(event.target!==svg.current)return
          if(event.key==='+'||event.key==='='){event.preventDefault();zoom(1.2)}
          if(event.key==='-'){event.preventDefault();zoom(1/1.2)}
          if(event.key==='0'){event.preventDefault();fit()}
        }}>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
          {scene.edges.map((e,i)=>{const a=positions.get(e.source)!,b=positions.get(e.target)!,active=e.source===chosen||e.target===chosen;return <line key={i} data-source={e.source} data-target={e.target} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={e.type==='conflict'?'#e99545':kind==='clusters'?'#b399e1':'#8bc9bb'} strokeWidth={active?2:1} vectorEffect="non-scaling-stroke" strokeDasharray={e.type==='conflict'?'5 5':undefined} opacity={chosen?(active?.85:.13):.45} pointerEvents="none"/>})}
          {scene.ids.map(id=>{
            const n=nodes.get(id)!,p=positions.get(id)!,active=id===chosen,r=active?28:Math.min(25,20+(scene.degree.get(id)||0)*.3),fill=palette[n.type]||palette.cluster
            const labelLength=Math.max(7,Math.floor(13*Math.min(1,view.scale)))
            return <g key={id} role="button" tabIndex={0} aria-label={n.title} aria-pressed={active} aria-description="拖动调整位置，单击或按回车查看详情，方向键微调位置" data-node-id={id} data-x={p.x} data-y={p.y} className="kh-graph-node"
              onKeyDown={event=>{
                if(event.key==='Enter'||event.key===' '){event.preventDefault();open(id)}
                const step=12/viewRef.current.scale,offset:Record<string,Point>={ArrowLeft:{x:-step,y:0},ArrowRight:{x:step,y:0},ArrowUp:{x:0,y:-step},ArrowDown:{x:0,y:step}}
                if(offset[event.key]){event.preventDefault();event.stopPropagation();const d=offset[event.key];setManual(old=>new Map(old).set(id,{x:p.x+d.x,y:p.y+d.y}))}
              }} style={{opacity:chosen&&!neighbors.has(id)?.45:1}}>
              <circle cx={p.x} cy={p.y} r={r+8} fill={fill} opacity={active?.18:.07}/>
              <circle className="kh-graph-node-dot" cx={p.x} cy={p.y} r={r} fill={fill} stroke="white" strokeWidth="3"/>
              <text x={p.x} y={p.y+5} textAnchor="middle" fill="white" fontSize="15">{n.type==='conflict'?'!':n.type==='cluster'?'◈':'▤'}</text>
              {labels&&<text className="kh-graph-node-label" x={p.x} y={p.y+r+22} textAnchor="middle" fill="#354057" style={{fontSize:Math.min(20,12/Math.min(1,view.scale))}} fontWeight={active?650:500} stroke="#f6f9fd" strokeWidth="5" paintOrder="stroke">{n.title.length>labelLength?n.title.slice(0,labelLength)+'…':n.title}</text>}
              <title>{n.title}</title>
            </g>
          })}
        </g>
      </svg>
      <div className="kh-graph-gesture-hint">拖动节点 · 空白处平移 · 滚轮缩放</div>
    </div>
    <div className="kh-graph-legend">{kind==='wiki'?<><span style={{color:palette.source}}>● 来源文件</span><span style={{color:palette.topic}}>● Wiki 主题</span><span style={{color:palette.conflict}}>● 来源冲突</span></>:<span style={{color:palette.cluster}}>● 知识簇 · 连线表示实际关联</span>}<span>位置调整仅用于当前视图，不改变知识关系</span></div>
    {notice&&<p role="status">{notice}</p>}
    {data.nodes.length>100&&<p className="kh-graph-explain kh-muted">展示关联度最高的 100 个节点，可搜索定位其余节点。</p>}
    <details><summary>全部节点（{data.nodes.length}）</summary><div className="kh-graph-node-list">{data.nodes.map(n=><button key={n.id} onClick={()=>locate(n.id)}>{n.title}</button>)}</div></details>
  </div>
}
