'use client';
import Link from 'next/link';
import {useEffect,useMemo,useState} from 'react';
import {BookOpen,ChevronDown,ChevronRight,FileText,FolderClosed,MessageSquare} from 'lucide-react';
import {Folder,Source} from '@/lib/knowhub';

export type TreePage={id:string;library_id?:string;title:string;kind?:string;source_id?:string;folder_id?:string|null;sources?:{id:string}[]};
export default function WikiTree({pages,folders,sources,selected,search,onSelect,libraryId}:{pages:TreePage[];folders:Folder[];sources:Source[];selected:string;search:string;onSelect:(id:string)=>void;libraryId:string}){
 const [openFolders,setOpenFolders]=useState<Set<string>>(new Set());const [expanded,setExpanded]=useState<Set<string>>(new Set());const needle=search.trim().toLocaleLowerCase();
 const index=useMemo(()=>{
  const sourceById=new Map<string,{name:string;folder_id?:string|null}>(pages.filter(page=>page.kind==='file'&&page.source_id).map(page=>[page.source_id!,{name:page.title,folder_id:page.folder_id}]));for(const source of sources)sourceById.set(source.id,source);
  const folderById=new Map(folders.map(folder=>[folder.id,folder]));
  const visible=pages.filter(page=>!needle||page.title.toLocaleLowerCase().includes(needle)||page.sources?.some(ref=>sourceById.get(ref.id)?.name.toLocaleLowerCase().includes(needle)));
  const files=visible.filter(page=>page.kind==='file');const topics=visible.filter(page=>page.kind!=='file');
  const topicsBySource=new Map<string,TreePage[]>();
  for(const topic of topics)for(const ref of topic.sources||[]){const related=topicsBySource.get(ref.id)||[];related.push(topic);topicsBySource.set(ref.id,related);}
  const filesByFolder=new Map<string,TreePage[]>();const attached=new Set<string>();const matchingFolders=new Set<string>();const rootFiles:TreePage[]=[];
  for(const file of files){
   for(const topic of topicsBySource.get(file.source_id||'')||[])attached.add(topic.id);
   const folderId=sourceById.get(file.source_id||'')?.folder_id;
   if(folderId){const entries=filesByFolder.get(folderId)||[];entries.push(file);filesByFolder.set(folderId,entries);matchingFolders.add(folderId);}
   else rootFiles.push(file);
  }
  for(const id of [...matchingFolders]){let current=folderById.get(id);const visited=new Set<string>();while(current?.parent_id&&!visited.has(current.id)){visited.add(current.id);matchingFolders.add(current.parent_id);current=folderById.get(current.parent_id);}}
  const childrenByFolder=new Map<string,Folder[]>();
  for(const folder of folders){const entries=childrenByFolder.get(folder.parent_id||'')||[];entries.push(folder);childrenByFolder.set(folder.parent_id||'',entries);}
  return {sourceById,topicsBySource,filesByFolder,matchingFolders,childrenByFolder,rootFiles,unattachedTopics:topics.filter(topic=>!attached.has(topic.id))};
 },[pages,folders,sources,needle]);
 useEffect(()=>{
  const page=pages.find(p=>p.id===selected);if(!page?.folder_id)return;
  const ancestors=new Set<string>();let current=folders.find(f=>f.id===page.folder_id);
  while(current&&!ancestors.has(current.id)){ancestors.add(current.id);current=folders.find(f=>f.id===current!.parent_id);}
  if(ancestors.size)setOpenFolders(old=>[...ancestors].every(id=>old.has(id))?old:new Set([...old,...ancestors]));
 },[selected,pages,folders]);
 const toggle=(set:(next:Set<string>)=>void,current:Set<string>,id:string)=>{const next=new Set(current);next.has(id)?next.delete(id):next.add(id);set(next);};
 const renderFile=(page:TreePage,depth:number)=>{const source=index.sourceById.get(page.source_id||'');const related=index.topicsBySource.get(page.source_id||'')||[];const opened=expanded.has(page.id)||!!needle;return <div key={page.id}><div className={`kh-tree-row ${selected===page.id?'active':''}`} style={{paddingLeft:12+depth*16}}><button className="kh-tree-toggle" aria-label={`${opened?'收起':'展开'}${page.title}主题`} onClick={()=>toggle(setExpanded,expanded,page.id)}>{related.length?opened?<ChevronDown size={15}/>:<ChevronRight size={15}/>:null}</button><button className="kh-tree-title" onClick={()=>onSelect(page.id)}><FileText size={16}/><span>{source?.name||page.title}</span></button><Link prefetch={false} className="kh-tree-ask" aria-label={`就${page.title}提问`} title="就此文件提问" href={`/?library=${libraryId}&source=${page.source_id||''}`}><MessageSquare size={14}/></Link></div>{opened&&related.map(topic=><button key={topic.id} style={{paddingLeft:42+depth*16}} className={`kh-tree-row kh-tree-topic ${selected===topic.id?'active':''}`} onClick={()=>onSelect(topic.id)}><BookOpen size={14}/><span>{topic.title}</span></button>)}</div>;};
 const renderFolder=(folder:Folder,depth:number):React.ReactNode=>{const opened=openFolders.has(folder.id)||!!needle;if(needle&&!index.matchingFolders.has(folder.id))return null;return <div key={folder.id}><div className="kh-tree-row" style={{paddingLeft:8+depth*16}}><button className="kh-tree-toggle" aria-label={`${opened?'收起':'展开'}${folder.name}`} onClick={()=>toggle(setOpenFolders,openFolders,folder.id)}>{opened?<ChevronDown size={15}/>:<ChevronRight size={15}/>}</button><FolderClosed size={16}/><strong>{folder.name}</strong><Link prefetch={false} className="kh-tree-ask" aria-label={`就${folder.name}提问`} title="就此文件夹提问" href={`/?library=${libraryId}&folder=${folder.id}`}><MessageSquare size={14}/></Link></div>{opened&&<>{(index.childrenByFolder.get(folder.id)||[]).map(child=>renderFolder(child,depth+1))}{(index.filesByFolder.get(folder.id)||[]).map(page=>renderFile(page,depth+1))}</>}</div>;};
 return <div className="kh-wiki-tree">{(index.childrenByFolder.get('')||[]).map(folder=>renderFolder(folder,0))}{index.rootFiles.map(page=>renderFile(page,0))}{index.unattachedTopics.length>0&&<><h3>独立主题与卡片</h3>{index.unattachedTopics.map(page=><button key={page.id} className={`kh-tree-row kh-tree-topic ${selected===page.id?'active':''}`} onClick={()=>onSelect(page.id)}><BookOpen size={15}/><span>{page.title}</span></button>)}</>}</div>;
}
