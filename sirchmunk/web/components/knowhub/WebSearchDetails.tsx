'use client'
import Link from 'next/link'
import { Globe2, ExternalLink } from 'lucide-react'
import { WebSearchRun } from '@/lib/knowhub'

const stages: Record<string,string> = { searching:'搜索网页', screening:'筛选相关来源', reading:'读取网页正文', drafting:'核对回答与引用', saving:'保存引用网页', completed:'检索完成', failed:'本轮未完成', cancelled:'已停止' }
const states: Record<string,string> = { candidate:'候选来源', reading:'正在读取', read:'已读取', skipped:'已跳过 · 未读取', failed:'读取失败', not_cited:'未引用 · 不入库', saved:'已保存', updated:'已保存新版本', reused:'复用已有版本' }
export default function WebSearchDetails({run}:{run:WebSearchRun}) {
  const active=!['completed','failed','cancelled'].includes(run.stage)
  return <details className="kh-web-details" open={active || undefined}>
    <summary><Globe2 size={16}/><strong>联网检索详情</strong><span>{stages[run.stage] || run.stage}</span></summary>
    <div className="kh-web-details-body">
      <p className="kh-muted">搜索词：{run.query}</p>
      <div className="kh-web-counts" aria-live="polite">
        <span>候选 {run.candidate_count}</span><span>已读取 {run.read_count}</span><span>引用 {run.cited_count}</span>
        <span>已保存 {run.saved_count}</span><span>复用 {run.reused_count}</span>
      </div>
      {run.web_status==='failed' && <p className="kh-error">本轮联网未成功；如有回答，仅依据可用资料。</p>}
      {run.warnings.map((warning,i)=><p className="kh-error" key={i}>{warning}</p>)}
      {run.items.map(item=><div className="kh-web-item" key={item.id}>
        <div><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title || item.url}<ExternalLink size={12}/></a><span className="kh-badge">{states[item.status] || item.status}</span></div>
        <small className="kh-muted">{item.url}</small>
        {item.relevance_reason && <p className="kh-muted">筛选判断：{item.relevance_reason}</p>}
        {item.reason && <p>{item.reason}</p>}
        {item.truncated && <small className="kh-muted">受本轮长度预算限制，仅核对部分正文。</small>}
        {item.source_id && <Link className="kh-link-button" href={`/library?source=${encodeURIComponent(item.source_id)}`}>查看已保存资料</Link>}
      </div>)}
      {!run.items.length && !active && <p className="kh-muted">本轮没有可用网页来源。</p>}
      {run.library_id && <Link href={`/library?library=${encodeURIComponent(run.library_id)}&space=personal`}>已归档到个人「联网资料库」</Link>}
      <p className="kh-muted">只有回答实际引用的网页入库。标题与摘要用于读取前筛选，正文仍需核对。</p>
    </div>
  </details>
}
