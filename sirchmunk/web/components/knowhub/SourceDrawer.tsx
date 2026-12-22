'use client';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {Citation,locationText,useResource,WebMetadata} from '@/lib/knowhub';
import {Empty,ErrorBox,Loading,Modal} from './UI';
import LanguageContent from './LanguageContent';
type Block={id?:string;text?:string;locator?:Citation['location'];location?:Citation['location']};
type Preview={status?:string;name?:string;mime?:string;version?:number;blocks?:Block[];warnings?:string[];web?:WebMetadata|null};
function locationKey(value:Citation['location']){return typeof value==='object'&&value?JSON.stringify(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))):String(value||'');}
export function citationLocation(value:Citation['location']){
 if(value&&typeof value==='object'&&typeof value.line==='number'&&value.line>0){
  const last=typeof value.end_line==='number'&&value.end_line>value.line?`–${value.end_line}`:'';
  return `第 ${value.line}${last} 行`;
 }
 if(value && typeof value==='object' && Number(value.page)>0) return '第 '+Number(value.page)+' 页';
 return locationText(value);
}
function CitedPdfPage({src,title}:{src:string;title:string}){
 const [state,setState]=useState<'loading'|'ready'|'failed'>('loading');
 if(state==='failed')return <ErrorBox error="此页暂时无法预览，请打开 PDF 原件或核对下方正文。" retry={()=>setState('loading')}/>;
 return <>
  {state==='loading'&&<Loading text="正在读取原件…"/>}
  <a href={src} target="_blank" rel="noopener noreferrer" aria-label={'放大查看'+title} title="放大查看此页">
   <img src={src} className="kh-citation-pdf" alt={title} style={{height:'auto',display:state==='ready'?'block':'none',cursor:'zoom-in'}}
    onLoad={()=>setState('ready')} onError={()=>setState('failed')}/>
  </a>
 </>;
}
export function SourceContent({citation,compact=false}:{citation:Citation;compact?:boolean}){
 const version=citation.version_id||citation.version||citation.source_version;
 const resource=useResource<Preview>(`/sources/${encodeURIComponent(citation.source_id)}/preview${version?`?version=${encodeURIComponent(version)}`:''}`,5000);
 const marker=useRef<HTMLElement|null>(null);const scrolled=useRef('');
 const locator=citation.locator||citation.location;
 const pageNumber=typeof locator==='object'&&locator&&Number(locator.page)>0?Number(locator.page):1;
 const isPdf=resource.data?.mime==='application/pdf'||resource.data?.name?.toLowerCase().endsWith('.pdf');
 const original=`/api/kh/sources/${encodeURIComponent(citation.source_id)}/original?inline=1${version?`&version=${encodeURIComponent(version)}`:''}#page=${pageNumber}`;
 const pageUrl='/api/kh/sources/'+encodeURIComponent(citation.source_id)+'/preview/pages/'+pageNumber+(version?'?version='+encodeURIComponent(version):'');
 const blocks=resource.data?.blocks||[];
 const index=blocks.findIndex(b=>citation.block_id?b.id===citation.block_id:!!locator&&locationKey(b.locator||b.location)===locationKey(locator));
 const hasLocation=!!(citation.block_id||locator);
 const previewIndex=index>=0?index:hasLocation?-1:0;
 const name=citation.name||citation.source_name||resource.data?.name||'原文证据';
 const versionLabel=resource.data?.version!=null?`第 ${resource.data.version} 版`:version?'引用版本':'当前版本';
 const target=`${citation.source_id}:${version}:${index}`;
 useEffect(()=>{if(!compact&&index>=0&&scrolled.current!==target&&marker.current){marker.current.scrollIntoView({block:'center',behavior:'auto'});scrolled.current=target;}},[index,target,compact]);
 return resource.error?<ErrorBox error={resource.error} retry={resource.reload}/>:resource.loading&&!resource.data?<Loading/>:<>
  <h3>{name}</h3>
  <p className="kh-muted">{versionLabel}{locator?` · ${citationLocation(locator)}`:''}</p>
  {resource.data?.web && <div className="kh-web-origin"><a href={resource.data.web.url} target="_blank" rel="noopener noreferrer">打开原始网页</a><p className="kh-muted">抓取时间：{resource.data.web.fetched_at ? new Date(resource.data.web.fetched_at).toLocaleString() : '未记录'} · 以下为当时保存的正文快照</p>{resource.data.web.published_at && <p className="kh-muted">网页发布时间：{resource.data.web.published_at}</p>}</div>}
  {resource.data?.web && isPdf && <p className="kh-muted">网页排版 PDF 快照 · 引用段落见下方正文。{resource.data.web.pdf_render?.status==='partial'?'部分图片、字体或样式未能加载，快照可能与原网页有差异。':''}</p>}
  {citation.excerpt&&citation.excerpt.trim()!==blocks[index]?.text?.trim()&&<blockquote className="kh-evidence">{citation.excerpt}</blockquote>}
  {isPdf&&<div className="kh-actions">
   <a className="kh-button" href={original} target="_blank" rel="noopener noreferrer">打开 PDF 原件</a>
  </div>}
  {isPdf&&<CitedPdfPage key={pageUrl} src={pageUrl} title={`${name}第 ${pageNumber} 页`}/>}
  {hasLocation&&index<0&&resource.data?.status==='ready'&&<ErrorBox error="此引用的原文位置已无法匹配。请下载对应版本核对。"/>}
  {resource.data?.warnings?.map(w=><ErrorBox key={w} error={w}/>)}
  {blocks.length?blocks.map((b,i)=>compact&&i!==previewIndex?null:<section key={b.id||i} ref={i===index?marker:undefined} tabIndex={i===index?-1:undefined} className={`kh-version ${i===index?'kh-cited-block':''}`}><small>{i===index?'当前引用 · ':''}{citationLocation(b.locator||b.location)}</small><div className="kh-evidence">{b.id && i===previewIndex ? <LanguageContent contentRef={{kind:"source",id:citation.source_id,scope:"block",context:{...(version?{version_id:version}:{}),block_id:b.id}}} text={b.text || ""} label="当前引用片段"/> : b.text}</div></section>):resource.data?.status==='pending'?<Loading text="原文正在解析，完成后自动更新…"/>:<Empty title="暂无可显示的原文片段"/>}
  <div className="kh-actions"><a className="kh-button" href={`/api/kh/sources/${encodeURIComponent(citation.source_id)}/original${version?`?version=${encodeURIComponent(version)}`:''}`} download>下载原件</a><Link className="kh-button" href={`/library?source=${citation.source_id}`}>展开阅读</Link></div>
 </>;
}
export default function SourceDrawer({citation,onClose}:{citation:Citation;onClose:()=>void}){return <Modal title="原文与证据" drawer onClose={onClose}><SourceContent citation={citation}/></Modal>;}
