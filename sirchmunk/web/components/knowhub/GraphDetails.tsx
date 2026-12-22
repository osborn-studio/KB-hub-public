'use client';
import {Citation,Source,useResource} from '@/lib/knowhub';
import {ErrorBox,Loading,Markdown} from './UI';
import {GraphNode} from './Graph';
type Detail={content:string;sources:Source[];citations:Citation[]};
export default function GraphDetails({node,onSource}:{node:GraphNode;onSource:(citation:Citation)=>void}){
 const page=useResource<Detail>(node.page_id&&node.type!=='conflict'?`/wiki/${node.page_id}`:null);
 if(node.type==='conflict')return <><p className="kh-muted">以下来源在同一指标或口径上存在不同陈述，请结合各自原文核对。</p>{node.statements?.map((s,i)=><section className="kh-version" key={i}><Markdown>{s.text}</Markdown><div className="kh-citations">{s.citations?.map((c,n)=><button key={n} onClick={()=>onSource(c)}>核对原文 {n+1}</button>)}</div></section>)}</>;
 return page.error?<ErrorBox error={page.error} retry={page.reload}/>:page.loading?<Loading/>:page.data?<div className="kh-node-evidence"><Markdown>{page.data.content.slice(0,1500)||'Wiki 正文尚未生成，可先查看原件。'}</Markdown><h3 style={{marginTop:20}}>来源与证据</h3>{page.data.sources.map(source=><p key={source.id}>{source.name}</p>)}<div className="kh-citations">{page.data.citations.map((c,i)=><button key={i} onClick={()=>onSource(c)}>原文证据 {i+1}</button>)}</div></div>:null;
}
