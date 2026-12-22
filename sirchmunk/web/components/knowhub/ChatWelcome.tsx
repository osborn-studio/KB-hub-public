'use client';
import {ArrowUpRight,BarChart3,Lightbulb,Pencil,SearchCheck} from 'lucide-react';
import {useKnowhub} from '@/context/KnowhubContext';
import type {ReactNode} from 'react';
const cards=[{title:'分析问题',description:'梳理复杂问题，定位原文依据',prompt:'请分析当前资料的关键问题，并逐条引用原文。',Icon:SearchCheck},{title:'撰写内容',description:'根据来源起草研究内容',prompt:'请基于知识库资料起草一份研究摘要，注明每项结论的来源。',Icon:Pencil},{title:'数据分析',description:'比较文件中的数据与口径',prompt:'请找出资料中的关键数据，比较不同文件的统计口径。',Icon:BarChart3},{title:'头脑风暴',description:'探索主题与潜在研究路径',prompt:'基于现有资料，列出值得进一步验证的研究问题。',Icon:Lightbulb}];
export default function ChatWelcome({onPrompt,children}:{onPrompt:(prompt:string)=>void;children:ReactNode}) {
 const kh=useKnowhub();
 return <div className="kh-chat-welcome">
   <h1>你好，{kh.user?.name||kh.user?.username}。<br/><span>今天，想探索什么？</span></h1>
   <p>从你的知识库出发，分析问题、撰写内容、核对数据。<br/>让每一次思考，都有据可查。</p>
   {children}
   <div className="kh-welcome-cards" aria-label="开始探索">{cards.map(({title,description,prompt,Icon})=><button type="button" key={title} onClick={()=>onPrompt(prompt)}><span className="kh-welcome-icon"><Icon size={20}/></span><span className="kh-welcome-card-copy"><strong>{title}</strong><small>{description}</small></span><ArrowUpRight className="kh-welcome-arrow" size={17}/></button>)}</div>
 </div>;
}
