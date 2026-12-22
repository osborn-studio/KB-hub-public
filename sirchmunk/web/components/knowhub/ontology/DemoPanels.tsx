'use client';
import {useEffect,useRef,useState} from 'react';
import {api,errorText} from '@/lib/knowhub';
import {ErrorBox,Modal} from '../UI';

const fields=[['revenue','营业收入'],['cost','营业成本'],['staff','人工费'],['rent','租金及管理费'],['depreciation','折旧费'],['promotion','销售推广费'],['utilities','水电燃气费'],['consumables','消耗品费'],['other','其他费用'],['nonop_income','营业外收入'],['nonop_expense','营业外费用'],['special','特别损失']];

export async function writeOntology<T>(path:string,body:unknown,key:string):Promise<T>{
 const response=await fetch('/api/kh/ontology'+path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)});
 const result=await response.json();if(!response.ok)throw new Error(result.error?.message||'操作未完成，请刷新后重试');return result.data as T;
}

export function FinanceEntry({model,stores,onClose,onSaved}:{model:{id:string;revision:number};stores:[string,string][];onClose:()=>void;onSaved:(record:string)=>void}){
 const [store,setStore]=useState(stores[0]?.[0]||'');const [name,setName]=useState('');const [period,setPeriod]=useState('2026-04');
 const [values,setValues]=useState<Record<string,string>>(Object.fromEntries(fields.map(([k])=>[k,['nonop_income','nonop_expense','special'].includes(k)?'0':''])));
 const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 const attempt=useRef({body:'',key:''});
 return <Modal title="手工录入损益" onClose={onClose}><form className="ont-form ont-entry" onSubmit={async e=>{
  e.preventDefault();setBusy(true);setError('');
  const body={operation:'finance_record',revision:model.revision,store_id:store,new_store_label:name,period,label:(store?stores.find(s=>s[0]===store)?.[1]:name)+' '+period+'损益',amounts:values};
  const serialized=JSON.stringify(body);if(attempt.current.body!==serialized)attempt.current={body:serialized,key:crypto.randomUUID()};
  try{const result=await writeOntology<{entity_id:string}>('/models/'+model.id+'/edit',body,attempt.current.key);onSaved(result.entity_id);}catch(e){setError(errorText(e));}finally{setBusy(false);}
 }}>
  <p className="ont-sim-note">所有录入都用于餐饮行业演示，请填写虚构门店和金额。单位：人民币元。</p>
  <div className="ont-entry-grid"><label>门店<select aria-label="录入损益的门店" value={store} onChange={e=>setStore(e.target.value)}>{stores.map(([id,label])=><option key={id} value={id}>{label}</option>)}<option value="">新增门店</option></select></label><label>经营月份<input required type="month" value={period} min="0001-01" max="9999-12" onChange={e=>setPeriod(e.target.value)}/></label></div>
  {!store&&<label>门店名称<input autoFocus required maxLength={100} value={name} onChange={e=>setName(e.target.value)} placeholder="例如：餐饮示例门店D"/></label>}
  <div className="ont-entry-actions"><strong>损益输入</strong><button type="button" onClick={()=>setValues(Object.fromEntries(fields.map(([k],i)=>[k,String([420000,168000,100000,50000,12000,8000,9000,3000,4000,0,1000,0][i])])))}>填入一组金额</button></div>
  <div className="ont-entry-grid">{fields.map(([key,label])=><label key={key}>{label}<input required type="number" step="0.01" min="-1000000000000" max="1000000000000" value={values[key]} onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}/></label>)}</div>
  <p>保存时自动计算营业利润、经常损益、所得税测算和净利润。所得税测算按正数经常损益的15%计算，仅为演示假设。</p>
  {error&&<ErrorBox error={error}/>}<div className="kh-form-actions"><button type="button" disabled={busy} onClick={onClose}>取消</button><button className="primary" disabled={busy}>{busy?'正在计算并保存…':'计算并保存损益'}</button></div>
 </form></Modal>;
}

