"use client";

import { useMemo, useState } from "react";
import { FileText, Minus, Network, Plus, Search } from "lucide-react";
import type { WikiStructure } from "./types";

type Props = { structure: WikiStructure; selectedId: string; onSelect: (pageId: string) => void; onReadPage: (pageId: string) => void; zh: boolean };
type Position = { x: number; y: number };

const center = { x: 500, y: 325 };

export default function WikiGraph({ structure, selectedId, onSelect, onReadPage, zh }: Props) {
  const [query, setQuery] = useState("");
  const [minimumEvidence, setMinimumEvidence] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [hoveredId, setHoveredId] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const topics = structure.topics.filter((topic) => topic.evidence_count >= minimumEvidence &&
    (!needle || topic.title.toLocaleLowerCase().includes(needle)));
  const positions = useMemo(() => {
    const placed = new Map<string, Position>();
    structure.documents.forEach((document, index) => {
      const angle = -Math.PI / 2 + 2 * Math.PI * index / Math.max(1, structure.documents.length);
      const radius = structure.documents.length === 1 ? 0 : Math.min(125, 45 + structure.documents.length * 8);
      placed.set(document.page_id, { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) });
    });
    topics.forEach((topic, index) => {
      const ring = Math.floor(index / 26);
      const inRing = Math.min(26, topics.length - ring * 26);
      const slot = index - ring * 26;
      const angle = -Math.PI / 2 + 2 * Math.PI * slot / Math.max(1, inRing) + ring * 0.11;
      const radius = 205 + ring * 68;
      placed.set(topic.page_id, { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) });
    });
    return placed;
  }, [structure.documents, topics]);
  const edges = structure.edges.filter((edge) => positions.has(edge.source) && positions.has(edge.target));
  const activeId = hoveredId || selectedId;
  const connected = new Set(edges.filter((edge) => edge.source === activeId || edge.target === activeId)
    .flatMap((edge) => [edge.source, edge.target]));
  const activeTopic = topics.find((topic) => topic.page_id === activeId);
  const sharedSources = new Map<string, number>();
  if (activeTopic) {
    for (const document of structure.documents) {
      if (!document.topic_ids.includes(activeTopic.page_id)) continue;
      for (const topicId of document.topic_ids) {
        if (topicId !== activeTopic.page_id && positions.has(topicId))
          sharedSources.set(topicId, (sharedSources.get(topicId) || 0) + 1);
      }
    }
  }
  const relatedTopics = [...sharedSources.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12);
  for (const [topicId] of relatedTopics) connected.add(topicId);

  if (!structure.documents.length) return <div className="rounded border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-800">
    {zh ? "上传文件后，原件与有证据的知识条目会显示在这里。" : "Upload a file to see evidence links between sources and topics."}
  </div>;

  return <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_15rem]">
    <div className="overflow-hidden rounded border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm bg-blue-600" />{zh ? "原件" : "Source file"}</span>
          <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-teal-600" />{zh ? "知识条目" : "Wiki topic"}</span>
          <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-amber-500" />{zh ? "存在来源冲突" : "Source conflict"}</span>
          <span className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-violet-500" />{zh ? "Wiki 条目共用原件" : "Wiki topics share a source"}</span>
          <span>{zh ? "实线表示原件提供证据；选择条目查看关联" : "Solid lines show source evidence; select a topic to inspect links"}</span>
        </div>
        <div className="flex items-center gap-1"><button type="button" aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(0.65, value - 0.15))} className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800"><Minus size={16} /></button><span className="w-9 text-center">{Math.round(zoom * 100)}%</span><button type="button" aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(1.6, value + 0.15))} className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800"><Plus size={16} /></button></div>
      </div>
      <svg viewBox="0 0 1000 650" className="min-h-[25rem] w-full bg-[radial-gradient(circle_at_center,_#f8fafc_0,_#fff_70%)] dark:bg-none" role="img" aria-label={zh ? "Wiki 原件与知识条目关系图" : "Wiki source and topic graph"}>
        <g transform={`translate(${center.x * (1 - zoom)} ${center.y * (1 - zoom)}) scale(${zoom})`}>
          {edges.map((edge) => {
            const source = positions.get(edge.source)!;
            const target = positions.get(edge.target)!;
            const highlighted = activeId && (edge.source === activeId || edge.target === activeId);
            return <line key={`${edge.source}:${edge.target}`} x1={source.x} y1={source.y} x2={target.x} y2={target.y}
              stroke={highlighted ? "#0d9488" : "#94a3b8"} strokeWidth={highlighted ? 2.5 : Math.min(2, 0.7 + edge.evidence_count * 0.14)} opacity={activeId ? (highlighted ? 0.9 : 0.12) : 0.32} />;
          })}
          {activeTopic && relatedTopics.map(([topicId, count]) => {
            const source = positions.get(activeTopic.page_id)!;
            const target = positions.get(topicId)!;
            return <line key={`wiki:${activeTopic.page_id}:${topicId}`} x1={source.x} y1={source.y} x2={target.x} y2={target.y} stroke="#8b5cf6" strokeWidth={Math.min(3, 1.2 + count * 0.35)} strokeDasharray="5 4" opacity={0.7}><title>{zh ? `共用 ${count} 份当前原件` : `${count} shared current source(s)`}</title></line>;
          })}
          {structure.documents.map((document) => {
            const point = positions.get(document.page_id)!;
            const dimmed = activeId && activeId !== document.page_id && !connected.has(document.page_id);
            return <g key={document.page_id} transform={`translate(${point.x} ${point.y})`} onClick={() => onSelect(document.page_id)} onMouseEnter={() => setHoveredId(document.page_id)} onMouseLeave={() => setHoveredId("")} className="cursor-pointer" opacity={dimmed ? 0.32 : 1}>
              <rect x={-19} y={-19} width={38} height={38} rx={8} fill="#2563eb" stroke={selectedId === document.page_id ? "#172554" : "#fff"} strokeWidth={3} />
              <text textAnchor="middle" y={5} fontSize={18} fill="#fff">▤</text>
              <text textAnchor="middle" y={-27} fontSize={12} fontWeight={600} fill="#1e3a8a">{document.title.length > 17 ? `${document.title.slice(0, 17)}…` : document.title}</text>
              <title>{document.path} · {document.evidence_count} {zh ? "条证据" : "evidence"}</title>
            </g>;
          })}
          {topics.map((topic, index) => {
            const point = positions.get(topic.page_id)!;
            const visibleLabel = topic.page_id === activeId || index < 8;
            const dimmed = activeId && activeId !== topic.page_id && !connected.has(topic.page_id);
            return <g key={topic.page_id} transform={`translate(${point.x} ${point.y})`} onClick={() => onSelect(topic.page_id)} onMouseEnter={() => setHoveredId(topic.page_id)} onMouseLeave={() => setHoveredId("")} className="cursor-pointer" opacity={dimmed ? 0.26 : 1}>
              <circle r={topic.document_count > 1 ? 11 : 8} fill={topic.conflict_count ? "#f59e0b" : "#0d9488"} stroke={selectedId === topic.page_id ? "#0f172a" : "#fff"} strokeWidth={topic.page_id === activeId ? 3 : 2} />
              {visibleLabel && <text textAnchor="middle" y={-17} fontSize={11} fontWeight={topic.page_id === activeId ? 700 : 500} fill="#334155">{topic.title.length > 13 ? `${topic.title.slice(0, 13)}…` : topic.title}</text>}
              <title>{topic.title} · {topic.document_count} {zh ? "份原件" : "sources"} · {topic.evidence_count} {zh ? "条证据" : "evidence"}</title>
            </g>;
          })}
        </g>
      </svg>
    </div>
    <aside className="rounded border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
      <h2 className="text-sm font-semibold">{zh ? "图谱条目" : "Graph topics"} <span className="font-normal text-slate-500">{topics.length}/{structure.topics.length}</span></h2>
      <p className="mt-1 text-xs text-slate-500">{zh ? "点击节点或条目，查看页面和证据。" : "Select a node to read its page and evidence."}</p>
      {activeTopic && <div className="mt-4 rounded border border-violet-200 bg-violet-50 p-3 dark:border-violet-900 dark:bg-violet-950/30">
        <h3 className="text-sm font-semibold text-violet-900 dark:text-violet-200">{activeTopic.title}</h3>
        <p className="mt-1 text-xs text-violet-700 dark:text-violet-300">{zh ? `${relatedTopics.length} 个关联条目（同一原件提供证据）` : `${relatedTopics.length} related topics (shared source evidence)`}</p>
        <button type="button" onClick={() => onReadPage(activeTopic.page_id)} className="mt-2 text-xs font-medium text-blue-700 hover:underline dark:text-blue-300">{zh ? "阅读 Wiki 页面与原文证据" : "Read Wiki page and evidence"}</button>
        {relatedTopics.length > 0 && <div className="mt-3 max-h-36 space-y-1 overflow-y-auto border-t border-violet-200 pt-2 dark:border-violet-900">{relatedTopics.map(([id, count]) => {
          const topic = topics.find((item) => item.page_id === id);
          return topic && <button key={id} type="button" onClick={() => onSelect(id)} className="flex w-full items-center justify-between gap-2 rounded px-1 py-1 text-left text-xs hover:bg-violet-100 dark:hover:bg-violet-900/40"><span className="truncate">{topic.title}</span><span className="shrink-0 text-violet-600">{count}</span></button>;
        })}</div>}
      </div>}
      <label className="mt-4 flex items-center gap-2 rounded border border-slate-200 px-2 py-1.5 text-slate-500 dark:border-slate-600"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={zh ? "搜索条目" : "Search topics"} className="min-w-0 flex-1 bg-transparent text-sm outline-none" /></label>
      <label className="mt-3 block text-xs text-slate-500">{zh ? "最少证据数" : "Minimum evidence"}<select value={minimumEvidence} onChange={(event) => setMinimumEvidence(Number(event.target.value))} className="mt-1 w-full rounded border border-slate-200 bg-white p-1.5 text-sm dark:border-slate-600 dark:bg-slate-800"><option value={1}>1+</option><option value={2}>2+</option><option value={3}>3+</option></select></label>
      <div className="mt-4 max-h-[29rem] space-y-1 overflow-y-auto">
        {topics.map((topic) => <button key={topic.page_id} type="button" onClick={() => onSelect(topic.page_id)} onMouseEnter={() => setHoveredId(topic.page_id)} onMouseLeave={() => setHoveredId("")} className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-700">
          <Network size={14} className={topic.conflict_count ? "shrink-0 text-amber-600" : "shrink-0 text-teal-600"} /><span className="min-w-0 flex-1 truncate">{topic.title}</span><span className="text-xs text-slate-400">{topic.evidence_count}</span>
        </button>)}
        {!topics.length && <p className="py-4 text-sm text-slate-500">{zh ? "没有匹配的证据条目。" : "No matching evidence-backed topics."}</p>}
      </div>
      <div className="mt-4 border-t border-slate-200 pt-3 text-xs text-slate-500 dark:border-slate-700"><FileText size={13} className="mr-1 inline" />{structure.documents.length} {zh ? "份原件" : "source files"} · {structure.edges.length} {zh ? "条证据连接" : "evidence links"}</div>
    </aside>
  </div>;
}
