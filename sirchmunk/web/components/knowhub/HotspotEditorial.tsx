'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { post, date, errorText, useResource, Source } from '@/lib/knowhub';
import { useKnowhub } from '@/context/KnowhubContext';
import { ErrorBox, Loading, Empty, Markdown } from './UI';
import './HotspotEditorial.css';
import LanguageContent from './LanguageContent';

const kinds = { daily: '日报', weekly: '周报', monthly: '月报' };
type Kind = keyof typeof kinds;
type Citation = { itemId: string | null; title: string; summary: string | null; sourceName: string; sourceUrl: string; firstParty: boolean; publishedAt: string | null; available: boolean; followUp?: string; related?: Citation[] };
type Edition = { kind: Kind; key: string; issueNumber: number; title: string; generatedAt: string; lead: { title: string; leadParagraph: string } | null; overview: string | null; highlights: Citation[]; sections: { label: string; summary: string | null; items: Citation[] }[]; flashes: Citation[]; metrics: Record<string, number>; readingMinutes: number; prev: string | null; next: string | null };
type Index = { key: string; issueNumber: number; title: string | null; count: number };
const safeUrl = (s: string) => { try { const u = new URL(s); return ['http:','https:'].includes(u.protocol) && !u.username ? s : ''; } catch { return ''; } };

function CitationCard({ item, industry, openItem, renderText=(s:string)=>s }: { item: Citation; industry: string; openItem: (id: string) => void; renderText?:(s:string)=>string }) {
  return <article className="kh-brief-item"><div className="kh-intel-meta"><span>{item.sourceName}</span>{item.firstParty && <span className="kh-intel-selected">一手来源</span>}<time>{date(item.publishedAt || undefined)}</time></div>
    <h3>{item.available && item.itemId ? <button className="kh-brief-title" onClick={() => openItem(item.itemId!)}>{item.title} ↗</button> : item.title}</h3>
    {item.summary && <Markdown>{renderText(item.summary)}</Markdown>}{item.followUp && <p>后续进展：{item.followUp}</p>}
    <div className="kh-intel-actions">{safeUrl(item.sourceUrl) && <a href={safeUrl(item.sourceUrl)} target="_blank" rel="noopener noreferrer">来源原文 ↗</a>}{item.available && item.itemId && <button onClick={() => openItem(item.itemId!)}>阅读详情与 AI 精读</button>}{!item.available && <span>报道已不可用</span>}</div>
    {!!item.related?.length && <details><summary>关联来源 · {item.related.length}</summary>{item.related.map((r,i) => <p key={i}>{safeUrl(r.sourceUrl) ? <a href={safeUrl(r.sourceUrl)} target="_blank" rel="noopener noreferrer">{r.title} · {r.sourceName} ↗</a> : r.title}</p>)}</details>}
  </article>;
}

function briefText(report: Edition) {
  const items=(values:Citation[])=>values.map(x=>x.title+'\n\n'+(x.summary || '')).join('\n\n');
  return [report.lead?.leadParagraph || '',report.overview || '',items(report.highlights),...report.sections.map(s=>'## '+s.label+'\n\n'+(s.summary || '')+'\n\n'+items(s.items)),items(report.flashes)].filter(p=>p.trim()).join('\n\n');
}

