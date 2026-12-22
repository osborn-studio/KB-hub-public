'use client'
import {useState} from 'react'
import {ChevronRight,Folder,FolderOpen,FileText,MoreHorizontal} from 'lucide-react'
import type {Library,Folder as FolderType} from '@/lib/knowhub'
import type {Note} from '@/lib/notes'

export function folderPath(folders:FolderType[], id?:string|null):string {
 const names:string[]=[],seen=new Set<string>();let folder=folders.find(f=>f.id===id)
 while(folder&&!seen.has(folder.id)){seen.add(folder.id);names.unshift(folder.name);folder=folders.find(f=>f.id===folder!.parent_id)}
 return names.join(' / ')||'根目录'
}
type Props={libraries:Library[];folders:FolderType[];notes:Note[];libraryId:string;folderId:string;activeId?:string;onFolder:(library:string,folder:string)=>void;onNote:(id:string)=>void;onManage:(note:Note)=>void}
export default function NoteFolders({libraries,folders,notes,libraryId,folderId,activeId,onFolder,onNote,onManage}:Props){
 const [collapsed,setCollapsed]=useState<Set<string>>(new Set())
 const toggle=(key:string)=>setCollapsed(previous=>{const next=new Set(previous);next.has(key)?next.delete(key):next.add(key);return next})
 function branch(library:Library,parent:string,depth:number,ancestors:Set<string>):React.ReactNode {
  const key=parent||library.id,name=parent?folders.find(f=>f.id===parent)?.name||'文件夹':library.name
  if(ancestors.has(key))return null
  const seen=new Set(ancestors).add(key),expanded=!collapsed.has(key)
  const children=folders.filter(f=>f.library_id===library.id&&(f.parent_id||'')===parent)
  const items=notes.filter(n=>n.library_id===library.id&&(n.folder_id||'')===parent)
  return <section key={key} className="nf-branch" style={{'--folder-depth':depth} as React.CSSProperties}>
   <div className={`nf-row ${libraryId===library.id&&folderId===parent?'selected':''}`}>
    <button className="nf-toggle" aria-label={`${expanded?'收起':'展开'}文件夹：${name}`} aria-expanded={expanded} onClick={()=>toggle(key)}><ChevronRight size={15}/></button>
    <button className="nf-title" aria-label={`进入文件夹：${name}`} onClick={()=>{setCollapsed(s=>{const n=new Set(s);n.delete(key);return n});onFolder(library.id,parent)}}>{expanded?<FolderOpen size={17}/>:<Folder size={17}/>}<span>{name}</span><small>{items.length}</small></button>
   </div>
   <div className={`nf-expand ${expanded?'open':''}`} inert={!expanded}><div>
    {children.map(f=>branch(library,f.id,depth+1,seen))}
    {items.map(note=><div key={note.id} className={`nf-file ${note.id===activeId?'active':''}`}>
     <button onClick={()=>onNote(note.id)}><FileText size={16}/><span>{note.title}</span></button>
     <button aria-label={`管理笔记：${note.title}`} onClick={()=>onManage(note)}><MoreHorizontal size={17}/></button>
    </div>)}
   </div></div>
  </section>
 }
 return <nav aria-label="笔记文件夹">{libraries.map(l=>branch(l,'',0,new Set()))}</nav>
}
