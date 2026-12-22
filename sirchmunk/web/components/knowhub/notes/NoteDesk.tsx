'use client'
import {useEffect,useRef,useState} from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {AlignLeft,Columns3,Eye,Link2,ListTodo,Quote,WandSparkles,Maximize2,Minimize2,Network,Trash2,Download,MessageSquare,FileText,Save,Info,PanelTop} from 'lucide-react'
import {post,errorText,type Library,type Folder} from '@/lib/knowhub'
import {notesApi,type Note,type Task} from '@/lib/notes'
import {Modal,Confirm,ErrorBox,Markdown,useDirty} from '../UI'
import MarkdownEditor from './MarkdownEditor'
import NoteLinkPicker from './NoteLinkPicker'
import {dateLabel,noteLinks,outline} from './workspace-model'

export type TaskDraft={title:string;description:string}
type AssistResult={operation:string;content:string;tasks?:TaskDraft[];call_id:string}
type Props={note:Note;notes:Note[];folders:Folder[];libraries:Library[];onSaved:(note:Note)=>void;onDeleted:()=>void;onDirty:(dirty:boolean)=>void;onDraft:(note:Note)=>void;onOpen:(id:string)=>void;onCreateTasks:(note:Note,drafts:TaskDraft[])=>Promise<void>;showGraph:boolean;onGraph:()=>void}
const DEFAULT_EDITOR_SHARE = 38
const MIN_EDITOR_SHARE = 24
const MAX_EDITOR_SHARE = 76