export function NativeBriefs({ industry, openItem }: { industry: string; openItem: (id: string) => void }) {
  const [kind, setKind] = useState<Kind>('daily');
  const [key, setKey] = useState('');
  const base = `/hotspot/${encodeURIComponent(industry)}`;
  const index = useResource<{ index: Index[]; report: Edition | null }>(`${base}/view/reports/${kind}/latest-page`, 30000);
  const detail = useResource<Edition>(key ? `${base}/view/reports/${kind}/${key}` : null);
  const archive = useResource<{ items?: Source[]; reports?: Source[] } | Source[]>(`${base}/reports?kind=${encodeURIComponent(kinds[kind])}`, 15000);
  const report = key ? detail.data : index.data?.report;
  const files = Array.isArray(archive.data) ? archive.data : archive.data?.items || archive.data?.reports || [];
  const source = report && files.find(s => s.name === `AIHOT-${kinds[kind]}-${industry}-${report.key}.docx`);
  const error = index.error || (key && detail.error);
  return <div className="kh-brief-layout"><aside className="kh-intel-side kh-brief-index"><h2>行业简报</h2><p>基于原生采编结果，按期阅读行业进展。</p>
    <div className="kh-intel-categories">{Object.entries(kinds).map(([k,label]) => <button className={kind === k ? 'active' : ''} key={k} onClick={() => { setKind(k as Kind); setKey(''); }}>{label}</button>)}</div>
    <div className="kh-brief-history">{index.data?.index.map(issue => <button className={report?.key === issue.key ? 'active' : ''} key={issue.key} onClick={() => setKey(issue.key)}><strong>{issue.key}</strong><span>第 {issue.issueNumber} 期{issue.count != null ? ` · ${issue.count} 条` : ""}</span><small>{issue.title}</small></button>)}</div>
    <p className="kh-muted">日报按北京时间截稿；周报、月报汇总已结束周期的日报。</p></aside>
    <article className="kh-intel-paper kh-brief-paper">{error ? <ErrorBox error={error} retry={() => { index.reload(); detail.reload(); }}/> : (key ? detail.loading : index.loading) && !report ? <Loading text="正在读取原生简报…"/> : !report ? <Empty title={`暂无${kinds[kind]}`}>当前没有可出刊的历史材料。采编工作台可检查采集与分析状态；周月报需积累对应周期日报。</Empty> : <>
      <div className="kh-intel-eyebrow">{industry} 行业{kinds[kind]} · 第 {report.issueNumber} 期</div><h1>{report.title}</h1>
      <div className="kh-intel-meta"><time>{report.key}</time><span>原生条目约 {report.readingMinutes} 分钟</span><span>生成于 {date(report.generatedAt)}</span></div>
      <div className="kh-brief-metrics">{Object.entries(report.metrics).map(([k,v]) => <span key={k}><strong>{v}</strong> {({ totalEvents:'事件', sourcesCount:'信源', modelsReleased:'模型发布', firstPartyEvents:'一手事件', totalStories:'事件', selectedCount:'精选', reportsCovered:'覆盖日报' } as Record<string,string>)[k] || k}</span>)}</div>
      <div className="kh-intel-archive"><strong>知识库归档</strong>{source ? <><p>{source.wiki_status === 'success' ? '本期完整简报已入库。' : '简报已保存，正在处理；详细状态见归档。'}</p><div className="kh-intel-actions"><Link href={`/library?source=${source.id}`}>阅读简报 →</Link><Link href={`/?library=${source.library_id}&source=${source.id}`}>围绕本期提问 →</Link></div></> : <p>同步桥每轮自动归档原生简报。新出刊后稍候可在这里查看资料 连接。</p>}{archive.error && <ErrorBox error={archive.error} retry={archive.reload}/>}</div>
      <LanguageContent contentRef={{kind:'brief',id:report.key,scope:'body',context:{industry,type:report.kind,period:report.key}}} text={briefText(report)} label="本期简报">
      {({actions,renderText})=><><div className="kh-language-bar">{actions}</div>
      {report.lead?.leadParagraph && <section className="kh-brief-lead"><h2>本期导读</h2><Markdown>{renderText(report.lead.leadParagraph)}</Markdown></section>}{report.overview && <section><h2>本期综述</h2><Markdown>{renderText(report.overview)}</Markdown></section>}
      <BriefingResearch key={`${industry}/${report.kind}/${report.key}`} industry={industry} kind={report.kind} period={report.key}/>
      {!!report.highlights.length && <section><h2>重点关注</h2>{report.highlights.map((item,i) => <CitationCard key={i} item={item} industry={industry} openItem={openItem} renderText={renderText}/>)}</section>}
      <nav className="kh-brief-toc" aria-label="简报目录">{report.sections.map((s,i) => <a href={`#brief-section-${i}`} key={i}>{s.label} · {s.items.length}</a>)}{!!report.flashes.length && <a href="#brief-flashes">快讯 · {report.flashes.length}</a>}</nav>
      {report.sections.map((section,i) => <section id={`brief-section-${i}`} key={i}><h2>{section.label}</h2>{section.summary && <Markdown>{renderText(section.summary)}</Markdown>}{section.items.map((item,j) => <CitationCard key={j} item={item} industry={industry} openItem={openItem} renderText={renderText}/>)}</section>)}
      {!!report.flashes.length && <section id="brief-flashes"><h2>行业快讯</h2>{report.flashes.map((item,i) => <CitationCard key={i} item={item} industry={industry} openItem={openItem} renderText={renderText}/>)}</section>}
      </>}</LanguageContent>
      <footer className="kh-intel-actions"><button disabled={!report.prev} onClick={() => setKey(report.prev!)}>← 上一期</button><button disabled={!report.next} onClick={() => setKey(report.next!)}>下一期 →</button></footer>
    </>}</article></div>;
}

