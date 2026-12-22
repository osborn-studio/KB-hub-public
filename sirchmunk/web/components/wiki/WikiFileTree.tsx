"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FileText, Folder, FolderPlus, MessageSquare, Network, Search, Trash2 } from "lucide-react";
import type { WikiDocument, WikiStructure, WikiTopic } from "./types";

type FolderNode = { name: string; key: string; folders: FolderNode[]; documents: WikiDocument[] };

function makeTree(documents: WikiDocument[], paths: string[]): FolderNode {
  const root: FolderNode = { name: "", key: "", folders: [], documents: [] };
  const ensureFolder = (parts: string[]) => {
    let folder = root;
    for (const part of parts) {
      let child = folder.folders.find((item) => item.name === part);
      if (!child) {
        child = { name: part, key: `${folder.key}/${part}`, folders: [], documents: [] };
        folder.folders.push(child);
      }
      folder = child;
    }
    return folder;
  };
  for (const path of paths) ensureFolder(path.replace(/\\/g, "/").split("/").filter(Boolean));
  for (const document of documents) {
    const parts = document.path.replace(/\\/g, "/").split("/").filter(Boolean);
    const folder = ensureFolder(parts.slice(0, -1));
    folder.documents.push(document);
  }
  const sort = (folder: FolderNode) => {
    folder.folders.sort((a, b) => a.name.localeCompare(b.name, "zh"));
    folder.documents.sort((a, b) => a.title.localeCompare(b.title, "zh"));
    folder.folders.forEach(sort);
  };
  sort(root);
  return root;
}

type Props = {
  structure: WikiStructure;
  selectedId: string;
  selectedFolder: string;
  onSelect: (pageId: string) => void;
  onSelectFolder: (path: string) => void;
  onCreateFolder: (path: string) => Promise<boolean>;
  onAskDocument: (pageId: string) => void;
  onAskFolder: (path: string) => void;
  onDeleteDocument: (document: WikiDocument) => void;
  deletingId: string;
  zh: boolean;
};