export function NoteReading({markdown,notes,onOpen,headingPrefix='note-heading-'}:{markdown:string;notes:Note[];onOpen:(id:string)=>void;headingPrefix?:string}){
 const linked=markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g).map((part,i)=>i%2?part:part.replace(/<br\s*\/?>(?:[ \t]*)/gi,'\n\n').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,(raw,key,label)=>{
  const n=notes.find(n=>n.id===key)||notes.find(n=>n.title===key)
  return n?`[${(label||n.title).replace(/[\[\]]/g,'') }](#note:${encodeURIComponent(n.id)})`:raw
 })).join('').replace(/^>\s*\[!(?:info|note|tip|warning)\]\s*(.*)$/gm,'> **ⓘ $1**\n>')
 let heading=0
 const headingProps=()=>({id:headingPrefix+heading++})
 return <div className="nw-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{
  a:({href,children})=>{
   const target=href?.startsWith('#note:')?href.slice(6):href?.match(/^\/notes\?note=(note_[a-zA-Z0-9_-]+)$/)?.[1]
   const note=target?notes.find(item=>encodeURIComponent(item.id)===target):undefined
   return note?<button type="button" className="nw-wikilink" onClick={()=>onOpen(note.id)}>{children}</button>:<a href={href} target="_blank" rel="noreferrer">{children}</a>
  },
  h1:({children})=><h1 {...headingProps()}>{children}</h1>,h2:({children})=><h2 {...headingProps()}>{children}</h2>,h3:({children})=><h3 {...headingProps()}>{children}</h3>,h4:({children})=><h4 {...headingProps()}>{children}</h4>,h5:({children})=><h5 {...headingProps()}>{children}</h5>,h6:({children})=><h6 {...headingProps()}>{children}</h6>,
 }}>{linked}</ReactMarkdown></div>
}
export function NoteInspector({note,notes,tasks,libraries,onOpen,onTask}:{note:Note;notes:Note[];tasks:Task[];libraries:Library[];onOpen:(id:string)=>void;onTask:(task:Task)=>void}){
 const outgoing=noteLinks(note.markdown,notes,note.id),incoming=notes.filter(n=>n.id!==note.id&&noteLinks(n.markdown,[note],n.id).length),linkedTasks=tasks.filter(t=>t.linked_note_ids.includes(note.id))
 const relations=[...new Map([...outgoing,...incoming].map(n=>[n.id,n])).values()]
 const points=[[140,35],[45,110],[235,110],[140,185]]
 return <aside className="nw-inspector" aria-label="笔记关联信息">
  <header><Network size={17}/><strong>局部关系图谱</strong><span>{relations.length} 关联</span></header>
  <div className="nw-graph"><svg viewBox="0 0 280 220" role="img" aria-label={`${note.title} 的关联图谱`}>
   {relations.slice(0,4).map((n,i)=><line key={n.id} x1="140" y1="110" x2={points[i][0]} y2={points[i][1]} stroke="#d8cfee" strokeWidth="2"/>)}
   <circle cx="140" cy="110" r="10" fill="#7758d1"/><text x="140" y="92" textAnchor="middle" className="nw-graph-center">{note.title.slice(0,13)}</text>
   {relations.slice(0,4).map((n,i)=><g role="button" tabIndex={0} key={n.id} aria-label={`打开关联笔记：${n.title}`} onClick={()=>onOpen(n.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onOpen(n.id)}}}><circle cx={points[i][0]} cy={points[i][1]} r="6" fill="#0a9b90"/><text x={points[i][0]} y={points[i][1]+19} textAnchor="middle">{n.title.slice(0,10)}</text></g>)}
   {!relations.length&&<text x="140" y="164" textAnchor="middle">使用双链连接相关笔记</text>}
  </svg>{relations.length>4&&<small>图中展示 4 篇，下方列出全部关联</small>}</div>
  <section><h3>反向链接 <span>({incoming.length})</span></h3>{incoming.map(n=><button className="nw-backlink" key={n.id} onClick={()=>onOpen(n.id)}><strong>{n.title}</strong><small>{libraries.find(l=>l.id===n.library_id)?.name}</small></button>)}{!incoming.length&&<p>还没有笔记引用这里</p>}</section>
  <section><h3>出链引用 <span>({outgoing.length})</span></h3>{outgoing.map(n=><button className="nw-related" key={n.id} onClick={()=>onOpen(n.id)}><Link2 size={14}/>{n.title}</button>)}{!outgoing.length&&<p>点击「双链」添加引用</p>}</section>
  <section><h3>文档大纲</h3>{outline(note.markdown).map(h=><button className="nw-outline" key={h.id} style={{paddingLeft:(h.level-1)*10}} onClick={()=>document.getElementById(h.id)?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'})}>{h.text}</button>)}{!outline(note.markdown).length&&<p>添加 Markdown 标题后显示</p>}</section>
  <section><h3>关联待办 <span>({linkedTasks.length})</span></h3>{linkedTasks.map(t=><button className="nw-related" key={t.id} onClick={()=>onTask(t)}><ListTodo size={14}/>{t.title}</button>)}{!linkedTasks.length&&<p>可从当前笔记创建或提取待办</p>}</section>
 </aside>
}
export default function NoteDesk({note,notes,folders,libraries,onSaved,onDeleted,onDirty,onDraft,onOpen,onCreateTasks,showGraph,onGraph}:Props){
 const [base,setBase]=useState(note),[title,setTitle]=useState(note.title),[markdown,setMarkdown]=useState(note.markdown),[folder,setFolder]=useState(note.folder_id||'')
 const [mode,setMode]=useState<'word'|'source'|'split'|'read'>('word'),[focus,setFocus]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState('')
 const [toolsOpen,setToolsOpen]=useState(false)
 const [imagePasting,setImagePasting]=useState(false)
 const [readerOpen,setReaderOpen]=useState(false)
 const [picker,setPicker]=useState(false),[taskDialog,setTaskDialog]=useState(false),[taskTitle,setTaskTitle]=useState(''),[confirmDelete,setConfirmDelete]=useState(false)
 const [result,setResult]=useState<AssistResult|null>(null),[selected,setSelected]=useState<number[]>([])
 const root=useRef<HTMLElement>(null),mounted=useRef(true)
 const reader=useRef<HTMLDialogElement>(null)
 const readerSurface=useRef<HTMLDivElement>(null)
 const editorLayout=useRef<HTMLDivElement>(null)
 const splitter=useRef<HTMLDivElement>(null)
 const editorShare=useRef(DEFAULT_EDITOR_SHARE)

 function resizeEditor(share:number){
  editorShare.current=Math.round(Math.max(MIN_EDITOR_SHARE,Math.min(MAX_EDITOR_SHARE,share)))
  editorLayout.current?.style.setProperty('--nw-editor-share',`${editorShare.current}%`)
  splitter.current?.setAttribute('aria-valuenow',String(editorShare.current))
 }
 function rememberEditorShare(){
  try{localStorage.setItem('knowhub.note-editor-share',String(editorShare.current))}catch{}
 }
 useEffect(()=>{
  try{
   const saved=localStorage.getItem('knowhub.note-editor-mode')
   if(['word','source','split','read'].includes(saved||''))setMode(saved as typeof mode)
   const savedShare=Number(localStorage.getItem('knowhub.note-editor-share'))
   if(savedShare>=MIN_EDITOR_SHARE&&savedShare<=MAX_EDITOR_SHARE)resizeEditor(savedShare)
  }catch{}
 },[])
 function changeMode(value:typeof mode){
  setMode(value)
  if(value==='read')setToolsOpen(false)
  try{localStorage.setItem('knowhub.note-editor-mode',value)}catch{}
 }
 function openReader(){
  if(!reader.current||reader.current.open)return
  reader.current.showModal()
  setReaderOpen(true)
  if(document.fullscreenEnabled){
   void readerSurface.current?.requestFullscreen?.().catch(()=>{})
  }
 }
 function closeReader(){
  if(readerSurface.current&&document.fullscreenElement===readerSurface.current){
   void document.exitFullscreen().catch(()=>{})
  }
  reader.current?.close()
 }
 useEffect(()=>{
  let nativeFullscreen=false
  const syncFullscreen=()=>{
   if(readerSurface.current&&document.fullscreenElement===readerSurface.current)nativeFullscreen=true
   else if(nativeFullscreen){
    nativeFullscreen=false
    reader.current?.close()
   }
  }
  document.addEventListener('fullscreenchange',syncFullscreen)
  return ()=>document.removeEventListener('fullscreenchange',syncFullscreen)
 },[])
 const dirty=title!==base.title||markdown!==base.markdown||folder!==(base.folder_id||'')
 const hasUnfinishedWork=dirty||imagePasting
 const working=!!busy||imagePasting
 useDirty(hasUnfinishedWork)
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
 useEffect(()=>{onDirty(hasUnfinishedWork);return()=>onDirty(false)},[hasUnfinishedWork,onDirty])
 useEffect(()=>{onDraft({...note,title,markdown})},[title,markdown,note,onDraft])
 const editable=!!note.permissions.edit,wordCount=markdown.replace(/\s/g,'').length,lines=markdown.split('\n').length
 const canAnswer=note.permissions.answer!==false
 const library=libraries.find(l=>l.id===note.library_id)
 const folderName=folders.find(f=>f.id===folder&&f.library_id===note.library_id)?.name||'根目录'
 async function save(){setBusy('save');setError('');try{const saved=await notesApi.saveNote(base,{title,markdown,folder_id:folder||null});setBase(saved);onSaved(saved);setMessage('已保存到知识库')}catch(e){setError(errorText(e))}finally{setBusy('')}}
 function insert(value:string){const textarea=root.current?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Markdown 正文"]');const start=textarea?.selectionStart??markdown.length,end=textarea?.selectionEnd??markdown.length;setMarkdown(markdown.slice(0,start)+value+markdown.slice(end));changeMode('split');setTimeout(()=>{const el=root.current?.querySelector<HTMLTextAreaElement>('textarea');el?.focus();el?.setSelectionRange(start+value.length,start+value.length)},0)}
 function download(){const name=(title.trim()||'未命名笔记').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,120)||'笔记';const url=URL.createObjectURL(new Blob([markdown],{type:'text/markdown;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=name+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
 async function assist(operation:string){setBusy(operation);setError('');try{const value=await post<AssistResult>(`/notes/${note.id}/assist`,{operation,markdown});if(mounted.current){setResult(value);setSelected((value.tasks||[]).map((_,i)=>i))}}catch(e){if(mounted.current)setError(errorText(e))}finally{if(mounted.current)setBusy('')}}
 async function createTasks(drafts:TaskDraft[]){setBusy('tasks-create');setError('');try{await onCreateTasks(base,drafts);setTaskDialog(false);setResult(null);setMessage(`已创建 ${drafts.length} 项待办，并关联当前笔记`)}catch(e){setError(errorText(e))}finally{setBusy('')}}
 const aiTitles:Record<string,string>={summary:'摘要预览',polish:'润色预览',tasks:'选择要创建的待办'}
 return <section ref={root} className={`nw-note-desk ${focus?'nw-focus':''}`} aria-label="笔记工作台">
  <header className="nw-note-heading">
   <div className="nw-note-header">
    <div className="nw-note-identity">
     {mode==='read'
      ? <h1 className="nw-note-title">{title||'未命名笔记'}</h1>
      : <input aria-label="笔记标题" className="nw-note-title" value={title} readOnly={!editable||!!busy} onChange={e=>setTitle(e.target.value)}/>}
     <div className="nw-note-meta">
      {library&&<span>{library.name} / {folderName}</span>}
      <span>· {wordCount} 字</span>
      <span className={`nw-save-state ${dirty?'dirty':''}`} role="status" title={`更新于 ${dateLabel(base.updated_at)}`}>
       {dirty?'有未保存修改':message||'已同步'} · v{base.revision}
      </span>
     </div>
    </div>
    <div className="nw-note-main-actions">
     <div className="nw-segments" role="group" aria-label="笔记显示方式">
      {([['word','文档编辑',FileText],['source','Markdown',AlignLeft],['split','左右分栏',Columns3],['read','阅读',Eye]] as const).map(([value,label,Icon])=>(
       <button type="button" aria-pressed={mode===value} className={mode===value?'active':''} key={value} disabled={imagePasting} onClick={()=>changeMode(value)}>
        <Icon size={15}/>{label}
       </button>
      ))}
     </div>
     <div className="nw-note-quick-actions">
      <button type="button" className="nw-tool nw-open-reader" aria-haspopup="dialog" disabled={imagePasting} onClick={openReader}><Maximize2 size={15}/>全屏阅读</button>
      <button type="button" className="nw-tool" aria-expanded={toolsOpen} aria-controls="nw-note-tools" onClick={()=>setToolsOpen(value=>!value)}>
       <PanelTop size={15}/>{toolsOpen?'收起工具':'编辑工具'}
      </button>
      <button type="button" className={`nw-tool nw-note-icon purple ${showGraph?'tinted':''}`} aria-label="图谱与文档大纲" title="图谱与文档大纲" aria-pressed={showGraph} onClick={onGraph}><Network size={16}/></button>
      {focus&&<button type="button" className="nw-tool" onClick={()=>setFocus(false)}><Minimize2 size={15}/>退出专注</button>}
      {(mode!=='read'||dirty)&&<button type="button" className="nw-save" disabled={!dirty||!editable||working} onClick={()=>void save()}><Save size={15}/>{busy==='save'?'保存中…':'保存'}</button>}
     </div>
    </div>
   </div>
   <div id="nw-note-tools" className="nw-note-tools" hidden={!toolsOpen}>
    <button type="button" className="nw-tool purple" disabled={!editable||working} onClick={()=>setPicker(true)}><Link2 size={15}/>双链</button>
    <button type="button" className="nw-tool teal" disabled={!library?.permissions.upload||working} onClick={()=>setTaskDialog(true)}><ListTodo size={15}/>任务</button>
    <button type="button" className="nw-tool blue" disabled={!editable||working} onClick={()=>insert('\n> [!info] 重点标注\n> 在这里补充说明。\n')}><Quote size={15}/>标注</button>
    <button type="button" className="nw-tool purple tinted" disabled={!canAnswer||working||!markdown.trim()} onClick={()=>void assist('summary')}><AlignLeft size={16}/>{busy==='summary'?'正在生成…':'生成摘要'}</button>
    <button type="button" className="nw-tool blue tinted" disabled={!canAnswer||working||!editable||!markdown.trim()} onClick={()=>void assist('polish')}><WandSparkles size={16}/>{busy==='polish'?'正在润色…':'润色文本'}</button>
    <button type="button" className="nw-tool teal tinted" disabled={!canAnswer||working||!library?.permissions.upload||!markdown.trim()} onClick={()=>void assist('tasks')}><ListTodo size={16}/>{busy==='tasks'?'正在提取…':'提取待办'}</button>
    {!focus&&mode!=='read'&&<button type="button" className="nw-tool" onClick={()=>setFocus(true)}><Maximize2 size={15}/>专注编辑</button>}
    <button type="button" className="nw-tool" disabled={imagePasting} onClick={download}><Download size={15}/>下载</button>
    <button type="button" className="nw-icon" aria-label="删除笔记" disabled={!note.permissions.delete||working} onClick={()=>setConfirmDelete(true)}><Trash2 size={16}/></button>
    <label className="nw-note-folder-control">所在文件夹
     <select aria-label="笔记文件夹" value={folder} disabled={!editable||!!busy} onChange={e=>setFolder(e.target.value)}>
      <option value="">根目录</option>
      {folders.filter(f=>f.library_id===note.library_id).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
     </select>
    </label>
    {canAnswer ? <a className="nw-tool" href={`/?library=${note.library_id}&source=${note.source_id||''}`} title="以已保存的笔记作为对话来源"><MessageSquare size={16}/>转入对话延展</a>
      : <span>当前笔记未开放 AI 问答</span>}
   </div>
  </header>
  {error&&<ErrorBox error={error} retry={()=>setError('')}/>}
  <div ref={editorLayout} className={`nw-editors nw-editor-${mode}`}>
   {mode!=='read'&&<section id="nw-note-editor" className="nw-editor-panel" aria-label="笔记编辑区">
    {mode==='split'&&<header>
     <span><FileText size={15}/>Markdown 编辑</span><small>{lines} 行</small>
     <button type="button" className="nw-tool" disabled={imagePasting} onClick={()=>changeMode('read')}>收起编辑区</button>
    </header>}
    <MarkdownEditor sourceMode={mode!=='word'} showFormatting={toolsOpen} noteId={note.id} value={markdown} onChange={setMarkdown} readOnly={!editable||!!busy} onImagePasting={setImagePasting}/>
   </section>}
   {mode==='split'&&<div ref={splitter} className="nw-note-splitter" role="separator" tabIndex={0}
    aria-label="调整编辑区和预览区比例" aria-orientation="vertical" aria-controls="nw-note-editor"
    aria-valuemin={MIN_EDITOR_SHARE} aria-valuemax={MAX_EDITOR_SHARE} aria-valuenow={editorShare.current}
    onPointerDown={event=>{
     if(event.button!==0)return
     event.preventDefault()
     event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event=>{
     if(!event.currentTarget.hasPointerCapture(event.pointerId))return
     const bounds=editorLayout.current?.getBoundingClientRect()
     if(bounds?.width)resizeEditor((event.clientX-bounds.left)/bounds.width*100)
    }}
    onLostPointerCapture={rememberEditorShare}
    onKeyDown={event=>{
     const widths:Partial<Record<string,number>>={ArrowLeft:editorShare.current-5,ArrowRight:editorShare.current+5,Home:MIN_EDITOR_SHARE,End:MAX_EDITOR_SHARE}
     const width=widths[event.key]
     if(width===undefined)return
     event.preventDefault()
     resizeEditor(width)
     rememberEditorShare()
    }}
   />}
   {(mode==='split'||mode==='read')&&<section className="nw-preview-panel" aria-label="笔记阅读区">
    {mode==='split'&&<header><span><Eye size={15}/>实时预览</span></header>}
    <div className="nw-preview-scroll" tabIndex={0} aria-label="笔记正文">
     <NoteReading markdown={markdown} notes={notes} onOpen={onOpen}/>
    </div>
   </section>}
  </div>
  <dialog ref={reader} className="nw-note-fullscreen" aria-labelledby="nw-fullscreen-note-title"
   onClose={()=>setReaderOpen(false)} onCancel={event=>{event.preventDefault();closeReader()}}>
   <div ref={readerSurface} className="nw-reader-surface">
    <header className="nw-reader-toolbar">
     <h2 id="nw-fullscreen-note-title">{title||'未命名笔记'}</h2>
     <button type="button" className="nw-tool" aria-label="退出全屏阅读" onClick={closeReader}><Minimize2 size={16}/>退出全屏</button>
    </header>
    {readerOpen&&<div className="nw-reader-body" tabIndex={0} aria-label="全屏笔记正文">
     <NoteReading markdown={markdown} notes={notes} headingPrefix="reader-heading-" onOpen={id=>{closeReader();onOpen(id)}}/>
    </div>}
   </div>
  </dialog>
  {picker&&<NoteLinkPicker note={note} title={title} markdown={markdown} notes={notes} libraries={libraries}
   onInsert={markup=>{insert(markup);setPicker(false)}} onClose={()=>setPicker(false)}/>}
  {taskDialog&&<Modal title="从笔记创建待办" onClose={()=>setTaskDialog(false)}><div className="nw-dialog-form"><p>项目：{library?.name}<br/>关联笔记：{title}</p><label>待办内容<input aria-label="关联待办内容" value={taskTitle} onChange={e=>setTaskTitle(e.target.value)} placeholder="需要完成什么？"/></label>{error&&<ErrorBox error={error}/>}<button className="primary" disabled={!!busy||!taskTitle.trim()} onClick={()=>void createTasks([{title:taskTitle.trim(),description:''}])}>创建并关联笔记</button></div></Modal>}
  {result&&<Modal title={aiTitles[result.operation]} onClose={()=>{if(!busy)setResult(null)}}><div className="nw-ai-result">{error&&<ErrorBox error={error}/>}<p className="nw-result-hint"><Info size={16}/>请检查生成内容，确认后再应用。</p>{result.operation==='tasks'?<><div className="nw-task-candidates">{result.tasks?.map((t,i)=><label key={i}><input type="checkbox" checked={selected.includes(i)} onChange={e=>setSelected(v=>e.target.checked?[...v,i]:v.filter(x=>x!==i))}/><span><strong>{t.title}</strong><small>{t.description}</small></span></label>)}{!result.tasks?.length&&<p>正文中没有提取到明确待办。</p>}</div><button className="primary" disabled={!selected.length||!!busy} onClick={()=>void createTasks(result.tasks!.filter((_,i)=>selected.includes(i)))}>创建 {selected.length} 项待办</button></>:<><Markdown>{result.content}</Markdown><button className="primary" disabled={!editable||!!busy} onClick={()=>{setMarkdown(result.operation==='summary'?markdown+'\n\n## 摘要\n\n'+result.content:result.content);setResult(null);setMessage('已应用到草稿，请保存')}}>{result.operation==='summary'?'添加到笔记末尾':'应用润色到草稿'}</button></>}</div></Modal>}
  {confirmDelete&&<Confirm title="删除这篇笔记？" onClose={()=>setConfirmDelete(false)} onConfirm={async()=>{await notesApi.deleteNote(base);onDeleted()}}>删除后会移除当前笔记记录。</Confirm>}
 </section>
}
