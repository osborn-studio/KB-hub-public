"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Database, FileText, Folder, RefreshCw } from "lucide-react";
import { apiUrl, getAuthHeaders } from "@/lib/api";
import type { WikiDocument, WikiStructure } from "@/components/wiki/types";

export type ChatSource = { path: string; label: string };
type Collection = { name: string; file_count: number };
type LoadedCollection = Collection & { path: string; structure: WikiStructure };
type Node = { name: string; relative: string; folders: Node[]; documents: WikiDocument[] };

function makeTree(structure: WikiStructure): Node {
  const root: Node = { name: "", relative: "", folders: [], documents: [] };
  const ensure = (parts: string[]) => {
    let node = root;
    for (const part of parts) {
      let child = node.folders.find((item) => item.name === part);
      if (!child) {
        child = { name: part, relative: [...(node.relative ? [node.relative] : []), part].join("/"), folders: [], documents: [] };
        node.folders.push(child);
      }
      node = child;
    }
    return node;
  };
  for (const path of structure.folders) ensure(path.replace(/\\/g, "/").split("/").filter(Boolean));
  for (const document of structure.documents) {
    const parts = document.path.replace(/\\/g, "/").split("/").filter(Boolean);
    ensure(parts.slice(0, -1)).documents.push(document);
  }
  const sort = (node: Node) => {
    node.folders.sort((a, b) => a.name.localeCompare(b.name, "zh"));
    node.documents.sort((a, b) => a.title.localeCompare(b.title, "zh"));
    node.folders.forEach(sort);
  };
  sort(root);
  return root;
}

function sourcePath(root: string, relative: string) {
  return relative ? `${root.replace(/[\\/]+$/, "")}/${relative.replace(/\\/g, "/")}` : root;
}

