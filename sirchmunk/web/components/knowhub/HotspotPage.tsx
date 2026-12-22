'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowUpRight, BookmarkPlus, Flame, RefreshCw, Search, SlidersHorizontal, FileText, Bell, Library, Copy } from 'lucide-react';
import { api, post, date, errorText, useQuery, useResource, Source } from '@/lib/knowhub';
import { useKnowhub } from '@/context/KnowhubContext';
import { Badge, Empty, ErrorBox, Loading, Markdown, Modal, Title } from './UI';
import LanguageContent from './LanguageContent';
import { PersonalProvider, usePersonal, BookmarkButton, FollowButton, ReadButton, MarkRead, Subscriptions } from './HotspotPersonal';
import './HotspotPage.css';
import { NativeBriefs, EditorialDesk, ArticleResearch } from './HotspotEditorial';

type Industry = { key: string; name: string; library: string; categories?: Record<string, string>; features?: { native_briefs?: boolean; editorial?: boolean; reading?: boolean } };
type Topic = { slug: string; name: string; definition?: string; total?: number; recent?: number; group?: string };
type Item = { id: string; title: string; originalTitle?: string; summary?: string; reason?: string; score?: number; category?: string; tags?: string[]; source: { name: string; firstParty?: boolean }; publishedAt?: string; timelineAt?: string; discoveredAt?: string; selected?: boolean; links?: { original: string }; topics?: Topic[]; relatedStories?: { publicId: string; title: string }[]; readingMode?: string; bodyText?: string; hasTranslation?: boolean; bodyLanguage?: string; bodyComplete?: boolean; sameEvent?: { id: string; title: string }; group?: { factId: string; additionalSourceCount: number } };
type Hot = { rank: number; story: { publicId: string; title: string }; heat: number; trend: string; trendPct?: number | null; spark?: (number | null)[]; sourceCount: number; participantCount: number; sourceNames: string[]; summary?: string; latest?: string };
type Story = { publicId: string; title: string; digest?: string; summary?: string; excerpt?: { text: string; sourceName: string }; latest?: string; sourceCount: number; reportCount: number; topics: Topic[]; timeline: Item[]; officialReports: Item[]; heat: { hour: string; heat: number }[]; whyHot: { participants48h: number; newParticipants6h: number; recentReports24h: number; observationComplete: boolean }; related: { publicId: string; title: string }[] };
type Feed = { cards?: { key: string; item: Item; group?: { factId: string; additionalSourceCount: number } }[]; items?: Item[]; entries?: Hot[]; topics?: Topic[]; groups?: { key: string; name: string }[]; nextCursor?: string; page?: number; pageCount?: number; total?: number; topic?: Topic };
type Report = Source;
type CollectionSummary = { collectionEnabled: boolean; modelsEnabled: boolean; workerAlive: boolean; sourceCount: number; failingSources: number; lastSuccessAt: string | null; lastAttemptAt: string | null };
const legacyAiCategories: Record<string, string> = { 'ai-models': '模型', 'ai-products': '产品', industry: '行业', paper: '论文', tip: '教程', opinion: '观点' };
function categoriesFor(industry: Industry): Record<string, string> { return industry.categories || (industry.key === 'AI' ? legacyAiCategories : {}); }
const trendLabels: Record<string, string> = { up: '上升', down: '回落', flat: '平稳', new: '新上榜', unknown: '趋势积累中' };
const READ_TIMEOUT_MS = 25000;
const HOTSPOT_REFRESH_MS = 60_000;
function integratedLink(industry: string, tab: string) {
  const configured = process.env.NEXT_PUBLIC_KNOWHUB_INTEGRATED_URL;
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (typeof window !== 'undefined' && url.origin === window.location.origin)) return null;
    url.pathname = '/hotspot'; url.search = ''; url.hash = '';
    url.searchParams.set('industry', industry); url.searchParams.set('tab', tab);
    return url.toString();
  } catch { return null; }
}

