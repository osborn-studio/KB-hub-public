'use client'
import {useCallback,useEffect,useRef,useState} from 'react'
import {useSearchParams} from 'next/navigation'
import {Briefcase,FileText,FolderOpen,ChevronDown,ChevronRight,Search,Plus,Hash,Columns3,CalendarDays,Clock3,GripVertical,Trash2,Circle,CheckCircle2,ListTodo,Check,X,MoreHorizontal,Grid2X2} from 'lucide-react'
import {useKnowhub} from '@/context/KnowhubContext'
import {errorText,type Library} from '@/lib/knowhub'
import {notesApi,quadrants,taskQuadrant,type Note,type Task,type TaskStatus,type TaskQuadrant,type Bot,type Skill} from '@/lib/notes'
import {Confirm,ErrorBox,Loading,Modal} from '../UI'
import NoteFolders,{folderPath} from './NoteFolders'
import {LibraryAction,type Action} from '../LibraryPage'
import CalendarWorkspace from '../CalendarWorkspace'
import TaskDetail from './TaskDetail'
import TaskComposer,{type TaskBoardView,type TaskCreateContext,type TaskCreateInput} from './TaskComposer'
import NoteDesk,{NoteInspector,type TaskDraft} from './NoteDesk'
import {EMPTY_DATA,TASK_STATES,loadWorkspace,projectStyle,day,dateLabel,tags,type WorkspaceData} from './workspace-model'
import {FeishuSyncBar} from '../FeishuSyncPanel'
import './notes.css'
import './workspace-redesign.css'

