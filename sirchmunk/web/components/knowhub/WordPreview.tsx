'use client';
import {useEffect,useRef,useState} from 'react';
import {ErrorBox,Loading} from './UI';

/** Render the authorized original, isolated from the application and external resources. */
export default function WordPreview({url,name}:{url:string;name:string}) {
 const frame=useRef<HTMLIFrameElement>(null);
 const [html,setHtml]=useState(''),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 useEffect(()=>{
  const controller=new AbortController(); let active=true;
  setHtml('');setError('');
  const timeout=setTimeout(()=>controller.abort(),45000);
  (async()=>{
   const response=await fetch(url,{credentials:'same-origin',signal:controller.signal});
   if(!response.ok) throw new Error(response.status===403?'没有此文件的预览权限':response.status===401?'登录已过期，请重新登录':`原件读取失败（${response.status}）`);
   const data=await response.blob();
   const [{renderAsync},{default:purify}]=await Promise.all([import('docx-preview'),import('dompurify')]);
   if(!active)return;
   const container=document.createElement('div');
   await renderAsync(data,container,container,{useBase64URL:true,renderAltChunks:false,breakPages:true,ignoreLastRenderedPageBreak:false,renderHeaders:true,renderFooters:true});
   // No remote images, scripts, forms, links or embedded HTML documents are executed.
   const clean=purify.sanitize(`<div>${container.innerHTML}</div>`,{ADD_TAGS:['style'],FORBID_TAGS:['script','iframe','object','embed','form','input','button','link','meta'],FORBID_ATTR:['srcdoc']});
   if(active)setHtml(`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; font-src data: blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>html,body{margin:0;background:#eef2f7}body{padding:12px}.docx-wrapper{padding:0!important;background:transparent!important}section.docx{background:white;box-shadow:0 2px 12px #1c2b4214!important}a{pointer-events:none;color:inherit}</style></head><body>${clean}</body></html>`);
  })().catch(e=>{if(active)setError(controller.signal.aborted?'原件读取超时，请重试':e instanceof Error?e.message:'Word 预览失败，请下载原件查看');}).finally(()=>clearTimeout(timeout));
  return()=>{active=false;clearTimeout(timeout);controller.abort();};
 },[url,attempt]);
 const fit=()=>{
  const el=frame.current,doc=el?.contentDocument;if(!el||!doc?.documentElement)return;
  const widths=Array.from(doc.querySelectorAll<HTMLElement>('section.docx')).map(p=>p.offsetWidth);
  doc.documentElement.style.zoom=String(Math.min(1,(el.clientWidth-26)/Math.max(1,...widths)));
 };
 useEffect(()=>{const el=frame.current;if(!el)return;const observer=new ResizeObserver(fit);observer.observe(el);return()=>observer.disconnect();},[html]);
 return error?<ErrorBox error={error} retry={()=>setAttempt(n=>n+1)}/>:!html?<Loading text="正在渲染 Word 原件…"/>:<iframe ref={frame} title={`${name} Word 原件预览`} sandbox="allow-same-origin" srcDoc={html} onLoad={fit}/>;
}