function BriefingResearch({industry,kind,period}:{industry:string;kind:Kind;period:string}) {
  const state=useResource<{briefing:{title:string;sections:{heading:string;text:string}[];limitations:string;sources:{number:number;title:string;name:string;url:string}[];generatedAt:string}|null}>(`/hotspot/${encodeURIComponent(industry)}/briefing/${kind}/${period}`,15000);
  if(state.error) return <ErrorBox error={state.error} retry={state.reload}/>;
  const briefing=state.data?.briefing;
  return <section className="kh-brief-research"><div className="kh-intel-eyebrow">基于本期来源材料 · AI 撰写</div><h2>本期研究综述</h2>{briefing?<><h3>{briefing.title}</h3><p className="kh-intel-meta">研究综述约 {Math.max(1,Math.ceil(briefing.sections.reduce((n,s)=>n+s.text.length,0)/350))} 分钟 · {briefing.sources.length} 个来源</p><LanguageContent contentRef={{kind:'research',id:period,scope:'body',context:{industry,type:kind,period}}} text={briefing.sections.map(s=>'## '+s.heading+'\n\n'+s.text).join('\n\n')+(briefing.limitations?'\n\n资料局限：'+briefing.limitations:'')} label="本期研究综述"/><h3>引用来源</h3>{briefing.sources.map(s=><p key={s.number}>[{s.number}] {safeUrl(s.url)?<a href={safeUrl(s.url)} target="_blank" rel="noopener noreferrer">{s.title} · {s.name} ↗</a>:s.title}</p>)}</>:<p className="kh-muted">研究综述尚未生成或材料有更新。后台成刊任务完成后自动显示；阅读页面不会调用模型。</p>}</section>;
}

type ReadingResult = { task: {id:string;state:string;error:string|null;created_on:string;completed_on:string|null}|null; ready: boolean; materialChars: number; reading: { title: string; sections: { heading: string; text: string }[]; limitations: string; generatedAt: string; source: { name: string; url: string } } | null };
export function ArticleResearch({ industry, id }: { industry: string; id: string }) {
  const kh = useKnowhub();
  const path = `/hotspot/${encodeURIComponent(industry)}/reading/${encodeURIComponent(id)}`;
  const state = useResource<ReadingResult>(path, 5000);
  const [busy,setBusy] = useState(false), [error,setError] = useState('');
  const announce=useRef(false);
  const reading = state.data?.reading,task=state.data?.task;
  const pending=!!task&&['created','active','retry'].includes(task.state);
  useEffect(()=>{if(window.location.hash==='#ai-reading')document.getElementById('ai-reading')?.scrollIntoView({block:'start'});},[id,reading?.generatedAt]);
  useEffect(()=>{if(reading&&announce.current){announce.current=false;kh.notify('AI 精读已完成，结果已保存在本篇报道。');}},[reading,kh]);
  return <section id="ai-reading" className="kh-article-research"><div className="kh-intel-eyebrow">研究阅读</div><h2>AI 精读</h2><p className="kh-muted">基于采集正文整理，区分事实与分析。结果保存在本篇报道；需要加入知识库时，请点击下方归档入口。</p>
    {state.error ? <ErrorBox error={state.error} retry={state.reload}/> : state.loading && !state.data ? <Loading/> : reading ? <>
      <div className="kh-intel-notice" role="status"><strong>AI 精读已完成 · 已保存到本篇报道</strong><p>整理于 {date(reading.generatedAt)} · 原文材料 {state.data?.materialChars.toLocaleString()} 字符</p><button onClick={()=>document.getElementById('article-archive')?.scrollIntoView({behavior:'smooth',block:'start'})}>前往知识库归档（包含本次精读）</button></div>
      <LanguageContent contentRef={{kind:'research',id,scope:'body',context:{industry}}} text={reading.sections.map(s=>'## '+s.heading+'\n\n'+s.text).join('\n\n')+(reading.limitations?'\n\n资料局限：'+reading.limitations:'')} label="AI 精读"/>{safeUrl(reading.source.url) && <p>[1] <a href={safeUrl(reading.source.url)} target="_blank" rel="noopener noreferrer">{reading.source.name} · 来源原文 ↗</a></p>}
    </> : <>
      {pending?<p className="kh-intel-notice" role="status">{task?.state==='active'?'AI 正在阅读正文并撰写精读':'精读任务已提交，正在等待处理'}。完成后显示在这里；离开页面后，可从采编工作台的“最近 AI 精读”返回。</p>:task?.error?<ErrorBox error={task.error}/>:<p>{state.data?.ready ? `已采到 ${state.data.materialChars.toLocaleString()} 字符正文，尚未生成精读。` : '尚未采到足够正文，不能仅凭摘要扩写。请先阅读来源原文。'}</p>}
      {!pending&&task?.state==='completed'&&<p>来源材料已更新，之前的精读已失效，请重新生成。</p>}
      {kh.user?.role === 'admin' && <button className="primary" disabled={busy || pending || !state.data?.ready} onClick={async () => { setBusy(true); setError(''); try { await post(path, {});announce.current=true;await state.reload(); } catch(e) { setError(errorText(e)); } finally { setBusy(false); } }}>{busy ? '正在提交…' : pending?'精读生成中…':task?.error?'重试 AI 精读':'生成 AI 精读'}</button>}
    </>}{error && <ErrorBox error={error}/>}</section>;
}

