'use client';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Bookmark, Check, Plus } from 'lucide-react';
import { api, errorText } from '@/lib/knowhub';
import { useKnowhub } from '@/context/KnowhubContext';
import { ErrorBox, Loading, Modal } from './UI';

type Kind = 'bookmark' | 'read' | 'follow';
type Personal = Record<Kind, string[]>;
type Context = { state: Personal; ready: boolean; busy: Set<string>; change: (kind: Kind, id: string, enabled: boolean) => Promise<void> };
const PersonalContext = createContext<Context | null>(null);
export const usePersonal = () => useContext(PersonalContext)!;
const empty: Personal = { bookmark: [], read: [], follow: [] };

export function PersonalProvider({ industry, children }: { industry: string; children: ReactNode }) {
  const [state, setState] = useState<Personal>(empty);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const pending = useRef(new Set<string>());
  const kh = useKnowhub();
  useEffect(() => {
    const refresh = (event: Event) => { if ((event as CustomEvent).detail !== 'reports') setRetry(n => n+1); };
    window.addEventListener('kh-hotspot-refresh', refresh);
    return () => window.removeEventListener('kh-hotspot-refresh', refresh);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setReady(false); setError('');
    api<Personal>(`/hotspot/${encodeURIComponent(industry)}/personal`, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) { setState(value); setReady(true); } })
      .catch(e => { if (!controller.signal.aborted) setError(errorText(e)); });
    return () => controller.abort();
  }, [industry, retry]);
  const change = async (kind: Kind, id: string, enabled: boolean) => {
    const key = `${kind}/${id}`;
    if (!ready || pending.current.has(key)) return;
    pending.current.add(key); setBusy(new Set(pending.current));
    try {
      await api(`/hotspot/${encodeURIComponent(industry)}/personal/${kind}/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ enabled }) });
      setState(old => ({ ...old, [kind]: enabled ? Array.from(new Set([...old[kind], id])) : old[kind].filter(v => v !== id) }));
    } catch (e) { kh.notify(errorText(e)); }
    finally { pending.current.delete(key); setBusy(new Set(pending.current)); }
  };
  return <PersonalContext.Provider value={{ state, ready, busy, change }}>{error && <ErrorBox error={`个人阅读状态未加载：${error}`} retry={() => setRetry(n => n+1)}/>} {children}</PersonalContext.Provider>;
}

export function BookmarkButton({ id }: { id: string }) {
  const p = usePersonal(), saved = p.state.bookmark.includes(id);
  return <button className="kh-intel-bookmark" aria-label={saved ? '取消收藏' : '收藏报道'} aria-pressed={saved} disabled={!p.ready || p.busy.has(`bookmark/${id}`)} onClick={() => void p.change('bookmark', id, !saved)}><Bookmark size={16} fill={saved ? 'currentColor' : 'none'}/><span>{saved ? '已收藏' : '收藏'}</span></button>;
}
export function FollowButton({ slug }: { slug: string }) {
  const p = usePersonal(), saved = p.state.follow.includes(slug);
  return <button aria-pressed={saved} disabled={!p.ready || p.busy.has(`follow/${slug}`)} onClick={() => void p.change('follow', slug, !saved)}>{saved ? <Check size={15}/> : <Plus size={15}/>} {saved ? '已关注' : '关注主题'}</button>;
}
export function ReadButton({ id }: { id: string }) {
  const p = usePersonal(), read = p.state.read.includes(id);
  return <button className="kh-intel-read" aria-pressed={read} disabled={!p.ready || p.busy.has(`read/${id}`)} onClick={() => void p.change('read', id, !read)}>{read ? '标记为未读' : '标记为已读'}</button>;
}
export function MarkRead({ id }: { id: string }) {
  const p = usePersonal(), attempted = useRef(false);
  useEffect(() => {
    if (p.ready && !attempted.current) {
      attempted.current = true;
      if (!p.state.read.includes(id)) void p.change('read', id, true);
    }
  }, [p, id]);
  return null;
}

export function Subscriptions({ industries, onClose, onSaved }: { industries: { key: string; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const [selected, setSelected] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const c = new AbortController(); setError('');
    api<{ subscriptions: string[] }>('/hotspot/preferences', { signal: c.signal }).then(v => setSelected(v.subscriptions)).catch(e => { if (!c.signal.aborted) setError(errorText(e)); });
    return () => c.abort();
  }, [retry]);
  return <Modal title="管理行业订阅" onClose={busy ? () => {} : onClose} dirty={dirty}>
    <p className="kh-muted">选择常用行业，保存后优先展示订阅的行业情报。收藏与主题关注分别保留。</p>
    {error && <ErrorBox error={error} retry={selected === null ? () => setRetry(n => n+1) : undefined}/>}
    {selected === null ? !error && <Loading/> : <form onSubmit={async e => {
      e.preventDefault(); setBusy(true); setError('');
      try { await api('/hotspot/preferences', { method: 'PUT', body: JSON.stringify({ subscriptions: selected }) }); setDirty(false); onSaved(); onClose(); }
      catch (err) { setError(errorText(err)); } finally { setBusy(false); }
    }}><div className="kh-intel-subscriptions">{industries.map(i => <label className="kh-check" key={i.key}><input type="checkbox" checked={selected.includes(i.key)} disabled={busy} onChange={e => { setDirty(true); setSelected(e.target.checked ? [...selected, i.key] : selected.filter(k => k !== i.key)); }}/><span><strong>{i.name} 行业</strong><small>已接入 · 热点、精选动态与知识库归档</small></span></label>)}</div><p className="kh-muted">当前仅展示已接入的行业。订阅用于个人阅读偏好，不会停止后台采集。</p><div className="kh-form-actions"><button type="button" disabled={busy} onClick={onClose}>取消</button><button className="primary" disabled={busy}>{busy ? '正在保存…' : '保存订阅'}</button></div></form>}
  </Modal>;
}
