'use client';
import {MessageSquare} from 'lucide-react';
import {Conversation} from '@/lib/knowhub';
import {Empty,ErrorBox,Loading} from './UI';

export default function ChatHistory({items,loading,error,reload,search,selected,busy,onOpen}:{items:Conversation[];loading:boolean;error:string;reload:()=>Promise<void>;search:string;selected:string;busy:boolean;onOpen:(id:string)=>void}){
 const today=new Date();const start=new Date(today.getFullYear(),today.getMonth(),today.getDate()).getTime();
 const rows=items.filter(item=>item.title?.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
 const groups=[['今天',rows.filter(item=>new Date(item.created_at).getTime()>=start)],['昨天',rows.filter(item=>{const time=new Date(item.created_at).getTime();return time>=start-86400000&&time<start;})],['更早',rows.filter(item=>new Date(item.created_at).getTime()<start-86400000||!Number.isFinite(new Date(item.created_at).getTime()))]] as const;
 return error?<ErrorBox error={error} retry={()=>void reload()}/>:loading&&!items.length?<Loading/>:!rows.length?<Empty title={search?'没有匹配的对话':'还没有对话'}/>:<div className="kh-history-list">{groups.filter(([,group])=>group.length).map(([title,group])=><section key={title}><h3>{title}</h3>{group.map(item=><button key={item.id} className={'kh-context-item '+(selected===item.id?'active':'')} disabled={busy} onClick={()=>onOpen(item.id)}><MessageSquare size={16}/><span><strong>{item.title||'新对话'}</strong><small>{Number.isFinite(new Date(item.created_at).getTime())?new Date(item.created_at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):''}</small></span></button>)}</section>)}</div>;
}