export default function ChatSourceTree({ selectedPath, onSelect, refreshKey = 0, compact = false, zh = false }: {
  selectedPath: string;
  onSelect: (source: ChatSource) => void;
  refreshKey?: number;
  compact?: boolean;
  zh?: boolean;
}) {
  const [collections, setCollections] = useState<LoadedCollection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(true);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(apiUrl("/api/v1/files/collections"), { headers: getAuthHeaders() });
        if (!response.ok) throw new Error(zh ? "无法读取已上传资料。" : "Could not load uploaded files.");
        const result = await response.json();
        if (!result.success || !Array.isArray(result.data)) throw new Error(zh ? "无法读取已上传资料。" : "Could not load uploaded files.");
        const loaded = await Promise.all((result.data as Collection[]).map(async (collection) => {
          const encoded = encodeURIComponent(collection.name);
          const [structureResponse, pathResponse] = await Promise.all([
            fetch(apiUrl(`/api/v1/wiki/structure?collection=${encoded}`), { headers: getAuthHeaders() }),
            fetch(apiUrl(`/api/v1/files/collections/${encoded}/path`), { headers: getAuthHeaders() }),
          ]);
          if (!structureResponse.ok || !pathResponse.ok) throw new Error(zh ? `无法读取 ${collection.name} 的目录。` : `Could not load ${collection.name}.`);
          const [structure, path] = await Promise.all([structureResponse.json(), pathResponse.json()]);
          if (!structure.success || !path.success) throw new Error(zh ? `无法读取 ${collection.name} 的目录。` : `Could not load ${collection.name}.`);
          return { ...collection, path: String(path.data.path), structure: structure.data as WikiStructure };
        }));
        if (active) setCollections(loaded);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [refreshKey, reload, zh]);

  const trees = useMemo(() => collections.map((collection) => ({ collection, root: makeTree(collection.structure) }))
    .sort((a, b) => {
      const contains = (path: string) => selectedPath.replace(/\\/g, "/").toLocaleLowerCase().startsWith(`${path.replace(/\\/g, "/").replace(/\/+$/, "")}/`.toLocaleLowerCase()) || selectedPath.replace(/\\/g, "/").toLocaleLowerCase() === path.replace(/\\/g, "/").toLocaleLowerCase();
      const activeA = selectedPath && contains(a.collection.path) ? 1 : 0;
      const activeB = selectedPath && contains(b.collection.path) ? 1 : 0;
      return activeB - activeA || a.collection.name.localeCompare(b.collection.name, "zh");
    }), [collections, selectedPath]);
  const same = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "").toLocaleLowerCase() === selectedPath.replace(/\\/g, "/").replace(/\/+$/, "").toLocaleLowerCase();
  const toggle = (key: string) => setCollapsed((before) => {
    const next = new Set(before);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const rowClass = (path: string) => `flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${same(path) ? "bg-blue-100 font-semibold text-blue-800 dark:bg-blue-900/50 dark:text-blue-200" : "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700"}`;

  const renderFolder = (collection: LoadedCollection, node: Node, depth: number): React.ReactNode => {
    const path = sourcePath(collection.path, node.relative);
    const key = `${collection.name}/${node.relative}`;
    return <div key={key}>
      {node.relative && <div className="flex items-center gap-1" style={{ paddingLeft: depth * 14 }}>
        <button type="button" aria-label={`${collapsed.has(key) ? (zh ? "展开" : "Expand") : (zh ? "收起" : "Collapse")} ${node.name}`} aria-expanded={!collapsed.has(key)} onClick={() => toggle(key)} className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700">
          {collapsed.has(key) ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
        </button>
        <button type="button" aria-label={`${zh ? "询问文件夹" : "Ask folder"} ${node.name}`} aria-pressed={same(path)} onClick={() => onSelect({ path, label: `${collection.name} / ${node.relative}` })} className={rowClass(path)}>
          <Folder size={15} className="shrink-0 text-amber-600" /><span className="truncate">{node.name}</span>
        </button>
      </div>}
      {!collapsed.has(key) && <div>
        {node.folders.map((folder) => renderFolder(collection, folder, depth + 1))}
        {node.documents.map((document) => {
          const filePath = sourcePath(collection.path, document.path);
          return <button key={document.page_id} type="button" aria-label={`${zh ? "询问文件" : "Ask file"} ${document.title}`} aria-pressed={same(filePath)} onClick={() => onSelect({ path: filePath, label: `${collection.name} / ${document.path.replace(/\\/g, "/")}` })} style={{ marginLeft: (depth + 1) * 14 + 20, width: `calc(100% - ${(depth + 1) * 14 + 20}px)` }} className={`${rowClass(filePath)} mb-0.5`}>
            <FileText size={15} className="shrink-0 text-blue-600" /><span className="truncate">{document.title}</span>
          </button>;
        })}
      </div>}
    </div>;
  };

  return <section aria-label={zh ? "已上传资料目录" : "Uploaded files"} className="rounded-xl border border-slate-200 bg-white/90 dark:border-slate-700 dark:bg-slate-800/80">
    <div className="flex items-center gap-2 px-3 py-2">
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium text-slate-700 dark:text-slate-200">
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}<Database size={16} className="text-blue-600" />{zh ? "已上传资料" : "Uploaded files"}
        <span className="text-xs font-normal text-slate-500">{collections.reduce((sum, item) => sum + item.structure.documents.length, 0)}</span>
      </button>
      <button type="button" aria-label={zh ? "刷新已上传资料" : "Refresh uploaded files"} onClick={() => setReload((value) => value + 1)} className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700"><RefreshCw size={15} /></button>
    </div>
    {open && <div className={`${compact ? "max-h-36" : "max-h-56"} overflow-y-auto border-t border-slate-100 px-2 py-2 dark:border-slate-700`}>
      {loading && <p className="px-2 py-2 text-sm text-slate-500">{zh ? "正在读取目录…" : "Loading files…"}</p>}
      {error && <p role="alert" className="px-2 py-2 text-sm text-red-600">{error}</p>}
      {!loading && !error && trees.length === 0 && <p className="px-2 py-2 text-sm text-slate-500">{zh ? "还没有上传文件。可从上方文件入口上传。" : "No uploaded files yet. Use the file menu to upload."}</p>}
      {!loading && !error && trees.map(({ collection, root }) => <div key={collection.name} className="mb-1">
        <div className="flex items-center gap-1">
          <button type="button" aria-label={`${collapsed.has(collection.name) ? (zh ? "展开" : "Expand") : (zh ? "收起" : "Collapse")} ${collection.name}`} aria-expanded={!collapsed.has(collection.name)} onClick={() => toggle(collection.name)} className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700">
            {collapsed.has(collection.name) ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
          </button>
          <button type="button" aria-label={`${zh ? "询问知识库" : "Ask collection"} ${collection.name}`} aria-pressed={same(collection.path)} onClick={() => onSelect({ path: collection.path, label: `${collection.name} / ${zh ? "全部文件" : "All files"}` })} className={rowClass(collection.path)}>
            <Database size={15} className="shrink-0 text-blue-600" /><span className="truncate">{collection.name}</span><span className="ml-auto text-xs font-normal text-slate-400">{collection.structure.documents.length}</span>
          </button>
        </div>
        {!collapsed.has(collection.name) && renderFolder(collection, root, 0)}
      </div>)}
    </div>}
  </section>;
}