// Abort old reads; never render a previous article under a newly selected title.
function useRead<T>(path: string | null, refreshMs = 0) {
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ path: string | null; data?: T; error?: string; loading: boolean }>({ path: null, loading: false });
  useEffect(() => { const refresh = (event: Event) => { if ((event as CustomEvent).detail !== 'reports' || path?.includes('/reports')) setTick(n => n + 1); }; window.addEventListener('kh-hotspot-refresh', refresh); return () => window.removeEventListener('kh-hotspot-refresh', refresh); }, [path]);
  useEffect(() => {
    if (!path || !refreshMs) return;
    const refresh = () => { if (document.visibilityState === 'visible') setTick(n => n + 1); };
    const timer = window.setInterval(refresh, refreshMs);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [path, refreshMs]);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = path ? window.setTimeout(() => {
      controller.abort();
      setState({ path, error: '读取超时，请重试。若持续失败，请在采编工作台检查服务状态。', loading: false });
    }, READ_TIMEOUT_MS) : undefined;
    setState(old => ({ path, data: old.path === path ? old.data : undefined, loading: !!path }));
    if (path) api<T>(path, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setState({ path, data, loading: false });
    }).catch(error => { if (!controller.signal.aborted) setState({ path, error: errorText(error), loading: false }); }).finally(() => window.clearTimeout(timeout));
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [path, tick]);
  return { ...(state.path === path ? state : { data: undefined, error: undefined, loading: !!path }), reload: () => setTick(n => n + 1) };
}
function navigate(href: string) { const before = new URLSearchParams(window.location.search); window.history.pushState(null, '', href); window.dispatchEvent(new PopStateEvent('popstate')); if (!before.has('item') && !new URL(href, window.location.origin).searchParams.has('item')) window.scrollTo({ top: 0 }); }
function CollectionStatus({ industry }: { industry: Industry }) {
  const result = useRead<CollectionSummary>(industry.key === 'AI' ? null : `/hotspot/${encodeURIComponent(industry.key)}/collection`, HOTSPOT_REFRESH_MS);
  if (industry.key === 'AI' || (result.loading && !result.data)) return null;
  if (result.error || !result.data) return <p className="kh-intel-filter-note">采集状态暂不可用；请以报道的来源和发布时间为准。</p>;
  const value = result.data;
  const formatted = (at: string | null) => at ? new Date(at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : null;
  const stale = value.lastSuccessAt && Date.now() - new Date(value.lastSuccessAt).getTime() > 2 * 60 * 60 * 1000;
  const state = !value.collectionEnabled ? '采集已暂停' : !value.workerAlive ? '采集服务暂不可用' : !value.modelsEnabled ? '模型分析已暂停' : value.failingSources ? `${value.failingSources} 个信源异常` : stale ? '最近采集延迟' : value.lastSuccessAt ? '自动采集运行中' : '等待首次采集';
  return <p className="kh-intel-filter-note">{state} · {value.sourceCount} 个信源 · {value.lastSuccessAt ? `最近成功采集 ${formatted(value.lastSuccessAt)}` : value.lastAttemptAt ? `最近尝试 ${formatted(value.lastAttemptAt)}` : '暂无采集记录'}。报道时间以原文为准。</p>;
}
function LocalLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return <a className={className} href={href} onClick={e => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) { e.preventDefault(); navigate(href); } }}>{children}</a>;
}
type Href = (values: Record<string, string | null>) => string;
function Tags({ item, href }: { item: { tags?: string[]; topics?: Topic[] }; href: Href }) {
  return <div className="kh-intel-tags">{item.tags?.map(tag => <LocalLink key={tag} href={href({ tab: 'all', tag, item: null, story: null, topic: null, page: null, cursor: null })}>#{tag}</LocalLink>)}{item.topics?.map(topic => <LocalLink key={topic.slug} href={href({ topic: topic.slug, tab: 'topics', item: null, story: null, page: null })}>{topic.name} →</LocalLink>)}</div>;
}
function ItemCard({ item, industry, href }: { item: Item; industry: Industry; href: Href }) {
  const personal = usePersonal();
  return <article className={`kh-intel-card ${personal.state.read.includes(item.id) ? 'is-read' : ''}`}>
    <div className="kh-intel-meta"><span>{item.source.name}</span><span>{categoriesFor(industry)[item.category || ''] || item.category}</span><time>{date(item.publishedAt || item.timelineAt)}</time>{item.selected && <span className="kh-intel-selected">{industry.key === 'AI' ? 'AI 精选' : '精选'}</span>}{item.score != null && <span>评分 {item.score}</span>}</div>
    <h3><LocalLink href={href({ item: item.id, story: null })}>{item.title}<ArrowUpRight size={17}/></LocalLink></h3>
    {item.summary && <p className="kh-intel-summary">{item.summary}</p>}
    {item.reason && <div className="kh-intel-reason"><strong>为什么值得关注</strong><p>{item.reason}</p></div>}
    <Tags item={item} href={href}/><footer className="kh-intel-card-actions"><ReadButton id={item.id}/><BookmarkButton id={item.id}/><LocalLink href={href({ item: item.id, story: null })}>阅读详情 <ArrowUpRight size={14}/></LocalLink></footer>
  </article>;
}
function Archive({ industry, item }: { industry: Industry; item: Item }) {
  const kh = useKnowhub();
  const library = kh.libraries.find(l => l.name === industry.library);
  const [saved, setSaved] = useState<Source | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [poll, setPoll] = useState(5000);
  const status = useResource<Source>(saved ? `/sources/${saved.id}` : null, poll);
  useEffect(() => { if (status.data?.wiki_status === 'success' || status.data?.job_status === 'failed') setPoll(0); }, [status.data?.wiki_status, status.data?.job_status]);
  const source = status.data || saved;
  return <section id="article-archive" className="kh-intel-archive">
    <h3>沉淀到知识库</h3><p>将摘要、已生成的 AI 精读、标签、来源链接与可用正文保存到「{industry.library}」，自动生成 Wiki，支持带引用的问答。</p>
    {!saved ? <button className="primary" disabled={busy || !library?.permissions?.upload} onClick={async () => {
      setBusy(true); setError('');
      try { setSaved(await post<Source>(`/hotspot/${encodeURIComponent(industry.key)}/archive/${encodeURIComponent(item.id)}`)); window.dispatchEvent(new CustomEvent('kh-hotspot-refresh', { detail: 'reports' })); }
      catch (e) { setError(errorText(e)); } finally { setBusy(false); }
    }}><BookmarkPlus size={16}/>{busy ? '正在归档…' : '归档到知识库'}</button> : <div role="status"><strong>已保存到知识库</strong><p>{source?.wiki_status === 'success' ? '资料已就绪，可以开始阅读和提问。' : source?.job_status === 'failed' ? '文件已保存，处理失败。请进入知识库 查看原因并重试。' : '原件已保存，正在解析资料…'}</p><div className="kh-intel-actions"><Link href={`/library?source=${saved.id}`}>查看资料 →</Link><Link href={`/?library=${saved.library_id}&source=${saved.id}`}>围绕本文提问 →</Link></div></div>}
    {!saved && !library?.permissions?.upload && <small>当前账号没有目标库上传权限，请联系管理员授权。</small>}
    {error && <ErrorBox error={error}/>} {status.error && <ErrorBox error={status.error} retry={status.reload}/>}
  </section>;
}
function RelatedReports({ industry, item, href }: { industry: Industry; item: Item; href: Href }) {
  const reports = useRead<{ reports: (Item & { originalUrl: string })[] }>(item.group && item.group.additionalSourceCount > 0 ? `/hotspot/${encodeURIComponent(industry.key)}/view/groups/${encodeURIComponent(item.group.factId)}/reports` : null);
  return <>{item.sameEvent && <section className="kh-intel-reason"><h2>同一新闻的精选报道</h2><LocalLink href={href({ item: item.sameEvent.id, story: null })}>{item.sameEvent.title} →</LocalLink><p>本报道作为补充来源，推荐理由请查看精选版本。</p></section>}{reports.loading ? <Loading text="正在读取同事件报道…"/> : reports.error ? <ErrorBox error={reports.error} retry={reports.reload}/> : !!reports.data?.reports.length && <section><h2>交叉阅读 · 其他来源</h2>{reports.data.reports.filter(r => r.id !== item.id).map(r => <ItemCard key={r.id} item={r} industry={industry} href={href}/>)}</section>}</>;
}
function ArticleDetail({ industry, id, href }: { industry: Industry; id: string; href: Href }) {
  const [original, setOriginal] = useState(false);
  const kh = useKnowhub();
  const item = useRead<Item>(`/hotspot/${encodeURIComponent(industry.key)}/view/items/${encodeURIComponent(id)}${original ? '/original' : ''}`);
  if (item.loading) return <Loading text="正在读取报道详情…"/>;
  if (item.error) return <ErrorBox error={item.error} retry={item.reload}/>;
  if (!item.data) return null;
  const a = item.data;
  return <div className="kh-intel-detail-grid"><MarkRead key={a.id} id={a.id}/><article className="kh-intel-paper">
    <div className="kh-intel-eyebrow">报道详情 · {categoriesFor(industry)[a.category || ''] || a.category || '行业动态'}</div><h1>{a.title}</h1>
    {a.originalTitle && a.originalTitle !== a.title && <p className="kh-intel-original-title">{a.originalTitle}</p>}
    <div className="kh-intel-meta"><span>{a.source.name}</span><time>{date(a.publishedAt || a.discoveredAt)}</time>{a.score != null && <span>{industry.key === 'AI' ? 'AI 评分' : '评分'} {a.score}</span>}{a.selected && <span className="kh-intel-selected">精选</span>}</div>
    <Tags item={a} href={href}/>
    <div className="kh-intel-actions"><BookmarkButton id={a.id}/><button onClick={async () => { try { await navigator.clipboard.writeText(`${a.title}\n${a.summary || ''}\n${a.links?.original || ''}`); kh.notify('已复制标题、摘要与来源链接'); } catch { kh.notify('复制失败，请使用来源链接复制'); } }}><Copy size={15}/>复制摘要</button>{a.links?.original ? <a className="kh-intel-original" href={a.links.original} target="_blank" rel="noopener noreferrer">打开来源原文 <ArrowUpRight size={16}/></a> : <span>来源未提供有效原文链接</span>}{a.hasTranslation && <button onClick={() => setOriginal(v => !v)}>{original ? '阅读中文译文' : '阅读原语言正文'}</button>}</div>
    {industry.features?.reading && a.readingMode!=='summary-only' && <div className="kh-intel-actions"><button onClick={()=>document.getElementById('ai-reading')?.scrollIntoView({behavior:'smooth',block:'start'})}>查看 / 生成 AI 精读 ↓</button><button onClick={()=>document.getElementById('article-archive')?.scrollIntoView({behavior:'smooth',block:'start'})}>知识库归档 ↓</button></div>}
    <CollectedBody industry={industry} item={a} original={original}/>
    <section><h2>{industry.key === 'AI' ? 'AI 内容摘要' : '内容摘要'}</h2>{a.summary ? <LanguageContent contentRef={{kind:'hotspot_article',id:a.id,scope:'summary',context:{industry:industry.key}}} text={a.summary} label="报道摘要"/> : <p>该报道尚无摘要，请查看来源原文。</p>}</section>
    {a.reason && <section className="kh-intel-reason"><h2>推荐理由</h2><Markdown>{a.reason}</Markdown></section>}
  {industry.features?.reading && a.readingMode !== 'summary-only' && <ArticleResearch industry={industry.key} id={a.id}/>}<RelatedReports industry={industry} item={a} href={href}/></article><aside><Archive key={a.id} industry={industry} item={a}/>{!!a.relatedStories?.length && <section className="kh-intel-side"><h3>所属事件</h3>{a.relatedStories.map(s => <LocalLink key={s.publicId} href={href({ story: s.publicId, item: null })}>{s.title} →</LocalLink>)}</section>}<p className="kh-intel-footnote">摘要、分类与推荐理由由 AI 分析生成。原文入口保留来源出处，研究结论请结合原始资料核实。</p></aside></div>;
}
type Material = { id: string; bodyText: string; paragraphs?: string[]; blocks?: {text:string;kind:string}[]; status: string; materialChars: number; language: string; sourceUrl: string; references: { title: string; url: string }[] };
function CollectedBody({ industry, item, original }: { industry: Industry; item: Item; original: boolean }) {
  const material = useRead<Material>(industry.features?.reading && item.readingMode !== 'summary-only' && !item.bodyText ? `/hotspot/${encodeURIComponent(industry.key)}/material/${encodeURIComponent(item.id)}` : null);
  const text = item.bodyText || material.data?.bodyText;
  const references = material.data?.references || [];
  return <section className="kh-intel-collected"><h2>报道正文</h2>
    {material.loading ? <Loading text="正在读取采集正文…"/> : material.error ? <ErrorBox error={material.error} retry={material.reload}/> : text ? <>
      <p className="kh-intel-meta">来源：{item.source.name} · {text.length.toLocaleString()} 字符 · {material.data ? '采集原文，保留原始语言' : item.bodyLanguage === 'zh' ? '中文正文' : '来源正文'}</p>
      {item.category === 'paper' && <p className="kh-intel-notice">下方为来源网页的研究报道正文。若来源为论文介绍，介绍正文不等同于论文 PDF 全文；有论文链接时，可展开查看。</p>}
      {!!references.length && <details className="kh-intel-paper-links"><summary>论文与 PDF 原文链接（{references.length}）</summary>{references.filter(r => /^https?:\/\//i.test(r.url)).map(r => <p key={r.url}><a href={r.url} target="_blank" rel="noopener noreferrer">{r.title} ↗</a></p>)}</details>}
      <LanguageContent contentRef={{kind:'hotspot_article',id:item.id,scope:'body',context:{industry:industry.key,...(original?{variant:'original'}:{})}}} text={!item.bodyText && material.data?.paragraphs?.length ? material.data.paragraphs.join('\n\n') : text} label="报道正文">
        {({actions,renderText})=><><div className="kh-language-bar">{actions}</div>
          <div className="kh-intel-body">{!item.bodyText && material.data?.paragraphs?.length ? material.data.paragraphs.map((p,i) => {
            const kind=material.data?.blocks?.[i]?.text===p?material.data.blocks[i].kind:'p';
            return /^h[1-6]$/.test(kind)?<h3 key={i}>{renderText(p)}</h3>:kind==='blockquote'?<blockquote key={i}>{renderText(p)}</blockquote>:kind==='pre'?<pre key={i}>{p}</pre>:<p key={i} data-kind={kind}>{renderText(p)}</p>;
          }) : text.split(/\n\s*\n/).map((p,i)=><p key={i}>{renderText(p)}</p>)}</div>
        </>}
      </LanguageContent>
    </> : <div className="kh-intel-notice">{item.readingMode === 'summary-only' ? '这篇报道只开放摘要，无法提供站内正文。' : `正文尚未采集成功${material.data?.status ? `（${material.data.status}）` : ''}，采集完成后可在此阅读。`} {item.links?.original && <a href={item.links.original} target="_blank" rel="noopener noreferrer">打开来源原文 ↗</a>}<button onClick={material.reload}>重新检查正文</button></div>}
  </section>;
}
function EventKnowledge({ industry, id }: { industry: Industry; id: string }) {
  const [poll, setPoll] = useState(5000);
  const state = useResource<{ library_id: string; source: Source | null }>(`/hotspot/${encodeURIComponent(industry.key)}/events/${encodeURIComponent(id)}/knowledge`, poll);
  const source = state.data?.source;
  useEffect(() => { if (source?.wiki_status === 'success' || source?.job_status === 'failed') setPoll(0); }, [source?.wiki_status, source?.job_status]);
  return <section className="kh-intel-archive"><h3>Wiki 与知识问答</h3>
    {state.loading && !state.data ? <Loading text="正在检查知识同步…"/> : state.error ? <ErrorBox error={state.error} retry={state.reload}/> : source ? <>
      <span className="kh-intel-selected">{source.wiki_status === 'success' ? '已同步 · Wiki 已生成' : source.job_status === 'failed' ? '已入库 · 处理失败' : '已入库 · 正在生成 Wiki'}</span>
      <p>事件综述、相关报道摘要与原文链接已自动同步到「{industry.library}」。后续内容变化会更新文件版本。</p>
      <div className="kh-intel-actions"><Link href={`/library?source=${source.id}`}>阅读事件资料 →</Link>{source.source_status === 'success' && <Link href={`/?library=${source.library_id}&source=${source.id}`}>围绕此热点提问 →</Link>}</div>
    </> : <p>等待自动同步。同步桥将在下一轮把此事件与相关报道写入知识库，完成后这里会出现 Wiki 和提问入口。</p>}
  </section>;
}
function StoryDetail({ industry, id, href }: { industry: Industry; id: string; href: Href }) {
  const result = useRead<Story>(`/hotspot/${encodeURIComponent(industry.key)}/view/stories/${encodeURIComponent(id)}`);
  if (result.loading) return <Loading text="正在读取事件详情…"/>;
  if (result.error) return <ErrorBox error={result.error} retry={result.reload}/>;
  if (!result.data) return null;
  const s = result.data, max = Math.max(...s.heat.map(p => p.heat), 1);
  return <div className="kh-intel-detail-grid"><article className="kh-intel-paper"><div className="kh-intel-eyebrow">事件追踪 · 多来源交叉阅读</div><h1>{s.title}</h1><div className="kh-intel-meta"><span>{s.sourceCount} 家来源</span><span>{s.reportCount} 篇报道</span></div><Tags item={s} href={href}/>
    <section><h2>事件概览</h2><LanguageContent contentRef={{kind:"hotspot_story",id,scope:"body",context:{industry:industry.key}}} text={s.digest || s.summary || s.excerpt?.text || ""} label="事件概览"/>{s.excerpt && !s.digest && !s.summary && <small>摘自 {s.excerpt.sourceName}</small>}</section>
    {s.latest && <section className="kh-intel-reason"><h2>最新进展</h2><Markdown>{s.latest}</Markdown></section>}
    <section><h2>报道时间线 <span className="kh-muted">{s.timeline.length}</span></h2>{s.timeline.map(a => <ItemCard key={a.id} item={a} industry={industry} href={href}/>)}{!s.timeline.length && <Empty title="暂无公开报道"/>}</section>
  </article><aside><EventKnowledge industry={industry} id={id}/><section className="kh-intel-side"><h3>为什么成为热点</h3><dl className="kh-intel-stats"><div><dt>48 小时参与方</dt><dd>{s.whyHot.participants48h}</dd></div><div><dt>6 小时新增参与方</dt><dd>{s.whyHot.newParticipants6h}</dd></div><div><dt>24 小时新增报道</dt><dd>{s.whyHot.recentReports24h}</dd></div></dl>{!s.whyHot.observationComplete && <small>观测窗口仍在积累，暂不判断长期趋势。</small>}</section>
    <section className="kh-intel-side"><h3>热度轨迹</h3>{s.heat.length >= 2 ? <><div className="kh-intel-bars" role="img" aria-label={`热度轨迹，共 ${s.heat.length} 个采样；起始热度 ${s.heat[0].heat}，最新热度 ${s.heat[s.heat.length-1].heat}`} >{s.heat.map(p => <div key={p.hour} title={`${date(p.hour)} · ${p.heat}`} style={{ height: `${Math.max(2, p.heat/max*100)}%` }}/>)}</div><small>{date(s.heat[0].hour)} — {date(s.heat[s.heat.length-1].hour)} · {s.heat.length} 个真实采样点</small><details className="kh-intel-samples"><summary>查看采样数据</summary><table className="kh-table"><thead><tr><th>时间</th><th>热度</th></tr></thead><tbody>{s.heat.map(p => <tr key={p.hour}><td>{date(p.hour)}</td><td>{p.heat}</td></tr>)}</tbody></table></details></> : <p>采样不足，趋势积累中。</p>}</section>
    {!!s.officialReports.length && <section className="kh-intel-side"><h3>官方报道</h3>{s.officialReports.map(a => <LocalLink key={a.id} href={href({ item: a.id, story: null })}>{a.title} →</LocalLink>)}</section>}
    {!!s.related.length && <section className="kh-intel-side"><h3>相关事件</h3>{s.related.map(a => <LocalLink key={a.publicId} href={href({ story: a.publicId })}>{a.title} →</LocalLink>)}</section>}
  </aside></div>;
}

function Reports({ industry, href }: { industry: Industry; href: Href }) {
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const personal = usePersonal();
  const reports = useRead<Report[]>(`/hotspot/${encodeURIComponent(industry.key)}/reports`);
  const bookmarks = useRead<Feed>(`/hotspot/${encodeURIComponent(industry.key)}/bookmarks`);
  const signature = personal.state.bookmark.join(',');
  useEffect(() => { bookmarks.reload(); }, [signature]);
  const visible = (reports.data || []).filter(r => (!kind || r.name.startsWith(`AIHOT-${kind}-`)) && r.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()) && (!status || (status === 'ready' ? r.wiki_status === 'success' : status === 'failed' ? r.job_status === 'failed' || r.wiki_status === 'failed' : r.wiki_status !== 'success' && r.wiki_status !== 'failed' && r.job_status !== 'failed')));
  return <><div className="kh-intel-banner"><Library size={24}/><div><h2>让热点情报成为可复用的团队知识</h2><p>归档报道、事件与原生简报，保留来源，自动生成 Wiki，并围绕资料开展带引用的问答。</p></div></div>
    <div className="kh-intel-archive-summary">
      <div><FileText size={22}/><strong>{reports.loading || reports.error ? '—' : reports.data?.length ?? 0}</strong><span>近期可访问归档 · 最多 50 份</span></div>
      <LocalLink href={href({ tab: 'bookmarks', topic: null, page: null })}><BookmarkPlus size={22}/><strong>{personal.ready ? personal.state.bookmark.length : '—'}</strong><span>我的收藏</span></LocalLink>
      <LocalLink href={href({ tab: 'topics', topic: null, page: null })}><Bell size={22}/><strong>{personal.ready ? personal.state.follow.length : '—'}</strong><span>关注主题</span></LocalLink>
    </div>
    <div className="kh-intel-section-title"><h2>已归档内容</h2><Link href="/library">管理知识库</Link></div>
    <div className="kh-intel-filters"><div className="kh-intel-archive-filters"><select aria-label="归档类型" value={kind} onChange={e => setKind(e.target.value)}>{[['','全部类型'],['日报','日报'],['周报','周报'],['月报','月报'],['事件','事件档案'],['文章','手动归档']].map(([v,t]) => <option key={v} value={v}>{t}</option>)}</select><select aria-label="归档处理状态" value={status} onChange={e => setStatus(e.target.value)}><option value="">全部状态</option><option value="ready">Wiki 已生成</option><option value="processing">处理中</option><option value="failed">处理失败</option></select></div><label className="kh-intel-search"><Search size={16}/><input aria-label="搜索近期归档" placeholder="搜索近期归档" value={search} onChange={e => setSearch(e.target.value)}/></label></div>
    <p className="kh-intel-count">在最近 50 份可访问归档中筛选{!reports.loading && !reports.error && ` · 匹配 ${visible.length} 份`}；更早的文件请进入知识库查看。</p>
    {reports.loading ? <Loading/> : reports.error ? <ErrorBox error={reports.error} retry={reports.reload}/> : visible.length ? <div className="kh-intel-report-list">{visible.map(r => <article className="kh-intel-report" key={r.id}><FileText size={22}/><div><h3><Link href={`/library?source=${r.id}`}>{r.name.replace(/\.docx$/,'')}</Link></h3><small>{industry.library} · 更新于 {date(r.updated_at)}</small>{r.job_status === 'failed' && <p className="kh-intel-failure">处理失败，请进入知识库 查看原因并重试。</p>}</div><Badge value={r.job_status === 'failed' ? 'failed' : r.wiki_status}/><div className="kh-actions"><Link href={`/library?source=${r.id}`}>查看资料</Link>{r.source_status === 'success' && <Link href={`/?library=${r.library_id}&source=${r.id}`}>提问</Link>}</div></article>)}</div> : <Empty title={reports.data?.length ? '没有匹配的归档' : '这里还没有归档'}>{reports.data?.length ? <button onClick={() => { setKind(''); setStatus(''); setSearch(''); }}>清除归档筛选</button> : '打开报道后选择“归档到知识库”，即可保存来源。行业报告与热点事件也会在同步后出现在这里。'}</Empty>}
    <div className="kh-intel-section-title kh-intel-collection-heading"><h2>收藏阅读清单</h2><LocalLink href={href({ tab: 'bookmarks', topic: null, page: null })}>查看全部收藏</LocalLink></div><p className="kh-intel-count">最近收藏的 6 篇报道。打开详情后可阅读原文、整理并归档到知识库。</p>
    {bookmarks.loading ? <Loading/> : bookmarks.error ? <ErrorBox error={bookmarks.error} retry={bookmarks.reload}/> : bookmarks.data?.items?.length ? <div className="kh-intel-report-list">{bookmarks.data.items.slice(0,6).map(item => <article className="kh-intel-report" key={item.id}><BookmarkPlus size={20}/><div><h3><LocalLink href={href({ item: item.id, story: null })}>{item.title}</LocalLink></h3><small>{item.source.name}</small></div><BookmarkButton id={item.id}/><LocalLink href={href({ item: item.id, story: null })}>阅读与归档</LocalLink></article>)}</div> : <Empty title="还没有收藏报道"><LocalLink href={href({ tab: 'all', topic: null, page: null })}>浏览动态，收藏值得继续研究的报道</LocalLink></Empty>}
  </>;
}

function TopicCatalog({ data, href }: { data: Feed; href: Href }) {
  const personal = usePersonal();
  const [search, setSearch] = useState('');
  const [followed, setFollowed] = useState(false);
  const [group, setGroup] = useState('');
  const topics = data.topics || [];
  const count = topics.filter(t => personal.state.follow.includes(t.slug)).length;
  const visible = topics.filter(t => (!group || t.group === group) && (!followed || personal.state.follow.includes(t.slug)) && `${t.name} ${t.definition || ''}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  return <><div className="kh-intel-banner"><Bell size={24}/><div><h2>持续追踪真正重要的主题</h2><p>按公司、技术方向与内容类型追踪行业变化。关注后可从热点总览快速进入，阅读关联精选与最新进展。</p></div></div>
    <div className="kh-intel-section-title"><h2>关注主题</h2><span>已关注 {personal.ready ? count : '—'} / {topics.length} 个主题</span></div>
    <div className="kh-intel-filters"><label className="kh-intel-search"><Search size={16}/><input aria-label="搜索主题" placeholder="搜索主题或研究方向" value={search} onChange={e => setSearch(e.target.value)}/></label><select aria-label="主题分组" value={group} onChange={e => setGroup(e.target.value)}><option value="">全部分组</option>{data.groups?.map(g => <option key={g.key} value={g.key}>{g.name}</option>)}</select><label className="kh-check"><input type="checkbox" checked={followed} disabled={!personal.ready} onChange={e => setFollowed(e.target.checked)}/>只看已关注</label></div>
    <div className="kh-intel-topic-grid">{visible.map(t => <TopicCard key={t.slug} topic={t} href={href}/>)}</div>
    {!visible.length && <Empty title={followed ? '当前条件下没有已关注主题' : '没有匹配的主题'}><button onClick={() => { setSearch(''); setGroup(''); setFollowed(false); }}>浏览全部主题</button></Empty>}
  </>;
}

// Preserve AIHOT's public timeline order and use its canonical timestamp, including across pages.
function Timeline({ items, industry, href }: { items: Item[]; industry: Industry; href: Href }) {
  const groups: { day: string; rows: { item: Item; timestamp?: string; time: string }[] }[] = [];
  for (const item of items) {
    const timestamp = item.timelineAt || item.publishedAt || item.discoveredAt;
    const value = timestamp ? new Date(timestamp) : null;
    const valid = value && Number.isFinite(value.getTime());
    const day = valid ? value.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }) : '时间未提供';
    const time = valid ? value.toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
    if (groups.at(-1)?.day !== day) groups.push({ day, rows: [] });
    groups[groups.length-1].rows.push({ item, timestamp, time });
  }
  return <div className="kh-intel-feed kh-intel-timeline">{groups.map((group, i) => <section key={`${group.day}/${i}`} className="kh-intel-day"><h3>{group.day}<small>本页 {group.rows.length} 条</small></h3>{group.rows.map(({ item, timestamp, time }) => <div className="kh-intel-timeline-row" key={item.id}><time dateTime={timestamp}>{time}</time><ItemCard item={item} industry={industry} href={href}/></div>)}</section>)}</div>;
}

function TopicCard({ topic, href }: { topic: Topic; href: Href }) {
  return <article className="kh-intel-topic"><div className="kh-intel-topic-heading"><Bell size={18}/><FollowButton slug={topic.slug}/></div><h3><LocalLink href={href({ tab: 'topics', topic: topic.slug, page: null, category: null, tag: null, q: null, cursor: null })}>{topic.name}</LocalLink></h3><p>{topic.definition}</p><small>{topic.total ?? 0} 篇精选 · 近 30 天 {topic.recent ?? 0} 篇</small><LocalLink className="kh-intel-topic-progress" href={href({ tab: 'topics', topic: topic.slug, page: null, category: null, tag: null, q: null, cursor: null })}>查看主题进展 <ArrowUpRight size={14}/></LocalLink></article>;
}

function FeedView({ industry, href, query, compact = false }: { industry: Industry; href: Href; query: URLSearchParams; compact?: boolean }) {
  const tab = query.get('tab') || 'selected', topic = query.get('topic');
  const personal = usePersonal();
  const [search, setSearch] = useState(query.get('q') || '');
  const [unread, setUnread] = useState(false);
  useEffect(() => { setSearch(query.get('q') || ''); }, [query]);
  const params = new URLSearchParams();
  ['category','tag','page','cursor','q'].forEach(k => { const value = query.get(k); if (value) params.set(k,value); });
  if (tab === 'selected') { params.delete('page'); params.delete('q'); params.set('limit',compact ? '6' : '20'); }
  else params.delete('cursor');
  if (topic || tab === 'bookmarks') { const page = params.get('page'); Array.from(params.keys()).forEach(key => params.delete(key)); if (page) params.set('page',page); }
  const route = tab === 'selected' ? 'timeline' : tab === 'all' ? 'pool' : topic ? `topics/${encodeURIComponent(topic)}` : 'topics';
  const path = `/hotspot/${encodeURIComponent(industry.key)}/${tab === 'bookmarks' ? 'bookmarks' : 'view/'+route}${params.size && (tab !== 'topics' || topic) ? '?'+params.toString() : ''}`;
  const result = useRead<Feed>(tab === 'reports' ? null : path, ['selected', 'all'].includes(tab) ? HOTSPOT_REFRESH_MS : 0);
  const bookmarkSignature = personal.state.bookmark.join(',');
  useEffect(() => { if (tab === 'bookmarks') result.reload(); }, [tab, bookmarkSignature]); // Refresh after removal, keeping pages accurate.
  if (tab === 'reports') return <Reports industry={industry} href={href}/>;
  const data = result.data, items = data?.items || data?.cards?.map(c => c.item) || [];
  const shown = unread && (tab === 'all' || tab === 'selected') ? items.filter(i => !personal.state.read.includes(i.id)) : items;
  return <>
    {(tab === 'all' || tab === 'selected') && <div className="kh-intel-filters"><div className="kh-intel-categories"><LocalLink className={!query.get('category') ? 'active' : ''} href={href({ category: null, page: null, cursor: null })}>全部分类</LocalLink>{Object.entries(categoriesFor(industry)).map(([key,label]) => <LocalLink key={key} className={query.get('category') === key ? 'active' : ''} href={href({ category: key, page: null, cursor: null })}>{label}</LocalLink>)}</div><form className="kh-intel-search" onSubmit={e => { e.preventDefault(); navigate(href({ tab: 'all', q: search.trim() || null, page: null, cursor: null })); }}><Search size={16}/><input aria-label="搜索行业动态" placeholder="搜索全部动态" maxLength={200} value={search} onChange={e => setSearch(e.target.value)}/><button type="submit">搜索</button></form></div>}
    {query.get('tag') && <div className="kh-intel-filter-note">标签：{query.get('tag')} <LocalLink href={href({ tag: null, page: null, cursor: null })}>清除 ×</LocalLink></div>}
    {(tab === 'all' || tab === 'selected') && <div className="kh-intel-section-title"><h2>{tab === 'selected' ? '精选动态' : '全部动态'}</h2><label className="kh-check"><input type="checkbox" checked={unread} disabled={!personal.ready} onChange={e => setUnread(e.target.checked)}/>本页只看未读</label></div>}
    {result.loading && !data ? <Loading text="正在读取行业情报…"/> : result.error && !data ? <ErrorBox error={result.error} retry={result.reload}/> : data && <>
      {tab === 'topics' && !topic ? <TopicCatalog data={data} href={href}/> : <>
        {data.topic && <div className="kh-intel-topic-intro"><div className="kh-intel-section-title"><h2>{data.topic.name}</h2><FollowButton slug={data.topic.slug}/></div><p>{data.topic.definition}</p></div>}
        {data.total != null && <p className="kh-intel-count">{tab === 'bookmarks' ? '已收藏' : '共'} {data.total} 篇{unread ? ` · 本页未读 ${shown.length} 篇` : ''}</p>}
        {tab === 'all' ? <><p className="kh-intel-count">按情报时间排列 · 北京时间</p><Timeline items={shown} industry={industry} href={href}/></> : <div className="kh-intel-feed">{shown.map(a => <ItemCard key={a.id} item={a} industry={industry} href={href}/>)}</div>}
        {!shown.length && <Empty title={unread ? '本页没有未读动态' : tab === 'bookmarks' ? '还没有收藏报道' : '当前条件下没有动态'}>{unread ? <button onClick={() => setUnread(false)}>显示本页全部动态</button> : <LocalLink href={href({ tab: 'all', category: null, tag: null, q: null, page: null, cursor: null, topic: null })}>浏览全部动态</LocalLink>}</Empty>}
        <nav className="kh-intel-pagination" aria-label="动态分页">{query.get('cursor') && <LocalLink href={href({ cursor: null })}>回到第一页</LocalLink>}{data.nextCursor && <LocalLink href={href({ cursor: data.nextCursor })}>下一页 →</LocalLink>}{data.page != null && <>{data.page > 1 && <LocalLink href={href({ page: String(data.page-1) })}>上一页</LocalLink>}<span>第 {data.page} / {Math.max(1,data.pageCount || 1)} 页</span>{data.page < (data.pageCount || 1) && <LocalLink href={href({ page: String(data.page+1) })}>下一页 →</LocalLink>}</>}</nav>
      </>}
    </>}
  </>;
}

function Spark({ values }: { values?: (number | null)[] }) {
  if (!values || values.filter(v => v !== null && Number.isFinite(v)).length < 2) return <small>趋势积累中</small>;
  const max = Math.max(...values.filter((v): v is number => v !== null && Number.isFinite(v)), 1);
  let drawing = false;
  const path = values.map((v,i) => {
    if (v === null || !Number.isFinite(v)) { drawing = false; return ''; }
    const part = `${drawing ? 'L' : 'M'}${i/(values.length-1)*120},${36-v/max*30}`; drawing = true; return part;
  }).join(' ');
  return <svg className="kh-intel-spark" viewBox="0 0 120 40" role="img" aria-label="真实热度采样趋势，缺失采样保留断点"><path d={path} fill="none" stroke="currentColor" strokeWidth="2"/></svg>;
}

function Overview({ industry, href, query }: { industry: Industry; href: Href; query: URLSearchParams }) {
  const result = useRead<{ entries: Hot[]; computedAt?: string; windowHours?: number }>(`/hotspot/${encodeURIComponent(industry.key)}/view/hot`, HOTSPOT_REFRESH_MS);
  const latest = useRead<Feed>(`/hotspot/${encodeURIComponent(industry.key)}/view/timeline?limit=3`, HOTSPOT_REFRESH_MS);
  const [expanded, setExpanded] = useState(false);
  const feedQuery = new URLSearchParams(query); feedQuery.set('tab','selected');
  const entries = result.data?.entries || [];
  const highlights = (latest.data?.items || latest.data?.cards?.map(card => card.item) || []).slice(0, 3);
  return <>
    {result.loading && !result.data ? <Loading text="正在读取热门事件…"/> : result.error && !result.data ? <ErrorBox error={result.error} retry={result.reload}/> : <>
      {!!entries.length && <section className="kh-intel-focus"><Flame size={22}/><div><strong>当前值得关注</strong><p>{entries[0].latest || entries[0].summary || entries[0].story.title}</p></div><LocalLink href={href({ story: entries[0].story.publicId })}>查看事件 <ArrowUpRight size={15}/></LocalLink></section>}
      <div className="kh-intel-section-title"><h2><Flame size={18}/>正在发生的热点</h2><span>{result.data?.windowHours ? `${result.data.windowHours} 小时观测窗口 · ` : ''}{result.data?.computedAt ? date(result.data.computedAt) + ' 更新' : '多来源事件聚合'}</span></div>
      {entries.length ? <div className="kh-intel-hot-grid">{(expanded ? entries : entries.slice(0,3)).map(h => <article className="kh-intel-hot" key={h.story.publicId}><div className="kh-intel-meta"><span className="kh-intel-rank">{String(h.rank).padStart(2,'0')}</span><span>{trendLabels[h.trend] || '趋势积累中'}{h.trend !== 'unknown' && h.trendPct != null ? ` ${h.trendPct > 0 ? '+' : ''}${h.trendPct.toFixed(1)}%` : ''}</span></div><h2><LocalLink href={href({ story: h.story.publicId, item: null })}>{h.story.title}<ArrowUpRight size={16}/></LocalLink></h2><p>{h.summary || h.latest || '阅读多来源报道，了解事件进展。'}</p><small>{h.sourceCount} 家来源 · {h.participantCount} 个参与方</small><div className="kh-intel-hot-foot"><span><strong>{h.heat.toFixed(1)}</strong> 热度指数</span><Spark values={h.spark}/></div><small className="kh-intel-sources">{h.sourceNames.join(' / ')}</small></article>)}</div> : <section className="kh-intel-highlights"><p className="kh-intel-filter-note">当前尚无跨来源聚合事件。以下是已采集的单篇精选，不能代表多来源热度。</p>{latest.loading && !latest.data ? <Loading text="正在读取最新精选…"/> : latest.error && !latest.data ? <ErrorBox error={latest.error} retry={latest.reload}/> : highlights.length ? <div className="kh-intel-hot-grid">{highlights.map(item => <article className="kh-intel-hot" key={item.id}><div className="kh-intel-meta"><span className="kh-intel-selected">单篇精选</span><span>{item.source.name}</span></div><h2><LocalLink href={href({ item: item.id, story: null })}>{item.title}<ArrowUpRight size={16}/></LocalLink></h2>{item.summary && <p>{item.summary}</p>}<small>来源：{item.source.name}{item.publishedAt ? ` · 原文发布 ${date(item.publishedAt)}` : ''}</small><div className="kh-intel-hot-foot"><LocalLink href={href({ item: item.id, story: null })}>阅读报道与来源 →</LocalLink>{item.links?.original && /^https?:\/\//i.test(item.links.original) && <a href={item.links.original} target="_blank" rel="noopener noreferrer">查看原文 ↗</a>}</div></article>)}</div> : <Empty title="暂无精选报道">采集完成后，这里会显示真实来源报道。</Empty>}</section>}
      {entries.length > 3 && <button className="kh-intel-expand" onClick={() => setExpanded(v => !v)}>{expanded ? '收起榜单' : `查看全部 ${entries.length} 个热点`}</button>}
    </>}
    <div className="kh-intel-overview-feed"><FeedView compact industry={industry} query={feedQuery} href={values => href({ ...values, tab: values.tab || 'hot' })}/></div>
  </>;
}

function Sidebar({ industry, href }: { industry: Industry; href: Href }) {
  const personal = usePersonal();
  const reports = useRead<Report[]>(`/hotspot/${encodeURIComponent(industry.key)}/reports?kind=${encodeURIComponent('日报')}`);
  const topics = useRead<{ topics: Topic[] }>(`/hotspot/${encodeURIComponent(industry.key)}/view/topics`);
  const latest = reports.data?.[0];
  const followed = topics.data?.topics.filter(t => personal.state.follow.includes(t.slug)) || [];
  return <aside className="kh-intel-sidebar">
    <section className="kh-intel-side"><h3><FileText size={17}/>最新行业简报</h3>{industry.features?.native_briefs && <LocalLink href={href({ tab: "briefs", item: null, story: null })}>阅读原生简报与研究综述 →</LocalLink>}{reports.loading ? <p>正在读取简报…</p> : reports.error ? <ErrorBox error={reports.error} retry={reports.reload}/> : latest ? <><p>文件更新于 {date(latest.updated_at)}</p><Link className="kh-intel-brief-title" href={`/library?source=${latest.id}`}>{latest.name.replace(/\.docx$/,'')}</Link><p>汇总行业报道，保留来源证据。进入知识库 阅读简报并继续提问。</p><Badge value={latest.wiki_status}/><Link href={`/library?source=${latest.id}`}>阅读简报 <ArrowUpRight size={14}/></Link></> : <p>简报尚未同步，可先阅读热点与精选动态。</p>}</section>
    <section className="kh-intel-side"><h3><Bell size={17}/>我关注的主题</h3>{topics.error ? <ErrorBox error={topics.error} retry={topics.reload}/> : topics.loading || !personal.ready ? <p>正在读取关注主题…</p> : followed.length ? followed.map(t => <LocalLink key={t.slug} href={href({ tab: 'topics', topic: t.slug, item: null, story: null, page: null, category: null, tag: null, q: null, cursor: null })}>{t.name}<small>{t.recent ?? 0} 篇近期精选</small></LocalLink>) : <p>关注研究主题，便于持续查看相关进展。</p>}<LocalLink href={href({ tab: 'topics', topic: null, item: null, story: null })}>浏览主题</LocalLink></section>
    <section className="kh-intel-side"><h3><Library size={17}/>从情报到知识</h3><p>收藏便于稍后阅读；归档则保存原件、生成 Wiki，并支持基于资料的问答。</p><LocalLink href={href({ tab: 'bookmarks', topic: null, page: null })}>我的收藏 · {personal.ready ? personal.state.bookmark.length : '—'}</LocalLink><LocalLink href={href({ tab: 'reports', topic: null, page: null })}>查看知识库归档</LocalLink></section>
  </aside>;
}

function Workspace({ industry, industries, query, href, onRefresh, onPreferencesChanged, subscribed }: { industry: Industry; industries: Industry[]; query: URLSearchParams; href: Href; onRefresh: () => void; onPreferencesChanged: () => void; subscribed: boolean }) {
  const [manage, setManage] = useState(false);
  const story = query.get('story'), item = query.get('item'), tab = query.get('tab') || 'hot';
  const kh = useKnowhub();
  const unavailable = (tab === 'briefs' && !industry.features?.native_briefs) || (tab === 'editorial' && !industry.features?.editorial);
  const fullVersion = integratedLink(industry.key, ['briefs', 'editorial'].includes(tab) ? tab : 'hot');
  return <div className="kh-intel">
    <Title title="行业热点" description="发现行业变化，阅读来源报道，将研究线索沉淀为知识。" actions={<><select aria-label="选择行业" value={industry.key} onChange={e => navigate('/hotspot?industry='+encodeURIComponent(e.target.value))}>{industries.map(i => <option key={i.key} value={i.key}>{i.name} 行业</option>)}</select><button onClick={onRefresh} aria-label="刷新热点"><RefreshCw size={15}/>刷新</button><button onClick={() => setManage(true)}><SlidersHorizontal size={15}/>管理订阅</button></>}/>
    {!subscribed && <p className="kh-intel-filter-note">正在浏览未订阅行业。可通过“管理订阅”加入常用行业。</p>}
    <CollectionStatus key={industry.key} industry={industry}/>
    {story ? <><LocalLink className="kh-intel-back" href={href({ item: null, story: null })}><ArrowLeft size={16}/>返回热点榜单</LocalLink><StoryDetail key={`${industry.key}/${story}`} industry={industry} id={story} href={href}/></> : <>
      <nav className="kh-intel-tabs" aria-label="行业情报栏目">{[['hot','热点总览'],['selected','精选动态'],['all','全部动态'],['topics','主题追踪'],['bookmarks','我的收藏'],...(industry.features?.native_briefs ? [['briefs','行业简报']] : []),['reports','知识库归档'],...(industry.features?.editorial && kh.user?.role === 'admin' ? [['editorial','采编工作台']] : [])].map(([key,label]) => <LocalLink key={key} className={tab === key ? 'active' : ''} href={href({ tab: key, item: null, topic: null, page: null, cursor: null, category: null, tag: null, q: null })}>{label}</LocalLink>)}</nav>
      {!industry.features?.native_briefs && <div className="kh-intel-banner"><Library size={24}/><div><h2>此服务未启用原生采编</h2><p>这里不提供原生行业简报、采编工作台和 AI 详读。这些功能可在完整集成版使用；两个服务的账号与资料独立。</p><div className="kh-intel-actions">{fullVersion && <a href={fullVersion}>打开完整集成版 <ArrowUpRight size={15}/></a>}<LocalLink href={href({ tab: 'hot', item: null, story: null })}>浏览当前服务热点</LocalLink></div></div></div>}
      <div className={`kh-intel-workspace ${['reports','topics','briefs','editorial'].includes(tab) ? 'kh-intel-wide' : ''}`}><section className="kh-intel-content" aria-label="行业情报内容">{unavailable ? industry.features?.native_briefs && <Empty title="当前账号没有采编权限">采编工作台仅向已授权管理员开放。可从行业简报阅读已发布内容。</Empty> : tab === 'briefs' ? <NativeBriefs key={industry.key} industry={industry.key} openItem={id => navigate(href({item:id}))}/> : tab === 'editorial' ? <EditorialDesk key={industry.key} industry={industry.key}/> : tab === 'hot' ? <Overview industry={industry} query={query} href={href}/> : <FeedView key={`${industry.key}/${tab}`} industry={industry} query={query} href={href}/>}</section>{!['reports','topics','briefs','editorial'].includes(tab) && <Sidebar industry={industry} href={href}/>}</div>
    </>}
    {item && <Modal title="阅读报道" drawer onClose={() => navigate(href({ item: null }))}><ArticleDetail key={`${industry.key}/${item}`} industry={industry} id={item} href={href}/></Modal>}
    {manage && <Subscriptions industries={industries} onClose={() => setManage(false)} onSaved={() => { onPreferencesChanged(); kh.notify('行业订阅已保存'); }}/>}</div>;
}

export default function HotspotPage() {
  const industries = useRead<Industry[]>('/hotspot/industries');
  const preferences = useRead<{ subscriptions: string[] }>('/hotspot/preferences');
  const query = useQuery();
  const current = industries.data?.find(i => i.key === query.get('industry')) || industries.data?.find(i => preferences.data?.subscriptions.includes(i.key)) || industries.data?.[0];
  const href: Href = values => { const p = new URLSearchParams(query); if (current) p.set('industry', current.key); Object.entries(values).forEach(([k,v]) => v === null ? p.delete(k) : p.set(k,v)); return '/hotspot?'+p.toString(); };
  if ((industries.loading && !industries.data) || (preferences.loading && !preferences.data)) return <Loading/>;
  if (industries.error) return <ErrorBox error={industries.error} retry={industries.reload}/>;
  if (preferences.error) return <ErrorBox error={preferences.error} retry={preferences.reload}/>;
  if (!current) return <Empty title="尚未配置行业热点源"/>;
  return <PersonalProvider key={current.key} industry={current.key}><Workspace industry={current} industries={industries.data || []} query={query} href={href} subscribed={!!preferences.data?.subscriptions.includes(current.key)} onPreferencesChanged={preferences.reload} onRefresh={() => window.dispatchEvent(new Event('kh-hotspot-refresh'))}/></PersonalProvider>;
}
