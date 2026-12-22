'use client';
import {useState} from 'react';
import {Source,locationText,useResource} from '@/lib/knowhub';
import {Empty,ErrorBox,Loading,Modal} from './UI';
import WordPreview from './WordPreview';
import LanguageContent from './LanguageContent';

type Preview={name:string;version_id:string;status:string;warnings:string[];blocks:{id:string;text:string;locator:Record<string,unknown>}[]};
export default function SourcePreview({source,onClose}:{source:Source;onClose:()=>void}){
 const [parsed,setParsed]=useState(false);
 const [version]=useState(source.current_version||source.candidate_version);
 const isPdf=source.mime==='application/pdf'||source.name.toLowerCase().endsWith('.pdf');
 const isWord=source.name.toLowerCase().endsWith('.docx')||source.mime==='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
 const preview=useResource<Preview>(`/sources/${source.id}/preview${version?`?version=${encodeURIComponent(version)}`:''}`);
 const url=`/api/kh/sources/${encodeURIComponent(source.id)}/original?inline=1${version?`&version=${encodeURIComponent(version)}`:''}`;
 return <Modal title={`预览 · ${source.name}`} onClose={onClose}><div className="kh-source-preview"><div className="kh-toolbar"><span className="kh-muted">{isPdf?'PDF 原件预览':isWord?'Word 原件预览 · 保留分页、表格与图片':'文件解析内容预览'} · 当前可读版本</span><button className="push" onClick={()=>setParsed(v=>!v)}>{parsed ? '查看原件' : '阅读解析正文'}</button><a className="kh-button" href={`/api/kh/sources/${encodeURIComponent(source.id)}/original${version?`?version=${encodeURIComponent(version)}`:''}`} download>下载原件</a></div>{parsed ? (preview.error ? <ErrorBox error={preview.error} retry={preview.reload}/> : preview.loading ? <Loading/> : preview.data?.blocks.length ? <section><h3>解析正文</h3><p className="kh-muted">翻译和朗读作用于此版本的解析文本，原件保持不变。</p><LanguageContent contentRef={{kind:"source",id:source.id,scope:"body",context:version?{version_id:version}:{}}} text={preview.data.blocks.map(b=>b.text).join("\n\n")} label="解析正文"/></section> : <Empty title="正文尚未解析完成"/>) : isPdf?<iframe title={`${source.name} PDF 预览`} src={url}/>:isWord?<WordPreview url={url} name={source.name}/>:preview.error?<ErrorBox error={preview.error} retry={preview.reload}/>:preview.loading?<Loading/>:preview.data?.blocks.length?<div className="kh-preview-blocks">{preview.data.blocks.map(block=><section key={block.id}><small>{locationText(block.locator)}</small><p>{block.text}</p></section>)}</div>:<Empty title="文件尚未完成解析"><p>完成处理后可在这里查看正文。</p></Empty>}</div></Modal>;
}
