import type {CSSProperties} from 'react'
import type {Library, Folder} from '@/lib/knowhub'
import {notesApi, type Note, type Task, type TaskTable} from '@/lib/notes'

export type WorkspaceData={notes:Note[];tasks:Task[];tables:TaskTable[];folders:Folder[];errors:string[]}
export const EMPTY_DATA:WorkspaceData={notes:[],tasks:[],tables:[],folders:[],errors:[]}
export const TASK_STATES=[{id:'todo',label:'等待中',color:'#d88108'},{id:'doing',label:'进行中',color:'#087ce7'},{id:'done',label:'已完成',color:'#079b8e'}] as const
const COLORS=['#099c91','#dd8618','#7958da','#1997d3','#c45692','#598639','#ad6c43','#5175bc']
export function projectColor(id:string,libraries:Library[]){return COLORS[Math.max(0,[...libraries].sort((a,b)=>a.id.localeCompare(b.id)).findIndex(l=>l.id===id))%COLORS.length]}
export function projectStyle(id:string,libraries:Library[]){return {'--project-color':projectColor(id,libraries)} as CSSProperties}
export function day(date=new Date()){return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`}
export function dateLabel(value:string|null){
 if(!value)return '未安排时间'
 const d=new Date(value),tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1)
 if(Number.isNaN(d.getTime()))return value
 const label=day(d)===day()?'今天':day(d)===day(tomorrow)?'明天':day(d)
 return `${label} ${d.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})}`
}
export function noteLinks(markdown:string,notes:Note[],current:string){
 const names=[...markdown.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)].map(m=>m[1])
 return notes.filter(n=>n.id!==current&&(names.includes(n.id)||names.includes(n.title)||markdown.includes('note='+encodeURIComponent(n.id))))
}
export function tags(markdown:string){return [...new Set(markdown.match(/(?<!\S)#[\p{L}\p{N}_-]+/gu)||[])]}
export function outline(markdown:string){return markdown.split('\n').filter(l=>/^#{1,6}\s/.test(l)).map((l,i)=>({id:`note-heading-${i}`,level:l.match(/^#+/)![0].length,text:l.replace(/^#+\s*/, '')}))}
export async function loadWorkspace(libraries:Library[]):Promise<WorkspaceData>{
 const result:WorkspaceData={notes:[],tasks:[],tables:[],folders:[],errors:[]}
 // Bound concurrent library requests; every endpoint applies the existing ACL.
 for(let offset=0;offset<libraries.length;offset+=3){
  await Promise.all(libraries.slice(offset,offset+3).map(async library=>{
   const values=await Promise.allSettled([notesApi.notes(library.id),notesApi.tables(library.id),notesApi.folders(library.id)] as const)
   if(values[0].status==='fulfilled')result.notes.push(...values[0].value)
   if(values[2].status==='fulfilled')result.folders.push(...values[2].value)
   if(values[1].status==='fulfilled'){
    result.tables.push(...values[1].value)
    for(const table of values[1].value){try{result.tasks.push(...await notesApi.tasks(table.id))}catch{result.errors.push(`${library.name}：待办读取失败`)}}
   }
   if(values.some(v=>v.status==='rejected'))result.errors.push(`${library.name}：部分内容读取失败`)
  }))
 }
 result.notes.sort((a,b)=>b.updated_at.localeCompare(a.updated_at));return result
}