type Schema={classes:{id:string;label:string;parents?:string[];origin?:string}[];properties:{id:string;label:string;kind:string;domain?:string[];range?:string[]}[]};
export function SchemaGraph({schema,select,selected}:{schema:Schema;select:(id:string)=>void;selected?:string}){
 const nodes=schema.classes;
 const relations=schema.properties.filter(p=>p.kind==='object_property').flatMap(p=>(p.domain||[]).flatMap(d=>(p.range||[]).map(r=>({from:d,to:r,label:p.label,inheritance:false,key:p.id+d+r}))));
 const inheritance=nodes.flatMap(n=>(n.parents||[]).map(parent=>({from:n.id,to:parent,label:'是一种',inheritance:true,key:n.id+parent})));
 const edges=[...relations,...inheritance].filter(e=>e.from!==e.to&&nodes.some(n=>n.id===e.from)&&nodes.some(n=>n.id===e.to));
 const depths=new Map(nodes.map(n=>[n.id,0]));let cyclic=false;
 for(let i=0;i<nodes.length;i++){let changed=false;for(const e of (inheritance.length?edges.filter(edge=>edge.inheritance):edges)){const [a,b]=e.inheritance?[e.to,e.from]:[e.from,e.to];const next=depths.get(a)!+1;if(next>depths.get(b)!){depths.set(b,next);changed=true;}}if(!changed)break;if(i===nodes.length-1)cyclic=true;}
 if(cyclic)nodes.forEach((n,i)=>depths.set(n.id,Math.floor(i/3)));
 const groups=new Map<number,typeof nodes>();nodes.forEach(n=>{const depth=depths.get(n.id)!;groups.set(depth,[...(groups.get(depth)||[]),n]);});
 const width=Math.max(780,...[...groups.values()].map(g=>g.length*190+40));
 const positions=new Map<string,{x:number;y:number}>();[...groups.entries()].sort(([a],[b])=>a-b).forEach(([depth,group])=>{
  if(inheritance.length||!relations.length)group.sort((a,b)=>{const parentX=(n:typeof a)=>positions.get(n.parents?.[0]||'')?.x||0;return parentX(a)-parentX(b);});
  group.forEach((n,i)=>positions.set(n.id,{x:width/(group.length+1)*(i+1),y:65+depth*130}));
 });
 const height=Math.max(390,(Math.max(0,...depths.values())+1)*130+25);
 return <svg className="ont-schema-graph" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="当前本体的概念、继承与对象关系总览"><defs><marker id="ont-schema-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="#688c9d"/></marker></defs>
  {edges.map((e,i)=>{const a=positions.get(e.from)!,b=positions.get(e.to)!;const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);const ux=dx/len,uy=dy/len,boundary=Math.min(79/Math.abs(ux),31/Math.abs(uy));const parallel=edges.filter(x=>x.from===e.from&&x.to===e.to);const offset=parallel.length>1?(parallel.findIndex(x=>x.key===e.key)-(parallel.length-1)/2)*28:0;return <g key={e.key}><path d={`M${a.x+ux*boundary},${a.y+uy*boundary} Q${(a.x+b.x)/2-dy/len*offset},${(a.y+b.y)/2+dx/len*offset} ${b.x-ux*(boundary+3)},${b.y-uy*(boundary+3)}`} fill="none" stroke="#91adba" strokeWidth="1.4" strokeDasharray={e.inheritance?'6 4':undefined} markerEnd="url(#ont-schema-arrow)"/><text x={(a.x+b.x)/2-dy/len*offset} y={(a.y+b.y)/2+dx/len*offset-9} textAnchor="middle" className="ont-edge-label">{e.label}</text></g>;})}
  {nodes.map(n=>{const p=positions.get(n.id)!;return <g key={n.id} className={"ont-graph-node"+(selected===n.id?" is-selected":"")} role="button" aria-pressed={selected===n.id} tabIndex={0} aria-label={'查看概念'+n.label} onClick={()=>select(n.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(n.id);}}}><rect x={p.x-79} y={p.y-31} width="158" height="62" rx="7"/><text x={p.x} y={p.y-2} textAnchor="middle">{n.label.length>11?n.label.slice(0,10)+'…':n.label}</text><text x={p.x} y={p.y+17} textAnchor="middle" className="ont-origin-label">{n.origin||'本地定义'}</text><title>{n.label}</title></g>;})}
 </svg>;
}

type ReferenceItem={iri:string;label:string;explanation:string;definition:string;source:string;sourceFile:string;upstreamLabel:string;standard?:string};
type Reference={commit:string;mode:string;foundationMode?:string;items:ReferenceItem[];foundationItems?:ReferenceItem[]};
export function ReferencePanel({foundation=false,harris=false,iris}:{foundation?:boolean;harris?:boolean;iris?:string[]}){
 const [data,setData]=useState<Reference|null>(null);const [error,setError]=useState('');
 useEffect(()=>{let active=true;void api<Reference>('/ontology/reference').then(r=>{if(active)setData(r);}).catch(e=>{if(active)setError(errorText(e));});return()=>{active=false;};},[]);
 const items=(foundation?data?.foundationItems:data?.items)?.filter(item=>!iris||iris.includes(item.iri));
 return <section className="ont-reference"><h2>{foundation?'所选标准概念与定义':'金融本体标准参考'}</h2><p>{harris?'本模型复用存款账户与法人实体两个标准概念的标识和定义。零售存款账户与客户法人为本地重建的演示子类。':foundation?'选取 FIBO 与 OMG Commons 的少量基础概念，保留标准标识与原文定义；零售存款账户、演示属性与实例在本地定义。':'选自FIBO官方源码，中文说明解释在餐饮场景中的用途。'}</p>{error&&<ErrorBox error={error}/>}<div className="ont-reference-list">{items?.map(item=><article key={item.iri}><span className="ont-eyebrow">{item.standard||'FIBO'}</span><h3>{item.label}</h3><p>{item.explanation}</p><details><summary>查看原始定义与来源</summary><p lang="en">{item.definition}</p><p><a href={item.source} target="_blank" rel="noreferrer">查看标准来源</a></p><code>{item.iri}</code></details></article>)}</div><p>{harris?'当前学习范围包括标准概念、本地演示子类，以及本地关系、属性和模拟实例。':foundation?data?.foundationMode:'FIBO提供所选标准概念，门店损益属于本地领域扩展。'} 标准概念摘录保留原始定义供学习；完整标准的其他公理与依赖未在当前演示中加载。</p><p>本页面统计以当前模型为准。完整 FIBO 的规模取决于版本和导入范围，不用固定的全量数字替代当前模型统计。</p></section>;
}
