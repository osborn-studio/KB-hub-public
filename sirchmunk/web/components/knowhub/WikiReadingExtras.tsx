'use client';
import {useMemo,useState} from 'react';
import {BookOpen,FileText} from 'lucide-react';
import {Citation,locationText,Source} from '@/lib/knowhub';
import SourcePreview from './SourcePreview';

export function WikiTableOfContents({units}:{units:{text:string}[]}){
 const headings=useMemo(()=>units.flatMap(unit=>[...unit.text.matchAll(/^#{1,3}\s+(.+)$/gm)].map(match=>match[1].trim())).slice(0,28),[units]);
 if(headings.length<2)return null;
 return <nav className="kh-wiki-toc" aria-label="文章目录"><h3>文章目录</h3>{headings.map((heading,index)=><button key={`${heading}-${index}`} onClick={()=>{const target=[...document.querySelectorAll<HTMLElement>('.kh-reading .kh-markdown h1,.kh-reading .kh-markdown h2,.kh-reading .kh-markdown h3')].find(item=>item.textContent?.trim()===heading);target?.scrollIntoView({behavior:'smooth',block:'start'});}}>{heading}</button>)}</nav>;
}
export function WikiEvidenceRail({sources,citations,onSource}:{sources:Source[];citations:Citation[];onSource:(citation:Citation)=>void}){
 const [preview,setPreview]=useState<Source|null>(null);
 return <aside className="kh-wiki-evidence"><h3>来源与证据</h3><p className="kh-muted">以下为当前有权阅读的来源原件。</p>{!sources.length?<p className="kh-muted">当前页面暂无可读来源。</p>:sources.map(source=>{const items=citations.filter(item=>item.source_id===source.id);return <article key={source.id} className="kh-evidence-card"><div className="kh-evidence-file"><FileText size={18}/><strong>{source.name}</strong></div><small>{source.current_version?'当前文件版本':'正在处理'} · {items.length} 条引用</small>{items.slice(0,2).map((item,index)=><button className="kh-evidence-excerpt" key={index} onClick={()=>onSource(item)}><BookOpen size={13}/><span>{locationText(item.locator||item.location)}{item.excerpt?` · ${item.excerpt.slice(0,88)}`:''}</span></button>)}<div className="kh-actions"><button onClick={()=>setPreview(source)}>预览原件</button><button onClick={()=>onSource({source_id:source.id,version_id:source.current_version,name:source.name})}>核对证据</button></div></article>;})}{preview&&<SourcePreview source={preview} onClose={()=>setPreview(null)}/>}</aside>;
}