export default function WikiFileTree({ structure, selectedId, selectedFolder, onSelect, onSelectFolder, onCreateFolder, onAskDocument, onAskFolder, onDeleteDocument, deletingId, zh }: Props) {
  const [query, setQuery] = useState("");
  const [newFolder, setNewFolder] = useState("");
  const [folderError, setFolderError] = useState("");
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  const [expandedDocuments, setExpandedDocuments] = useState<Set<string>>(new Set());
  const [showAllTopics, setShowAllTopics] = useState<Set<string>>(new Set());
  const topics = useMemo(() => new Map(structure.topics.map((topic) => [topic.page_id, topic])), [structure.topics]);
  const needle = query.trim().toLocaleLowerCase();
  const visibleDocuments = useMemo(() => structure.documents.filter((document) =>
    !needle || document.path.toLocaleLowerCase().includes(needle) ||
    document.topic_ids.some((id) => topics.get(id)?.title.toLocaleLowerCase().includes(needle))),
  [structure.documents, needle, topics]);
  const root = useMemo(() => makeTree(visibleDocuments, needle ? [] : structure.folders || []), [visibleDocuments, structure.folders, needle]);

  const createFolder = async () => {
    const name = newFolder.trim();
    if (!name || name === "." || name === ".." || /[\\/:]/.test(name)) {
      setFolderError(zh ? "请输入不含斜杠或冒号的文件夹名称。" : "Enter a folder name without slashes or colons.");
      return;
    }
    setCreating(true);
    try {
      const created = await onCreateFolder(selectedFolder ? `${selectedFolder}/${name}` : name);
      if (!created) return;
      setNewFolder("");
      setFolderError("");
      setShowCreate(false);
    } finally {
      setCreating(false);
    }
  };

  const toggle = (set: React.Dispatch<React.SetStateAction<Set<string>>>, key: string) =>
    set((before) => { const next = new Set(before); if (next.has(key)) next.delete(key); else next.add(key); return next; });

  const renderDocument = (document: WikiDocument, depth: number) => {
    const related = document.topic_ids.map((id) => topics.get(id)).filter((item): item is WikiTopic => Boolean(item))
      .filter((topic) => !needle || document.path.toLocaleLowerCase().includes(needle) || topic.title.toLocaleLowerCase().includes(needle))
      .sort((a, b) => b.evidence_count - a.evidence_count || a.title.localeCompare(b.title, "zh"));
    const expanded = Boolean(needle) || expandedDocuments.has(document.page_id) || document.topic_ids.includes(selectedId);
    const shown = showAllTopics.has(document.page_id) || needle ? related : related.slice(0, 12);
    return <div key={document.page_id}>
      <div className="flex items-center gap-1" style={{ paddingLeft: depth * 12 }}>
        <button type="button" aria-label={expanded ? "Collapse file" : "Expand file"} aria-expanded={expanded}
          onClick={() => toggle(setExpandedDocuments, document.page_id)} className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700">
          {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </button>
        <button type="button" onClick={() => onSelect(document.page_id)}
          className={`min-w-0 flex-1 rounded px-2 py-2 text-left ${selectedId === document.page_id ? "bg-blue-50 text-blue-800 dark:bg-blue-950/50 dark:text-blue-200" : "hover:bg-slate-50 dark:hover:bg-slate-700"}`}>
          <span className="flex items-center gap-2 text-sm font-medium"><FileText size={16} className="shrink-0 text-blue-600" /><span className="truncate" title={document.path}>{document.title}</span></span>
          <span className="ml-6 block text-xs text-slate-500">{new Date(document.uploaded_at * 1000).toLocaleDateString(zh ? "zh-CN" : "en-US")} · {document.status} · {document.evidence_count} {zh ? "条证据" : "evidence"}</span>
        </button>
        <button type="button" onClick={() => onAskDocument(document.page_id)} title={zh ? "仅问此文件" : "Ask this file"} aria-label={`${zh ? "询问文件" : "Ask file"} ${document.title}`} className="shrink-0 rounded p-1.5 text-blue-700 hover:bg-blue-50 dark:text-blue-300"><MessageSquare size={15} /></button>
        {document.file_id && <button type="button" onClick={() => onDeleteDocument(document)} disabled={Boolean(deletingId)} title={zh ? "删除文件" : "Delete file"} aria-label={`${zh ? "删除文件" : "Delete file"} ${document.title}`} className="shrink-0 rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 dark:hover:bg-red-950/40 dark:hover:text-red-300"><Trash2 size={15} /></button>}
      </div>
      {expanded && <div className="ml-7 border-l border-slate-200 pl-2 dark:border-slate-700" style={{ marginLeft: depth * 12 + 28 }}>
        {document.sections.length > 0 && <details className="px-2 py-1 text-xs text-slate-600 dark:text-slate-400">
          <summary className="cursor-pointer py-1">{zh ? "原文章节" : "Source outline"} · {document.sections.length}</summary>
          <div className="max-h-48 overflow-y-auto pl-3">
            {document.sections.map((section, index) => <div key={`${section.path.join("/")}-${index}`} className="truncate py-1" title={section.path.join(" / ")}>
              {section.path.length > 1 ? section.path.slice(1).join(" / ") : section.path.join(" / ")}
            </div>)}
          </div>
        </details>}
        {related.length > 0 && <div className="px-2 pb-1 pt-2 text-xs font-medium text-slate-500">{zh ? "证据关联条目" : "Evidence-linked topics"} · {related.length}</div>}
        {shown.map((topic) => <button key={topic.page_id} type="button" onClick={() => onSelect(topic.page_id)}
          className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${selectedId === topic.page_id ? "bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-200" : "text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-700"}`}>
          <Network size={13} className={topic.conflict_count ? "shrink-0 text-amber-600" : "shrink-0 text-teal-600"} />
          <span className="min-w-0 flex-1 truncate">{topic.title}</span><span className="text-xs text-slate-400">{topic.evidence_count}</span>
        </button>)}
        {related.length > shown.length && <button type="button" onClick={() => toggle(setShowAllTopics, document.page_id)} className="px-2 py-2 text-xs font-medium text-blue-700 hover:underline dark:text-blue-300">
          {zh ? `展开其余 ${related.length - shown.length} 条` : `Show ${related.length - shown.length} more`}
        </button>}
      </div>}
    </div>;
  };

  const renderFolder = (folder: FolderNode, depth: number): React.ReactNode => <div key={folder.key}>
    {folder.key && <div className={`flex items-center rounded ${selectedFolder === folder.key.slice(1) ? "bg-blue-50 dark:bg-blue-950/50" : ""}`} style={{ paddingLeft: depth * 12 }}>
      <button type="button" onClick={() => toggle(setCollapsedFolders, folder.key)} aria-label={collapsedFolders.has(folder.key) ? "Expand folder" : "Collapse folder"} aria-expanded={!collapsedFolders.has(folder.key)} className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700">
        {collapsedFolders.has(folder.key) ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
      </button>
      <button type="button" onClick={() => onSelectFolder(folder.key.slice(1))} className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-700">
        <Folder size={16} className="shrink-0 text-amber-600" /><span className="truncate">{folder.name}</span>
      </button>
      <button type="button" onClick={() => onAskFolder(folder.key.slice(1))} title={zh ? "询问整个文件夹" : "Ask this folder"} aria-label={`${zh ? "询问文件夹" : "Ask folder"} ${folder.name}`} className="shrink-0 rounded p-1.5 text-blue-700 hover:bg-blue-50 dark:text-blue-300"><MessageSquare size={15} /></button>
    </div>}
    {!collapsedFolders.has(folder.key) && <div>{folder.folders.map((child) => renderFolder(child, depth + 1))}{folder.documents.map((document) => renderDocument(document, depth))}</div>}
  </div>;

  return <aside className="min-h-[32rem] rounded border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-800/70">
    <div className="flex items-start justify-between gap-2 px-2 pb-3"><div><h2 className="text-sm font-semibold">{zh ? "目录导航" : "File navigation"}</h2>
      <p className="mt-1 text-xs text-slate-500">{structure.documents.length} {zh ? "份历史文件" : "uploaded files"} · {structure.topics.length} {zh ? "个条目" : "topics"}</p></div>
      <button type="button" onClick={() => setShowCreate((value) => !value)} aria-label={zh ? "新建文件夹" : "Create folder"} className="rounded p-1.5 text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-slate-700"><FolderPlus size={18} /></button></div>
    {showCreate && <div className="mb-3 rounded border border-blue-200 bg-blue-50 p-2 dark:border-blue-900 dark:bg-blue-950/30">
      <p className="mb-2 truncate text-xs text-slate-600 dark:text-slate-300">{zh ? "创建位置" : "Create in"}: {selectedFolder || (zh ? "根目录" : "Root")}</p>
      <form onSubmit={(event) => { event.preventDefault(); void createFolder(); }} className="flex gap-1"><input value={newFolder} onChange={(event) => setNewFolder(event.target.value)} maxLength={128} placeholder={zh ? "文件夹名称" : "Folder name"} className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-800" /><button type="submit" disabled={creating || !newFolder.trim()} className="rounded bg-blue-600 px-2 text-xs font-medium text-white disabled:opacity-50">{zh ? "创建" : "Create"}</button></form>
      {folderError && <p role="alert" className="mt-2 text-xs text-red-700">{folderError}</p>}
    </div>}
    <div className="mb-2 flex items-center"><button type="button" onClick={() => onSelectFolder("")} className={`min-w-0 flex-1 rounded px-2 py-1.5 text-left text-xs ${!selectedFolder ? "bg-slate-100 font-medium dark:bg-slate-700" : "text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-700"}`}>{zh ? "全部文件" : "All files"}</button><button type="button" onClick={() => onAskFolder("")} title={zh ? "询问全部文件" : "Ask all files"} aria-label={zh ? "询问全部文件" : "Ask all files"} className="rounded p-1.5 text-blue-700 hover:bg-blue-50 dark:text-blue-300"><MessageSquare size={15} /></button></div>
    <label className="mb-3 flex items-center gap-2 rounded border border-slate-200 px-2 py-1.5 text-slate-500 dark:border-slate-600">
      <Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={zh ? "查找文件或条目" : "Find a file or topic"} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
    </label>
    {(visibleDocuments.length || root.folders.length) ? renderFolder(root, 0) : <p className="px-2 py-4 text-sm text-slate-500">{needle ? (zh ? "没有匹配的文件或条目。" : "No matching files or topics.") : (zh ? "新建文件夹，或上传文件开始组织资料。" : "Create a folder or upload files to start organizing sources.")}</p>}
  </aside>;
}