type View=TaskBoardView
type Filter='all'|'active'|'done'
function ProjectBadge({id,libraries}:{id:string;libraries:Library[]}){return <span className="nw-project-badge" style={projectStyle(id,libraries)}><i/>{libraries.find(l=>l.id===id)?.name||'项目'}</span>}
function TaskCard({task,libraries,notes,onStatus,onOpen,onDelete,onNote}:{task:Task;libraries:Library[];notes:Note[];onStatus:(task:Task,status:TaskStatus)=>void;onOpen:(task:Task)=>void;onDelete:(task:Task)=>void;onNote:(id:string)=>void}){
 const linked=notes.filter(n=>task.linked_note_ids.includes(n.id))
 return <article className={`nw-task-card ${task.status==='done'?'completed':''}`} data-task-id={task.id} draggable={!!task.permissions.edit} onDragStart={e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/task-id',task.id)}}>
  <div className="nw-task-card-top"><GripVertical size={16} className="nw-drag"/><ProjectBadge id={task.library_id} libraries={libraries}/>{task.priority==='high'&&<b className="nw-high">高优</b>}<button className="nw-icon nw-delete-task" aria-label={`删除待办：${task.title}`} disabled={!task.permissions.delete} onClick={()=>onDelete(task)}><Trash2 size={14}/></button></div>
  <div className="nw-task-card-title"><button className="nw-check" aria-label={task.status==='done'?'恢复待办':'标记完成'} disabled={!task.permissions.edit} onClick={()=>onStatus(task,task.status==='done'?'todo':'done')}>{task.status==='done'?<CheckCircle2 size={21}/>:<Circle size={21}/>}</button><button onClick={()=>onOpen(task)}>{task.title}</button></div>
  {linked.map(n=><button className="nw-linked-note" key={n.id} onClick={()=>onNote(n.id)}>笔记：{n.title}</button>)}
  {!linked.length&&task.description&&<p className="nw-task-description">{task.description}</p>}
  <footer><button className="nw-due" onClick={()=>onOpen(task)}><Clock3 size={14}/><span>{task.start_at?`${dateLabel(task.start_at)} → ${dateLabel(task.due_at)}`:task.due_at?`截止 ${dateLabel(task.due_at)}`:'未安排时间'}</span></button><div className="nw-card-statuses">{TASK_STATES.map(s=><button key={s.id} className={task.status===s.id?'active':''} disabled={!task.permissions.edit} onClick={()=>onStatus(task,s.id)}>{s.label}</button>)}{task.status==='cancelled'&&<span>已取消</span>}</div></footer>
 </article>
}
export default function ChenNotesWorkspace(){
 const kh=useKnowhub(),query=useSearchParams()
 const [data,setData]=useState<WorkspaceData>(EMPTY_DATA),[loading,setLoading]=useState(true),[reload,setReload]=useState(0),[error,setError]=useState(''),[message,setMessage]=useState('')
 const [search,setSearch]=useState(''),[filter,setFilter]=useState<Filter>('all'),[activeId,setActiveId]=useState(''),[collapsed,setCollapsed]=useState<string[]>([]),[showGraph,setShowGraph]=useState(true)
 const [draftNote,setDraftNote]=useState<Note|null>(null),[noteDirty,setNoteDirty]=useState(false),[pending,setPending]=useState<(()=>void)|null>(null)
 const [newLibrary,setNewLibrary]=useState(''),[newNoteOpen,setNewNoteOpen]=useState(false),[newNoteTitle,setNewNoteTitle]=useState(''),[busy,setBusy]=useState(false),[taskContext,setTaskContext]=useState<TaskCreateContext|null>(null)
 const [detail,setDetail]=useState<Task|null>(null),[confirmTask,setConfirmTask]=useState<Task|null>(null),[bots,setBots]=useState<Bot[]>([]),[skills,setSkills]=useState<Skill[]>([]),[pendingTasks,setPendingTasks]=useState<Set<string>>(new Set()),[dragOver,setDragOver]=useState('')
 const [newFolder,setNewFolder]=useState(''),[fileAction,setFileAction]=useState<Note|null>(null),[fileName,setFileName]=useState(''),[fileFolder,setFileFolder]=useState(''),[deleteNote,setDeleteNote]=useState<Note|null>(null),[folderAction,setFolderAction]=useState<Action|null>(null)
 const currentFolder=query.get('folder')||''
 const mutating=useRef(new Set<string>()),alive=useRef(true),syncRefresh=useRef(0)
 const projects=kh.libraries,requestedProject=query.get('project')||query.get('library')||'all'
 const project=projects.some(l=>l.id===requestedProject)?requestedProject:'all'
 const tab=query.get('area')==='tasks'||query.get('task')||query.get('view')?'tasks':'notes'
 const requestedView=query.get('view')||'kanban',view:View=requestedView==='time'?'calendar':['kanban','project','quadrant','calendar'].includes(requestedView)?requestedView as View:'kanban'
 const scopedNotes=data.notes.filter(n=>project==='all'||n.library_id===project),scopedTasks=data.tasks.filter(t=>project==='all'||t.library_id===project)
 const activeNote=data.notes.find(n=>n.id===(query.get('note')||activeId))||null
 const activeProjects=projects.filter(l=>data.notes.some(n=>n.library_id===l.id)||data.tasks.some(t=>t.library_id===l.id)||l.id===project)
 const writable=projects.filter(l=>l.permissions.upload),targetLibrary=writable.find(l=>l.id===newLibrary)||writable.find(l=>l.id===project)||writable[0]
 const title=project==='all'?'全部项目':projects.find(l=>l.id===project)?.name||'项目'
 const unfinished=scopedTasks.filter(t=>['todo','doing'].includes(t.status)).length
 const visibleNotes=scopedNotes.filter(n=>!search||`${n.title}\n${n.markdown}`.toLowerCase().includes(search.toLowerCase()))
 const visibleTasks=scopedTasks.filter(t=>(filter==='all'||filter==='done'&&t.status==='done'||filter==='active'&&['todo','doing'].includes(t.status))&&(!search||`${t.title} ${t.description} ${projects.find(l=>l.id===t.library_id)?.name}`.toLowerCase().includes(search.toLowerCase())))
 const projectIds=projects.map(l=>l.id).sort().join(',')
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 useEffect(()=>{if(!kh.user||kh.checking)return;let live=true;setLoading(true);setError('');void loadWorkspace(projects).then(value=>{if(live){setData(value);setLoading(false)}}).catch(e=>{if(live){setError(errorText(e));setLoading(false)}});return()=>{live=false}},[projectIds,reload,kh.user?.id,kh.checking])
 useEffect(()=>{setDraftNote(null)},[activeNote?.id])
 useEffect(()=>{if(project!=='all')setNewLibrary(project);setNewFolder(currentFolder)},[project,currentFolder])
 useEffect(()=>{const id=query.get('task');if(id&&data.tasks.some(t=>t.id===id))setDetail(data.tasks.find(t=>t.id===id)!);else if(!id)setDetail(null)},[query,data.tasks])
 useEffect(()=>{if(!detail){setBots([]);setSkills([]);return}let live=true;void Promise.allSettled([notesApi.bots(detail.library_id),notesApi.skills(detail.library_id)]).then(([b,s])=>{if(!live)return;if(b.status==='fulfilled')setBots(b.value);if(s.status==='fulfilled')setSkills(s.value);if(b.status==='rejected'||s.status==='rejected')setError('部分 Bot 或技能信息加载失败，仍可编辑待办')});return()=>{live=false}},[detail?.library_id])
 function location(changes:Record<string,string|null>){const url=new URL(window.location.href);for(const [key,value] of Object.entries(changes)){if(value===null)url.searchParams.delete(key);else url.searchParams.set(key,value)}window.history.pushState(null,'',url);window.dispatchEvent(new PopStateEvent('popstate'))}
 function navigate(action:()=>void){if(noteDirty)setPending(()=>action);else action()}
 function changeProject(id:string){navigate(()=>{setSearch('');setActiveId('');location({project:id,library:null,folder:null,note:null,task:null,table:null})})}
 function openNote(id:string){navigate(()=>{const note=data.notes.find(n=>n.id===id);setActiveId(id);setSearch('');location({note:id,task:null,view:null,area:'notes',project:note?.library_id||project,folder:note?.folder_id||null,library:null,table:null})})}
 function openTask(task:Task){setDetail(task);location({task:task.id,note:null,area:'tasks'})}
 function closeTask(){setDetail(null);location({task:null})}
 function saveNote(saved:Note){setData(d=>({...d,notes:d.notes.map(n=>n.id===saved.id?saved:n)}));setDraftNote(saved)}
 const onDraft=useCallback((note:Note)=>setDraftNote(note),[])
 async function refreshSyncedTasks(tableIds:string[]){
  const request=++syncRefresh.current,initial=new Set(data.tasks.map(t=>t.id))
  const tables=data.tables.filter(t=>tableIds.includes(t.id)),fresh:Task[]=[]
  try{
   for(let i=0;i<tables.length;i+=3){
    const batch=await Promise.all(tables.slice(i,i+3).map(t=>notesApi.tasks(t.id)))
    fresh.push(...batch.flat())
   }
   if(!alive.current||request!==syncRefresh.current)return
   // Update only synchronized task rows; keep the composer and editor drafts mounted.
   setData(current=>{
    const existing=new Map(current.tasks.map(t=>[t.id,t])),received=new Map(fresh.map(t=>[t.id,t]))
    const refreshed=new Set(tables.map(t=>t.id)),merged:Task[]=[]
    for(const task of current.tasks){
     const remote=received.get(task.id)
     if(!refreshed.has(task.table_id)||!initial.has(task.id)||mutating.current.has(task.id))merged.push(task)
     else if(remote)merged.push(task.revision>remote.revision?task:remote)
    }
    for(const task of fresh){if(!existing.has(task.id)&&!initial.has(task.id))merged.push(task)}
    return {...current,tasks:merged}
   })
  }catch(e){if(alive.current&&request===syncRefresh.current)setError(`同步结果读取失败：${errorText(e)}`)}
 }
 async function ensureTable(libraryId:string){const found=data.tables.find(t=>t.library_id===libraryId&&t.permissions.upload);if(found)return found;const table=await notesApi.createTable(libraryId,'项目待办');setData(d=>({...d,tables:[...d.tables,table]}));return table}
 async function createTask(library:string,body:TaskCreateInput){const table=await ensureTable(library);const task=await notesApi.createTask(table.id,body.title,body);if(!alive.current)return;setData(d=>({...d,tasks:[task,...d.tasks]}));setMessage('待办已保存');setFilter('all');if(project!=='all'&&project!==library)location({project:library})}
 async function createNote(){if(!targetLibrary||busy||!newNoteTitle.trim())return;setBusy(true);setError('');try{const note=await notesApi.createNote(targetLibrary.id,newNoteTitle.trim(),newFolder||null);setData(d=>({...d,notes:[note,...d.notes]}));setActiveId(note.id);setNewNoteOpen(false);setNewNoteTitle('');location({note:note.id,task:null,view:null,area:'notes',project:targetLibrary.id,folder:newFolder||null,library:null});setMessage('笔记已创建')}catch(e){setError(errorText(e))}finally{setBusy(false)}}
 async function saveTask(task:Task,body:Partial<Task>){if(!task.permissions.edit||mutating.current.has(task.id))return;mutating.current.add(task.id);setPendingTasks(new Set(mutating.current));setError('');try{const saved=await notesApi.saveTask(task,body);setData(d=>({...d,tasks:d.tasks.map(t=>t.id===saved.id?saved:t)}));setDetail(d=>d?.id===saved.id?saved:d)}catch(e){setError(errorText(e))}finally{mutating.current.delete(task.id);setPendingTasks(new Set(mutating.current))}}
 async function createLinkedTasks(note:Note,drafts:TaskDraft[]){const table=await ensureTable(note.library_id);let count=0;for(const draft of drafts){try{const task=await notesApi.createTask(table.id,draft.title,{description:draft.description,status:'todo',linked_note_ids:[note.id]});setData(d=>({...d,tasks:[task,...d.tasks]}));count++}catch(e){throw new Error(`已创建 ${count} 项；其余未创建。${errorText(e)}。请先查看关联待办后再补充。`)}}}
 function quickAdd(values:Omit<TaskCreateContext,'key'>={}){setTaskContext(previous=>({...values,key:(previous?.key||0)+1}))}
 const taskCard=(task:Task)=><TaskCard key={task.id} task={pendingTasks.has(task.id)?{...task,permissions:{...task.permissions,edit:false,delete:false}}:task} libraries={projects} notes={data.notes} onStatus={(t,s)=>void saveTask(t,{status:s})} onOpen={openTask} onDelete={setConfirmTask} onNote={openNote}/>
 function drop(event:React.DragEvent,value:string,kind:'status'|'quadrant'){event.preventDefault();setDragOver('');const task=data.tasks.find(t=>t.id===event.dataTransfer.getData('text/task-id'));if(task)void saveTask(task,kind==='status'?{status:value as TaskStatus}:{quadrant:value as TaskQuadrant})}
 function enterFolder(library:string,folder:string){navigate(()=>{setActiveId('');setNewLibrary(library);setNewFolder(folder);setSearch('');location({project:library,folder:folder||null,note:null,task:null,view:null,area:'notes'})})}
 function manageNote(note:Note){navigate(()=>{setFileAction(note);setFileName(note.title);setFileFolder(note.folder_id||'');setError('')})}
 async function applyFile(copy:boolean){if(!fileAction||busy||!fileName.trim())return;setBusy(true);setError('');try{const saved=copy?await notesApi.copyNote(fileAction,fileFolder||null,fileName.trim()):await notesApi.saveNote(fileAction,{title:fileName.trim(),folder_id:fileFolder||null});setData(d=>({...d,notes:copy?[saved,...d.notes]:d.notes.map(n=>n.id===saved.id?saved:n)}));setFileAction(null);setMessage(copy?'已创建独立副本':'名称与保存位置已更新');location({note:saved.id,project:saved.library_id,folder:saved.folder_id||null,area:'notes',view:null});setActiveId(saved.id)}catch(e){setError(errorText(e))}finally{setBusy(false)}}
 const currentLibrary=projects.find(l=>l.id===project),currentFolderInfo=data.folders.find(f=>f.id===currentFolder)
 const directoryNotes=visibleNotes.filter(n=>project!=='all'&&(n.folder_id||'')===currentFolder)
 const directoryFolders=data.folders.filter(f=>f.library_id===project&&(f.parent_id||'')===currentFolder)
 const currentPermission=currentFolderInfo?.permissions||currentLibrary?.permissions
 const tagCounts=new Map<string,number>();scopedNotes.forEach(n=>tags(n.markdown).forEach(t=>tagCounts.set(t,(tagCounts.get(t)||0)+1)))
 return <div className="cn-studio nw-workspace">
  <aside className="nw-project-rail"><div className="nf-rail-heading"><strong>我的笔记与待办</strong><p>{data.notes.length} 篇笔记 · {data.tasks.filter(t=>['todo','doing'].includes(t.status)).length} 项未完成</p></div>
   <div className="nw-rail-controls"><div className="nw-tabs">{(['notes','tasks'] as const).map(t=><button key={t} aria-pressed={tab===t} className={tab===t?'active '+t:''} onClick={()=>navigate(()=>{setSearch('');location({area:t,view:t==='tasks'?view:null,note:null,task:null,table:null})})}>{t==='notes'?`笔记库 (${scopedNotes.length})`:`待办 (${unfinished})`}</button>)}</div><div className="nw-search"><Search size={17}/><input aria-label={tab==='notes'?'搜索笔记':'搜索待办'} placeholder={tab==='notes'?'检索笔记内容…':'检索待办任务…'} value={search} onChange={e=>setSearch(e.target.value)}/><button aria-label={tab==='notes'?'新建笔记':'添加待办'} disabled={!writable.length||loading} onClick={()=>tab==='notes'?navigate(()=>setNewNoteOpen(true)):quickAdd()}><Plus size={21}/></button></div></div>
   <div className="nw-rail-scroll">{tab==='notes'?<><button className="nf-all" onClick={()=>changeProject('all')}>全部文件夹</button><NoteFolders libraries={projects} folders={data.folders} notes={visibleNotes} libraryId={project} folderId={currentFolder} activeId={activeNote?.id} onFolder={enterFolder} onNote={openNote} onManage={manageNote}/>
<div className="nw-tag-index"><p><Hash size={15}/>标签索引</p><div>{[...tagCounts].map(([tag,count])=><button key={tag} onClick={()=>setSearch(tag)}>{tag} <span>{count}</span></button>)}{!tagCounts.size&&<small>在正文中输入 #标签 进行分类</small>}</div></div></>:<><div className="nw-task-filters">{([['all','全部任务',scopedTasks.length],['active','待完成',unfinished],['done','已完成',scopedTasks.filter(t=>t.status==='done').length]] as const).map(([id,label,count])=><button key={id} aria-pressed={filter===id} className={filter===id?'active':''} onClick={()=>setFilter(id)}>{label}<span>{count}</span></button>)}</div><div className="nw-project-filters"><p>按项目库筛选</p><button className={project==='all'?'active':''} onClick={()=>changeProject('all')}>全部项目<span>{activeProjects.length}</span></button>{activeProjects.map(l=><button key={l.id} className={project===l.id?'active':''} style={projectStyle(l.id,projects)} onClick={()=>changeProject(l.id)}><i/>{l.name}<span>{data.tasks.filter(t=>t.library_id===l.id&&['todo','doing'].includes(t.status)).length}</span></button>)}</div></>}</div>
  </aside>
  <div className="nw-content">{error&&<ErrorBox error={error} retry={()=>setReload(n=>n+1)}/>} {!!data.errors.length&&<ErrorBox error={data.errors.join('；')} retry={()=>setReload(n=>n+1)}/>} {message&&<div className="nw-notice" role="status"><Check size={15}/>{message}<button aria-label="关闭提示" onClick={()=>setMessage('')}><X size={15}/></button></div>}
   {loading?<Loading text="正在读取项目笔记与待办…"/>:tab==='notes'?activeNote?<div className={`nw-note-layout ${showGraph?'':'without-inspector'}`}><main className="nw-writing"><NoteDesk key={`${activeNote.id}:${activeNote.revision}`} note={activeNote} notes={data.notes} folders={data.folders} libraries={projects} onSaved={saveNote} onDeleted={()=>{setData(d=>({...d,notes:d.notes.filter(n=>n.id!==activeNote.id)}));setActiveId('');location({note:null})}} onDirty={setNoteDirty} onDraft={onDraft} onOpen={openNote} onCreateTasks={createLinkedTasks} showGraph={showGraph} onGraph={()=>setShowGraph(v=>!v)}/></main>{showGraph&&<NoteInspector note={draftNote?.id===activeNote.id?draftNote:activeNote} notes={data.notes} tasks={data.tasks} libraries={projects} onOpen={openNote} onTask={t=>navigate(()=>openTask(t))}/>}</div>:<main className="nf-directory" key={`${project}:${currentFolder}`}>
    <nav className="nf-breadcrumb" aria-label="当前笔记保存位置"><button onClick={()=>changeProject('all')}>全部文件夹</button>{currentLibrary&&<><ChevronRight size={15}/><button onClick={()=>enterFolder(project,'')}>{currentLibrary.name}</button>{currentFolder&&<><ChevronRight size={15}/><span>{folderPath(data.folders,currentFolder)}</span></>}</>}</nav>
    <div className="nf-directory-heading"><div><h1>{currentFolderInfo?.name||currentLibrary?.name||'笔记文件夹'}</h1><p>{currentLibrary?'新笔记将默认保存在当前文件夹。':'选择一个文件夹，整理笔记与资料。'}</p></div><div className="kh-actions">
    {currentLibrary&&<a className="kh-button" href={`/library?library=${project}${currentFolder?`&folder=${currentFolder}`:''}`}>管理全部文件</a>}
    {currentPermission?.upload&&<><button onClick={()=>setFolderAction({kind:'folder-create',library:currentLibrary})}>新建文件夹</button><button className="primary" onClick={()=>setNewNoteOpen(true)}>新建笔记</button></>}
    {currentFolderInfo&&currentPermission?.edit&&<button onClick={()=>setFolderAction({kind:'folder-edit',folder:currentFolderInfo,library:currentLibrary})}>文件夹设置</button>}
    {currentFolderInfo&&currentPermission?.delete&&<button onClick={()=>setFolderAction({kind:'folder-delete',folder:currentFolderInfo,library:currentLibrary})}>删除空文件夹</button>}
    </div></div>
    <div className="nf-directory-folders">{(project==='all'?projects:directoryFolders).map(item=><button className="nf-folder-card" aria-label={`打开文件夹：${item.name}`} key={item.id} onClick={()=>enterFolder(project==='all'?item.id:project,project==='all'?'':item.id)}><span className="nf-folder-art"><FolderOpen size={42}/></span><strong>{item.name}</strong><small>{project==='all'?data.notes.filter(n=>n.library_id===item.id).length:data.notes.filter(n=>n.folder_id===item.id).length} 篇笔记</small><ChevronRight size={17}/></button>)}</div>
    <div className="nf-directory-files">{directoryNotes.map(n=><article key={n.id}><button onClick={()=>openNote(n.id)}><FileText size={22}/><span><strong>{n.title}</strong><small>更新于 {dateLabel(n.updated_at)}</small></span></button><button aria-label={`管理笔记：${n.title}`} onClick={()=>manageNote(n)}><MoreHorizontal size={20}/></button></article>)}</div>
    {currentLibrary&&!directoryFolders.length&&!directoryNotes.length&&<p className="nw-empty-small">{search?'没有匹配的笔记':'这个文件夹还没有笔记，点击“新建笔记”开始记录。'}</p>}
   </main>:<main className="nw-tasks">
    <div className="nw-task-heading"><div><h1>待办看板</h1><p>当前范围：{title} · 状态、四象限、项目与日程保持同步</p></div>
     <div className="nw-view-controls"><div className="nw-segments" role="group" aria-label="待办看板视图">{([['kanban','状态看板',Columns3],['quadrant','四象限',Grid2X2],['project','项目分组',Briefcase],['calendar','日程',CalendarDays]] as const).map(([id,label,Icon])=><button key={id} aria-pressed={view===id} className={view===id?'active':''} onClick={()=>location({view:id,area:'tasks'})}><Icon size={16}/>{label}</button>)}</div><FeishuSyncBar onChanged={ids=>void refreshSyncedTasks(ids)}/></div>
    </div>
    <TaskComposer view={view} libraries={writable} project={project} context={taskContext} onCreate={createTask}/>
    {view!=='calendar'&&<div className="nw-project-legend"><span>项目色彩标识：</span>{activeProjects.filter(l=>project==='all'||l.id===project).map(l=><button key={l.id} onClick={()=>changeProject(l.id)}><ProjectBadge id={l.id} libraries={projects}/></button>)}</div>}
    {view==='kanban'&&<div className="nw-kanban">{[...TASK_STATES,...(visibleTasks.some(t=>t.status==='cancelled')?[{id:'cancelled' as const,label:'已取消',color:'#92929c'}]:[])].map(s=><section className={`nw-board-column ${dragOver===s.id?'drag-over':''}`} key={s.id} onDragOver={e=>{e.preventDefault();setDragOver(s.id)}} onDragLeave={()=>setDragOver('')} onDrop={e=>drop(e,s.id,'status')}><header><i style={{background:s.color}}/><h2 style={{color:s.color}}>{s.label}</h2><span>{visibleTasks.filter(t=>t.status===s.id).length}</span>{s.id!=='cancelled'&&<button className="nw-icon" aria-label={`添加${s.label}待办`} disabled={!writable.length} onClick={()=>quickAdd({status:s.id})}><Plus size={18}/></button>}</header><div>{visibleTasks.filter(t=>t.status===s.id).map(taskCard)}</div>{!visibleTasks.some(t=>t.status===s.id)&&<button className="nw-empty-column" disabled={!writable.length} onClick={()=>quickAdd({status:s.id==='cancelled'?'todo':s.id})}>暂无任务，点击添加或拖入待办</button>}</section>)}</div>}
    {view==='quadrant'&&<div className="nw-quadrants">{(Object.entries(quadrants) as [TaskQuadrant,string][]).map(([id,label])=><section className={`nw-board-column ${dragOver===id?'drag-over':''}`} key={id} onDragOver={e=>{e.preventDefault();setDragOver(id)}} onDragLeave={()=>setDragOver('')} onDrop={e=>drop(e,id,'quadrant')}><header><h2>{label}</h2><span>{visibleTasks.filter(t=>taskQuadrant(t)===id).length}</span><button className="nw-icon" aria-label={`添加${label}待办`} disabled={!writable.length} onClick={()=>quickAdd({quadrant:id})}><Plus size={18}/></button></header>{visibleTasks.filter(t=>taskQuadrant(t)===id).map(taskCard)}{!visibleTasks.some(t=>taskQuadrant(t)===id)&&<button className="nw-empty-column" disabled={!writable.length} onClick={()=>quickAdd({quadrant:id})}>添加到{label}</button>}</section>)}</div>}
    {view==='project'&&<div className="nw-grouped-board">{projects.filter(l=>project==='all'||l.id===project).map(l=><section key={l.id}><header><ProjectBadge id={l.id} libraries={projects}/><span>{visibleTasks.filter(t=>t.library_id===l.id).length} 项任务</span><button aria-label={`向${l.name}添加待办`} disabled={!l.permissions.upload} onClick={()=>quickAdd({library:l.id})}><Plus size={16}/>添加待办</button></header><div className="nw-project-cards">{visibleTasks.filter(t=>t.library_id===l.id).map(taskCard)}</div>{!visibleTasks.some(t=>t.library_id===l.id)&&<p>当前筛选下没有任务</p>}</section>)}</div>}
    {view==='calendar'&&<CalendarWorkspace embedded taskItems={visibleTasks} taskScope={title} canCreateTask={!!writable.length} onTaskOpen={openTask} onTaskCreate={start=>quickAdd({start})}/>}
   </main>}
  </div>
  {newNoteOpen&&<Modal title="新建笔记" onClose={()=>{if(!busy)setNewNoteOpen(false)}}><div className="nw-dialog-form"><label>保存到知识库<select aria-label="新笔记项目" value={targetLibrary?.id||''} disabled={busy} onChange={e=>{setNewLibrary(e.target.value);setNewFolder('')}}>{writable.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label><label>文件夹<select aria-label="新笔记文件夹" value={newFolder} disabled={busy} onChange={e=>setNewFolder(e.target.value)}><option value="">根目录</option>{data.folders.filter(f=>f.library_id===targetLibrary?.id&&(f.permissions?.upload??true)).map(f=><option key={f.id} value={f.id}>{folderPath(data.folders,f.id)}</option>)}</select></label><p>保存位置：{targetLibrary?.name} / {folderPath(data.folders,newFolder)}</p><label>笔记标题<input autoFocus aria-label="新笔记标题" value={newNoteTitle} onChange={e=>setNewNoteTitle(e.target.value)} placeholder="为这篇笔记起个名字"/></label>{error&&<ErrorBox error={error}/>}<button className="primary" disabled={busy||!targetLibrary||!newNoteTitle.trim()} onClick={()=>void createNote()}>创建笔记</button></div></Modal>}
  {fileAction&&<Modal title="管理笔记" onClose={()=>{if(!busy)setFileAction(null)}}><div className="nw-dialog-form"><label>文件名称<input aria-label="笔记文件名称" value={fileName} onChange={e=>setFileName(e.target.value)}/></label><label>保存文件夹<select aria-label="笔记目标文件夹" value={fileFolder} onChange={e=>setFileFolder(e.target.value)}><option value="">根目录</option>{data.folders.filter(f=>f.library_id===fileAction.library_id&&(f.permissions?.upload??true)).map(f=><option key={f.id} value={f.id}>{folderPath(data.folders,f.id)}</option>)}</select></label><p>复制会创建独立笔记，保留原笔记。</p>{error&&<ErrorBox error={error}/>}<div className="kh-actions"><button disabled={busy||!fileAction.permissions.edit||!fileName.trim()} onClick={()=>void applyFile(false)}>保存名称与位置</button><button disabled={busy||!fileAction.permissions.upload||!fileName.trim()} onClick={()=>void applyFile(true)}>复制笔记</button><button className="danger" disabled={busy||!fileAction.permissions.delete} onClick={()=>{setDeleteNote(fileAction);setFileAction(null)}}>删除笔记</button></div></div></Modal>}
  {deleteNote&&<Confirm title="删除这篇笔记？" onClose={()=>setDeleteNote(null)} onConfirm={async()=>{await notesApi.deleteNote(deleteNote);setData(d=>({...d,notes:d.notes.filter(n=>n.id!==deleteNote.id)}));if(activeNote?.id===deleteNote.id){setActiveId('');location({note:null})}setDeleteNote(null)}}>将移除“{deleteNote.title}”，其他笔记不受影响。</Confirm>}
  {folderAction&&<LibraryAction action={folderAction} folderId={currentFolder} folders={data.folders.filter(f=>f.library_id===project)} onClose={()=>setFolderAction(null)} onDone={async()=>{setReload(v=>v+1);await kh.refresh();if(folderAction.kind==='folder-delete')enterFolder(project,'')}} onUpload={()=>{}}/>}
  {detail&&data.tables.find(t=>t.id===detail.table_id)&&<TaskDetail key={detail.id} task={detail} table={data.tables.find(t=>t.id===detail.table_id)!} notes={data.notes.filter(n=>n.library_id===detail.library_id)} bots={bots} skills={skills} onSaved={saved=>{setData(d=>({...d,tasks:d.tasks.map(t=>t.id===saved.id?saved:t)}));setDetail(saved)}} onClose={closeTask} onOpenNote={openNote}/>}
  {confirmTask&&<Confirm title="删除这个待办？" onClose={()=>setConfirmTask(null)} onConfirm={async()=>{await notesApi.deleteTask(confirmTask);setData(d=>({...d,tasks:d.tasks.filter(t=>t.id!==confirmTask.id)}));closeTask()}}>将删除“{confirmTask.title}”。</Confirm>}
  {pending&&<Modal title="放弃未保存的修改？" onClose={()=>setPending(null)}><p>当前笔记尚未保存。</p><div className="kh-actions"><button onClick={()=>setPending(null)}>继续编辑</button><button className="danger" onClick={()=>{const action=pending;setPending(null);setNoteDirty(false);action()}}>放弃修改</button></div></Modal>}
 </div>
}
