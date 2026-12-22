'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useKnowhub } from '@/context/KnowhubContext'
import { Citation, date, list, number, Source, useQuery, useResource, KNOWLEDGE_REFRESH_MS } from '@/lib/knowhub'
import { Badge, Empty, ErrorBox, Loading, Markdown, Modal, Title } from './UI'
import Graph from './Graph'
import SourceDrawer from './SourceDrawer'
type Cluster = {
  id: string
  name: string
  description?: string
  summary?: string
  content?: string
  lifecycle?: string
  abstraction_level?: string
  confidence?: number
  hotness?: number
  sources: Source[]
  related_clusters?: { target_cluster_id: string; relation_type?: string }[]
  created_at?: string
  updated_at?: string
}
const lifecycleLabels: Record<string, string> = {
  stable: '稳定',
  emerging: '形成中',
  evolving: '演化中',
  archived: '归档',
  unknown: '未知',
  active: '活跃',
  dormant: '休眠',
}
export function KnowledgePage() {
  const kh = useKnowhub()
  const query = useQuery()
  const [search, setSearch] = useState('')
  const [lifecycle, setLifecycle] = useState('')
  const [abstraction, setAbstraction] = useState('')
  const [view, setView] = useState<'graph' | 'list'>('graph')
  const [graphSelected, setGraphSelected] = useState<Cluster | null>(null)
  const [listModalSelected, setListModalSelected] = useState<Cluster | null>(null)
  const [citation, setCitation] = useState<Citation | null>(null)
  const [libraryId, setLibraryId] = useState('')
  const resource = useResource<Cluster[]>(`/clusters${libraryId ? `?library_id=${libraryId}` : ''}`, KNOWLEDGE_REFRESH_MS, true)
  const updateQuery = (changes: Record<string, string>) => {
    const url = new URL(window.location.href)
    Object.entries(changes).forEach(([key, value]) =>
      value ? url.searchParams.set(key, value) : url.searchParams.delete(key)
    )
    window.history.replaceState(null, '', url)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }
  useEffect(() => {
    setLibraryId(query.get('library') || '')
    setSearch(query.get('q') || '')
    setLifecycle(query.get('lifecycle') || '')
    setAbstraction(query.get('abstraction') || '')
    setView(query.get('view') === 'list' ? 'list' : 'graph')
  }, [query])
  useEffect(() => {
    const id = query.get('cluster')
    if (id && resource.data) setGraphSelected(resource.data.find(c => c.id === id) || null)
  }, [query, resource.data])
  const rows = list(resource.data).filter(
    c =>
      c.name.toLowerCase().includes(search.toLowerCase()) &&
      (!lifecycle || c.lifecycle?.toLowerCase() === lifecycle.toLowerCase()) &&
      (!abstraction || c.abstraction_level === abstraction)
  )
  const visibleSelected = rows.find(c => c.id === graphSelected?.id) || null
  const graph = {
    nodes: rows.map(c => ({ id: c.id, title: c.name, type: 'cluster' })),
    edges: rows.flatMap(c =>
      (c.related_clusters || [])
        .filter(e => rows.some(r => r.id === e.target_cluster_id))
        .map(e => ({
          source: c.id,
          target: e.target_cluster_id,
          type: e.relation_type || 'related',
        }))
    ),
  }
  const selectView = (next: 'graph' | 'list') => {
    setView(next)
    setGraphSelected(null)
    updateQuery({ view: next, cluster: '' })
  }
  return (
    <section className="kh-panel">
      <Title
        title="知识簇"
        description="查看研究过程中积累的知识集合与演化关系。"
        actions={
          <div className="kh-segment">
            <button className={view === 'list' ? 'active' : ''} onClick={() => selectView('list')}>
              列表
            </button>
            <button
              className={view === 'graph' ? 'active' : ''}
              onClick={() => selectView('graph')}
            >
              关系图
            </button>
          </div>
        }
      />
      <div className="kh-toolbar">
        <select
          aria-label="知识库范围"
          value={libraryId}
          onChange={e => {
            setLibraryId(e.target.value)
            updateQuery({ library: e.target.value, cluster: '' })
          }}
        >
          <option value="">全部可访问知识库</option>
          {kh.libraries.map(l => (
            <option key={l.id} value={l.id}>
              {l.space === 'personal' ? '个人 / ' : '公司 / '}
              {l.name}
            </option>
          ))}
        </select>
        <input
          aria-label="搜索知识簇"
          placeholder="搜索知识簇"
          value={search}
          onChange={e => {
            setSearch(e.target.value)
            updateQuery({ q: e.target.value })
          }}
        />
        <select
          aria-label="生命周期筛选"
          value={lifecycle}
          onChange={e => {
            setLifecycle(e.target.value)
            updateQuery({ lifecycle: e.target.value })
          }}
        >
          <option value="">所有生命周期</option>
          {Array.from(
            new Set(
              list(resource.data)
                .map(c => c.lifecycle)
                .filter(Boolean)
            )
          ).map(l => (
            <option value={l} key={l}>
              {lifecycleLabels[l!.toLowerCase()] || l}
            </option>
          ))}
        </select>
        <select
          aria-label="抽象层级筛选"
          value={abstraction}
          onChange={e => {
            setAbstraction(e.target.value)
            updateQuery({ abstraction: e.target.value })
          }}
        >
          <option value="">所有抽象层级</option>
          {Array.from(
            new Set(
              list(resource.data)
                .map(c => c.abstraction_level)
                .filter(Boolean)
            )
          ).map(l => (
            <option value={l} key={l}>
              {l}
            </option>
          ))}
        </select>
        <small className="push">{rows.length} 个知识簇</small>
      </div>
      {resource.error ? (
        <ErrorBox error={resource.error} retry={resource.reload} />
      ) : resource.loading ? (
        <Loading />
      ) : !rows.length ? (
        <Empty title={search || lifecycle || abstraction ? '当前筛选无结果' : '尚未形成知识簇'}>
          <p>带有效引用的成功问答会自动形成知识簇，页面会自动更新。</p>
        </Empty>
      ) : view === 'graph' ? (
        <div className="kh-graph-layout">
          <Graph
            data={graph}
            kind="clusters"
            onSelect={n => {
              const cluster = rows.find(c => c.id === n.id) || null
              setGraphSelected(cluster)
              updateQuery({ cluster: cluster?.id || '' })
            }}
          />
          <aside className="kh-graph-sidebar">
            <h3>知识簇统计</h3>
            <div className="kh-row">
              <span>知识簇总数</span>
              <strong>{rows.length}</strong>
            </div>
            <div className="kh-row">
              <span>关联关系</span>
              <strong>{graph.edges.length}</strong>
            </div>
            <div className="kh-row">
              <span>来源文件</span>
              <strong>{new Set(rows.flatMap(c => (c.sources || []).map(s => s.id))).size}</strong>
            </div>
            {visibleSelected && (
              <ClusterDetails selected={visibleSelected} onSource={setCitation} />
            )}
          </aside>
        </div>
      ) : (
        <div className="kh-table-wrap">
          <table className="kh-table">
            <thead>
              <tr>
                <th>知识簇</th>
                <th>生命周期</th>
                <th>抽象层级</th>
                <th>置信度</th>
                <th>热度</th>
                <th>来源</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(c => (
                <tr key={c.id}>
                  <td>
                    <button className="kh-link-button" onClick={() => setListModalSelected(c)}>
                      {c.name}
                    </button>
                  </td>
                  <td>
                    <Badge
                      value={lifecycleLabels[(c.lifecycle || '').toLowerCase()] || c.lifecycle}
                    />
                  </td>
                  <td>{c.abstraction_level || '未知'}</td>
                  <td>{c.confidence == null ? '未知' : c.confidence.toFixed(2)}</td>
                  <td>{c.hotness == null ? '未知' : c.hotness.toFixed(2)}</td>
                  <td>{c.sources?.length ?? '未知'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="kh-muted" style={{ marginTop: 20 }}>
        置信度与热度是知识簇属性，不代表答案正确率。
      </p>
      {listModalSelected && (
        <Modal title="知识簇详情" drawer onClose={() => setListModalSelected(null)}>
          <h2>{listModalSelected.name}</h2>
          <Markdown>
            {listModalSelected.summary ||
              listModalSelected.description ||
              listModalSelected.content}
          </Markdown>
          <div className="kh-row">
            <span>生命周期</span>
            <span>
              {lifecycleLabels[(listModalSelected.lifecycle || '').toLowerCase()] ||
                listModalSelected.lifecycle ||
                '未知'}
            </span>
          </div>
          <Link
            className="kh-button"
            href={`/?library=${listModalSelected.sources[0]?.library_id || ''}&sources=${listModalSelected.sources.map(s => s.id).join(',')}`}
          >
            就这些来源提问
          </Link>
          <h3 style={{ marginTop: 24 }}>来源资料</h3>
          {listModalSelected.sources?.map(s => (
            <div className="kh-version" key={s.id}>
              <strong>{s.name}</strong>
              <div className="kh-actions">
                <button
                  onClick={() => {
                    setListModalSelected(null)
                    setCitation({ source_id: s.id, version_id: s.current_version })
                  }}
                >
                  查看原文
                </button>
                <Link className="kh-button" href={`/library?library=${s.library_id}&source=${s.id}`}>
                  打开资料
                </Link>
              </div>
            </div>
          ))}
        </Modal>
      )}
      {citation && <SourceDrawer citation={citation} onClose={() => setCitation(null)} />}
    </section>
  )
}
function ClusterDetails({
  selected,
  onSource,
}: {
  selected: Cluster
  onSource: (citation: Citation) => void
}) {
  return (
    <>
      <h3>知识簇详情</h3>
      <h2>{selected.name}</h2>
      <div className="kh-stat-grid">
        <div className="kh-stat">
          <span>置信度</span>
          <strong>{selected.confidence == null ? '—' : selected.confidence.toFixed(2)}</strong>
        </div>
        <div className="kh-stat">
          <span>来源</span>
          <strong>{selected.sources?.length || 0}</strong>
        </div>
      </div>
      <div className="kh-row">
        <span>生命周期</span>
        <Badge
          value={lifecycleLabels[(selected.lifecycle || '').toLowerCase()] || selected.lifecycle}
        />
      </div>
      <h3>摘要</h3>
      <Markdown>
        {selected.summary || selected.description || selected.content || '此知识簇暂无摘要。'}
      </Markdown>
      <h3>来源资料</h3>
      {selected.sources?.map(source => (
        <button
          className="kh-context-item"
          key={source.id}
          onClick={() =>
            onSource({
              source_id: source.id,
              version_id: source.current_version,
              name: source.name,
            })
          }
        >
          {source.name}
        </button>
      ))}
      {!!selected.sources?.length && (
        <Link
          className="kh-button primary"
          style={{ width: '100%', marginTop: 20 }}
          href={
            '/?library=' +
            (selected.sources[0]?.library_id || '') +
            '&sources=' +
            selected.sources.map(source => source.id).join(',')
          }
        >
          发起提问
        </Link>
      )}
    </>
  )
}
export { default as SummaryPage } from './SummaryDashboard'
export { default as UsagePage } from './UsagePage'