type Status = { readings?: {id:string;item_id:string;title:string;state:string;result_ready:boolean;created_on:string;completed_on:string|null}[]; worker: {alive:boolean;updated_at:string|null}; collectionEnabled: boolean; modelsEnabled: boolean; editionTimes: Record<Kind,string>; counts: { total:number; bodies:number; analyzed:number }; sources: { totals: { total:number; enabled:number }; rows: { id:string; name:string; kind:string; enabled:boolean; health:string; items_7d:number; selected_30d:number; last_fetch_at:string|null; last_ok_at:string|null; last_error:string|null }[] }; stages:{ name:string; state:string; count:number }[]; jobs:{ id:string; name:string; state:string; created_on:string; error:string|null }[] };
const jobLabels: Record<string,string> = { 'sources.fetch':'信源采集', 'content.extract-body':'正文抽取', 'content.analyze':'AI 分析与评分', 'events.group':'事件归组', 'events.digest':'事件综述', 'knowhub.compose':'原生成刊', 'knowhub.reading':'AI 精读' };
const stateLabels: Record<string,string> = { created:'排队中',active:'处理中',retry:'等待重试',completed:'已完成',failed:'失败',cancelled:'已取消' };
export function EditorialDesk({ industry }: { industry: string }) {
  const kh = useKnowhub(), admin = kh.user?.role === 'admin';
  const base = `/hotspot/${encodeURIComponent(industry)}/editorial`;
  const state = useResource<Status>(admin ? base+'/status' : null, 10000);
  const [busy,setBusy] = useState(false), [message,setMessage] = useState(''), [error,setError] = useState('');
  const act = async (action:string, body:object) => { setBusy(true); setError(''); setMessage(''); try { const result = await post<{message?:string; jobs?:unknown[]}>(base+'/'+action,body); setMessage(result.message || `已提交 ${result.jobs?.length || 0} 个信源的采集请求。采集、正文抽取、分析和归组会依次进行。`); state.reload(); } catch(e) { setError(errorText(e)); } finally { setBusy(false); } };
  if (!admin) return <Empty title="采编工作台仅管理员可用">行业简报和已生成详读对登录读者开放。</Empty>;
  if (state.error) return <ErrorBox error={state.error} retry={state.reload}/>;
  if (!state.data) return <Loading text="正在读取采编状态…"/>;
  const s = state.data;
  return <div className="kh-editorial"><section className="kh-intel-paper"><div className="kh-intel-eyebrow">采集 → 正文 → 分析评分 → 事件归组 → 成刊 → Wiki</div><h2>采编工作台</h2><p>复用行业引擎的真实任务。采集完成后还需等待正文抽取与 AI 分析，成刊只使用截稿前符合条件的材料。</p><div className="kh-brief-metrics"><span><strong>{s.counts.total}</strong> 已收录</span><span><strong>{s.counts.bodies}</strong> 已取得正文</span><span><strong>{s.counts.analyzed}</strong> 已分析</span><span><strong>{s.sources.totals.enabled}/{s.sources.totals.total}</strong> 启用信源</span></div><p>后台 worker：{s.worker.alive ? "运行中" : "心跳异常，请检查服务"} · 采集：{s.collectionEnabled ? '已启用' : '未启用'} · 模型：{s.modelsEnabled ? '已启用' : '未启用'} · 日报 {s.editionTimes.daily} 截稿（北京时间）</p>
    <div className="kh-intel-actions"><button className="primary" disabled={busy || !s.collectionEnabled} onClick={() => act('collect',{})}>立即采集启用信源</button>{Object.entries(kinds).map(([k,label]) => <button key={k} disabled={busy} onClick={() => act('compose',{kind:k})}>生成最新到期{label}</button>)}<button onClick={state.reload}>刷新状态</button></div><p className="kh-muted">已存在的期刊直接复用。周月报只覆盖已结束的周期；历史日报不足时任务会明确失败，不生成虚构内容。</p>{message && <p role="status">{message}</p>}{error && <ErrorBox error={error}/>}</section>
    <section className="kh-intel-paper"><h2>处理队列</h2>{s.stages.length ? <div className="kh-brief-metrics">{s.stages.map((x,i) => <span key={i}>{jobLabels[x.name] || x.name} · {stateLabels[x.state] || x.state} <strong>{x.count}</strong></span>)}</div> : <p>当前没有待处理任务。</p>}</section>
    <section className="kh-intel-paper"><h2>最近 AI 精读</h2><p className="kh-muted">生成结果保存在对应报道中；归档后才会成为知识库文件。采集任务不会覆盖这里的记录。</p>{s.readings?.length?<div className="kh-reading-history">{s.readings.map(r=><article key={r.id}><div><strong>{r.title}</strong><p>{r.result_ready?'已生成，可阅读':r.state==='completed'?'来源已更新，需重新生成':stateLabels[r.state]||r.state} · {date(r.completed_on||r.created_on)}</p></div><a className="kh-button" href={`/hotspot?industry=${encodeURIComponent(industry)}&tab=all&item=${encodeURIComponent(r.item_id)}#ai-reading`}>{r.result_ready?'查看精读结果':'查看任务与重试'} →</a></article>)}</div>:<p>暂无精读任务。打开一篇报道，点击“生成 AI 精读”即可开始。</p>}</section>
    <section className="kh-intel-paper"><h2>信源与采集结果</h2><div className="kh-editorial-table"><table><thead><tr><th>信源</th><th>状态</th><th>近 7 日收录 / 30 日精选</th><th>最近成功</th><th>操作</th></tr></thead><tbody>{s.sources.rows.map(r => <tr key={r.id}><td><strong>{r.name}</strong><small>{r.kind}</small></td><td>{r.enabled ? ({healthy:'正常',ok:'正常',degraded:'最近一次采集失败',failing:'失败'} as Record<string,string>)[r.health] || r.health : '已停用'}{r.last_error && <small>{r.last_error}</small>}</td><td>{r.items_7d} / {r.selected_30d}</td><td>{r.last_ok_at ? date(r.last_ok_at) : '尚无成功记录'}</td><td><button disabled={busy || !r.enabled || !s.collectionEnabled} onClick={() => act('collect',{sourceId:r.id})}>采集</button></td></tr>)}</tbody></table></div></section>
    <section className="kh-intel-paper"><h2>最近任务</h2><div className="kh-editorial-jobs">{s.jobs.map(j => <div key={j.id}><strong>{jobLabels[j.name] || j.name}</strong><span>{stateLabels[j.state] || j.state}</span><time>{date(j.created_on)}</time>{j.error && <p role="alert">{j.error}</p>}</div>)}</div></section></div>;
}
