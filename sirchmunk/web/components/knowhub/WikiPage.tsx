'use client'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, FileText, GitBranch, Plus } from 'lucide-react'
import { useKnowhub } from '@/context/KnowhubContext'
import {
  api,
  Citation,
  date,
  errorText,
  Folder,
  list,
  patch,
  post,
  remove,
  Source,
  useQuery,
  useResource,
  Wiki,
} from '@/lib/knowhub'
import {
  CloseButton,
  Confirm,
  Badge,
  Empty,
  ErrorBox,
  Loading,
  Markdown,
  Modal,
  Title,
  useDirty,
} from './UI'
import LanguageContent from './LanguageContent'
import Graph, { GraphData, GraphNode } from './Graph'
import SourceDrawer, { SourceContent } from './SourceDrawer'
import Upload from './Upload'
import GraphDetails from './GraphDetails'
import WikiTree, { TreePage } from './WikiTree'
import { WikiEvidenceRail, WikiTableOfContents } from './WikiReadingExtras'
type Unit = {
  id: string
  section: string
  text: string
  stale: boolean
  editable?: boolean
  dependencies: unknown[]
  citations: Citation[]
}
type Page = Omit<Wiki, 'sources'> & {
  sources: Source[]
  units: Unit[]
  wiki_status: string
  source_status: string
  author_id: string
  job_status?: string
  failed_stage?: string
  status_detail?: string
}
type Revision = {
  id: string
  revision: number
  created_at: string
  content: string
  source_versions?: { source_id: string; version_id: string; name: string; ordinal: number }[]
}
export default function WikiPage() {
  const kh = useKnowhub()
  const query = useQuery()
  const [selected, setSelected] = useState('')
  const [view, setView] = useState('files')
  const [search, setSearch] = useState('')
  const [minimum, setMinimum] = useState(0)
  const [tab, setTab] = useState('wiki')
  const [revision, setRevision] = useState<number | null>(null)
  const [editing, setEditing] = useState(false)
  const editingRef = useRef(false)
  const [draft, setDraft] = useState('')
  const [editBase, setEditBase] = useState<string | number | undefined>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [drawer, setDrawer] = useState<'sources' | 'versions' | 'suggestions' | null>(null)
  const [citation, setCitation] = useState<Citation | null>(null)
  const [node, setNode] = useState<GraphNode | null>(null)
  const [creating, setCreating] = useState(false)
  const [upload, setUpload] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [routeReady, setRouteReady] = useState(false)
  useEffect(() => setRouteReady(true), [])
  const requestedLibrary = query.get('library')
  const scopedLibrary = !routeReady ? null : requestedLibrary
    ? kh.libraries.find(library => library.id === requestedLibrary) || null
    : query.get('source') ? null : kh.library
  const folders = useResource<Folder[]>(scopedLibrary ? `/libraries/${scopedLibrary.id}/folders` : null)
  const pages = useResource<TreePage[]>(scopedLibrary ? `/libraries/${scopedLibrary.id}/wiki-tree` : null, 60000, true)
  const page = useResource<Page>(
    selected && scopedLibrary ? `/wiki/${selected}${revision !== null ? `?revision=${revision}` : ''}` : null,
    editing ? 0 : 8000, true
  )
  const [graphSearch, setGraphSearch] = useState('')
  const [graphOffset, setGraphOffset] = useState(0)
  useEffect(() => {
    const timer = setTimeout(() => { setGraphSearch(search); setGraphOffset(0) }, 300)
    return () => clearTimeout(timer)
  }, [search])
  useEffect(() => { setGraphOffset(0); setNode(null) }, [scopedLibrary?.id, minimum, graphSearch])
  const graph = useResource<GraphData & {has_more?: boolean; next_offset?: number}>(
    scopedLibrary && view === 'graph'
      ? `/libraries/${scopedLibrary.id}/wiki-graph?q=${encodeURIComponent(graphSearch)}&min_evidence=${minimum}&compact=true&limit=20&offset=${graphOffset}`
      : null
  )
  useDirty(editing)
  useEffect(() => { editingRef.current = editing }, [editing])
  useEffect(() => {
    setSelected('')
    setEditing(false)
    setRevision(null)
  }, [scopedLibrary?.id])
  useEffect(() => {
    const id = query.get('page')
    if (id) {
      setSelected(id)
      return
    }
    const source = query.get('source')
    let cancelled = false
    if (source) {
      void api<Source>(`/sources/${source}`)
        .then(s => {
          if (!cancelled && s.page_id) {
            if (s.library_id !== kh.library?.id) kh.selectLibrary(s.library_id, { replace: true })
            const u = new URL(window.location.href)
            u.searchParams.set('library', s.library_id)
            u.searchParams.set('page', s.page_id)
            u.searchParams.delete('source')
            if (!u.searchParams.has('folder')) u.searchParams.set('folder', s.folder_id || '')
            if (!u.searchParams.has('return')) {
              u.searchParams.set('return', `/library?library=${s.library_id}&folder=${s.folder_id || ''}`)
            }
            window.history.replaceState(null, '', u)
            window.dispatchEvent(new PopStateEvent('popstate'))
          }
        })
        .catch(e => { if (!cancelled) setError(errorText(e)) })
    }
    return () => { cancelled = true }
  }, [query])
  const select = (id: string) => {
    if (editingRef.current && !window.confirm('放弃未保存的人工补充？')) return
    setSelected(id)
    setEditing(false)
    setRevision(null)
    setTab('wiki')
    const u = new URL(window.location.href)
    u.searchParams.set('page', id)
    u.searchParams.delete('source')
    window.history.replaceState(null, '', u)
  }
  const openCitation = (c: Citation) => {
    setDrawer(null)
    setNode(null)
    setCitation(c)
  }
  const close = () => {
    setDrawer(null)
    setCitation(null)
    setNode(null)
  }
  const save = async (suggestion = false) => {
    setBusy(true)
    setError('')
    try {
      const result = await patch<{ status?: string }>(`/wiki/${selected}`, {
        revision: editBase,
        units: [
          {
            text: draft,
            dependencies: (page.data?.units || [])
              .filter(u => suggestion || u.editable)
              .flatMap(u => u.dependencies),
          },
        ],
        suggestion,
      })
      setEditing(false)
      await page.reload()
      await pages.reload()
      kh.notify(result.status === 'suggested' ? '编辑建议已提交' : '人工补充已保存')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const p = page.data?.id === selected && page.data.library_id === scopedLibrary?.id ? page.data : null
  const treePages = pages.data?.every(entry => entry.library_id === scopedLibrary?.id) ? pages.data : null
  const retrySource = async () => {
    if (!p?.source_id) return
    setBusy(true)
    setError('')
    try {
      await post(`/sources/${p.source_id}/retry`, {})
      await page.reload()
      await pages.reload()
      kh.notify('已重新加入处理队列')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  // QA-03:展示层合并同文本的自动单元(兼容存量数据),引用保留全部出处;人工补充排在最前
  const displayUnits = useMemo(() => {
    const units = p?.units ?? []
    type Unit = (typeof units)[number]
    const manual: Unit[] = []
    const auto: Unit[] = []
    const byText = new Map<string, Unit>()
    for (const unit of units) {
      if (unit.section === 'manual') {
        manual.push(unit)
        continue
      }
      const key = unit.text.replace(/\s+/g, '')
      const existing = byText.get(key)
      if (existing) {
        const seen = new Set(existing.citations.map(c => c.block_id || c.excerpt || ''))
        for (const citation of unit.citations) {
          if (!seen.has(citation.block_id || citation.excerpt || '')) existing.citations.push(citation)
        }
      } else {
        const copy = { ...unit, citations: [...unit.citations] }
        byText.set(key, copy)
        auto.push(copy)
      }
    }
    return [...manual, ...auto]
  }, [p?.units])
  const returnFolder =
    query.get('folder') || p?.sources?.find(s => s.id === p.source_id)?.folder_id || ''
  return (
    <div className="kh-split">
      <aside className="kh-panel kh-context">
        <button
          className="primary"
          disabled={!kh.library?.permissions.upload}
          onClick={() => setCreating(true)}
        >
          <Plus size={16} />
          新建主题 / 卡片
        </button>
        <input
          aria-label="搜索 Wiki"
          placeholder="搜索 Wiki"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <select
          aria-label="Wiki knowledge base"
          value={kh.library?.id || ''}
          onChange={e => kh.selectLibrary(e.target.value)}
        >
          {kh.libraries.map(l => (
            <option key={l.id} value={l.id}>
              {l.space === 'personal' ? '个人 / ' : '公司 / '}
              {l.name}
            </option>
          ))}
        </select>
        {pages.error ? (
          <ErrorBox error={pages.error} retry={pages.reload} />
        ) : !error && (pages.loading || !!query.get('source')) && !treePages ? (
          <Loading />
        ) : (
          <WikiTree
            pages={list(treePages)}
            folders={list(folders.data)}
            key={scopedLibrary?.id}
            sources={[]}
            selected={selected}
            search={search}
            onSelect={select}
            libraryId={scopedLibrary?.id || ''}
          />
        )}
      </aside>
      <section className="kh-panel">
        <Title
          title="Wiki"
          description="从资料到观点，每一条结论都能回到原文。"
          actions={
            <>
              <button disabled={!kh.library?.permissions.upload} onClick={() => setUpload(true)}>
                添加资料
              </button>
              <div className="kh-segment">
                <button
                  className={view === 'files' ? 'active' : ''}
                  onClick={() => setView('files')}
                >
                  文件结构
                </button>
                <button
                  className={view === 'graph' ? 'active' : ''}
                  onClick={() => setView('graph')}
                >
                  <GitBranch size={15} />
                  Wiki 图谱
                </button>
              </div>
            </>
          }
        />
        {error && <ErrorBox error={error} />}{' '}
        {view === 'graph' ? (
          <>
            <div className="kh-toolbar">
              <input
                aria-label="搜索图谱"
                placeholder="搜索节点"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              <label>
                最低证据数{' '}
                <input
                  type="number"
                  min="0"
                  value={minimum}
                  onChange={e => setMinimum(Math.max(0, Number(e.target.value)))}
                  style={{ width: 80 }}
                />
              </label>
            </div>
            {graph.error ? (
              <ErrorBox error={graph.error} retry={graph.reload} />
            ) : graph.loading ? (
              <Loading />
            ) : graph.data ? (
              <div>
                <div className="kh-toolbar">
                  <span className="kh-muted">每批最多 20 个主题，点击节点查看原文与引用。</span>
                  <button disabled={!graphOffset} onClick={() => {setNode(null); setGraphOffset(Math.max(0, graphOffset - 20))}}>上一批主题</button>
                  <button disabled={!graph.data.has_more} onClick={() => {setNode(null); setGraphOffset(graph.data!.next_offset || 0)}}>下一批主题</button>
                </div>
                {!graph.data.nodes.length && <p className="kh-muted">当前范围尚无匹配的 Wiki 主题或卡片。已导入的原文可在文件结构中浏览、提问；图谱在创建主题并关联来源后显示。</p>}
              <div className="kh-graph-layout">
                <Graph
                  data={graph.data}
                  onSelect={n => {
                    setCitation(null)
                    setDrawer(null)
                    setNode(n)
                  }}
                />
                <aside className="kh-graph-sidebar">
                  <h3>节点详情</h3>
                  {node ? (
                    <>
                      <h2>{node.title}</h2>
                      <GraphDetails node={node} onSource={openCitation} />
                      {node.page_id && (
                        <button
                          className="primary"
                          style={{ width: '100%', marginTop: 18 }}
                          onClick={() => {
                            select(node.page_id!)
                            setView('files')
                            close()
                          }}
                        >
                          打开 Wiki
                        </button>
                      )}
                      {node.type === 'source' && (
                        <button
                          style={{ marginTop: 18 }}
                          onClick={() =>
                            openCitation({ source_id: node.id, version_id: node.version_id })
                          }
                        >
                          查看原文
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="kh-muted">点击图中节点，查看主题、来源和证据。</p>
                      <div className="kh-stat-grid">
                        <div className="kh-stat">
                          <span>节点</span>
                          <strong>{graph.data.nodes.length}</strong>
                        </div>
                        <div className="kh-stat">
                          <span>关系</span>
                          <strong>{graph.data.edges.length}</strong>
                        </div>
                      </div>
                    </>
                  )}
                </aside>
              </div>
              </div>
            ) : (
              <Empty title="请先选择知识库" />
            )}
          </>
        ) : !error && !selected && query.get('source') && !scopedLibrary ? (
          <Loading />
        ) : !selected ? (
          <Empty title="选择一篇 Wiki 开始阅读">
            <Link href="/library">去知识库添加资料</Link>
          </Empty>
        ) : page.error ? (
          <ErrorBox error={page.error} retry={page.reload} />
        ) : page.loading && !page.data ? (
          <Loading />
        ) : p ? (
          <div className="kh-wiki-content-grid">
            <WikiTableOfContents units={displayUnits} />
            <div className="kh-reading">
              <div className="kh-reading-header">
                <Link
                  href={
                    query.get('return')?.startsWith('/library?')
                      ? query.get('return')!
                      : `/library?library=${p.library_id}&folder=${returnFolder}`
                  }
                >
                  返回资料列表
                </Link>
                <h1 style={{ marginTop: 16 }}>{p.title}</h1>
                <div className="kh-toolbar">
                  <Badge value={p.wiki_status} />
                  <small>
                    Wiki 修订 {p.revision} · {date(p.updated_at)}
                  </small>
                  <Link
                    className="kh-button push"
                    href={`/?library=${p.library_id}${p.source_id ? `&source=${p.source_id}` : ''}`}
                  >
                    就此提问
                  </Link>
                </div>
                {p.source_status === 'failed' && (
                  <div className="kh-error" role="alert">
                    <strong>原文处理失败</strong>
                    <span>
                      {p.failed_stage ? `阶段：${p.failed_stage}。` : ''}
                      {p.status_detail || '请检查文件内容后重试。'}
                    </span>
                    {p.source_id && <button disabled={busy} onClick={() => void retrySource()}>{busy ? '提交中…' : '重新处理'}</button>}
                  </div>
                )}
                {p.wiki_status === 'blocked' && p.source_status !== 'failed' && (
                  <div className="kh-error" role="status">
                    原文已保存，Wiki 尚未生成；可以先查看原件，模型配置完成后会自动继续。
                  </div>
                )}
                {revision !== null && (
                  <div className="kh-error">
                    正在阅读历史 Wiki 修订，不改变当前原文版本。
                    <button onClick={() => setRevision(null)}>返回最新</button>
                  </div>
                )}
                <div className="kh-actions">
                  <button
                    onClick={() => {
                      close()
                      setDrawer('sources')
                    }}
                  >
                    来源与证据
                  </button>
                  <button
                    onClick={() => {
                      close()
                      setDrawer('versions')
                    }}
                  >
                    版本
                  </button>
                  <button
                    onClick={() => {
                      close()
                      setDrawer('suggestions')
                    }}
                  >
                    编辑建议
                  </button>
                  {p.kind !== 'file' &&
                    (kh.user?.role === 'admin' || kh.library?.space === 'personal') && (
                      <button className="danger" onClick={() => setDeleting(true)}>
                        删除页面
                      </button>
                    )}
                  {revision === null && kh.user?.active && (
                    <button
                      disabled={editing}
                      onClick={() => {
                        setEditing(true)
                        setEditBase(p.revision)
                        setDraft(
                          p.units
                            .filter(
                              u => u.section === 'manual' && (u.editable || !p.permissions?.edit)
                            )
                            .map(u => u.text)
                            .join('\n\n')
                        )
                      }}
                    >
                      {p.permissions?.edit ? '编辑人工补充' : '提出编辑建议'}
                    </button>
                  )}
                </div>
              </div>
              <div className="kh-tabs">
                <button className={tab === 'wiki' ? 'active' : ''} onClick={() => setTab('wiki')}>
                  Wiki
                </button>
                {p.source_id && (
                  <button
                    className={tab === 'original' ? 'active' : ''}
                    onClick={() => setTab('original')}
                  >
                    原文
                  </button>
                )}
              </div>
              {tab === 'original' && p.source_id ? (
                <SourceContent citation={{ source_id: p.source_id }} />
              ) : editing ? (
                <div className="kh-form">
                  <p className="kh-muted">
                    AI 内容独立维护；这里只编辑当前有权阅读的人工补充。保存冲突时保留草稿。
                  </p>
                  <textarea
                    aria-label="人工补充 Markdown"
                    rows={18}
                    value={draft}
                    onChange={e => setDraft(e.target.value)}
                  />
                  {error && <ErrorBox error={error} />}
                  <div className="kh-actions">
                    <button
                      onClick={() => {
                        if (window.confirm('放弃未保存的人工补充？')) setEditing(false)
                      }}
                    >
                      取消
                    </button>
                    <button
                      disabled={busy}
                      className="primary"
                      onClick={() => void save(!p.permissions?.edit)}
                    >
                      {busy ? '正在保存…' : p.permissions?.edit ? '保存人工补充' : '提交建议'}
                    </button>
                    <button onClick={() => void page.reload()}>读取最新修订（保留草稿）</button>
                  </div>
                </div>
              ) : displayUnits.length ? (
                <LanguageContent contentRef={{kind:'wiki',id:p.id,scope:'body',context:p.revision!==undefined?{revision:p.revision}:{}}} text={p.content || p.units.map(u=>u.text).join('\n\n')} label="当前 Wiki 修订">
                {({actions,renderText})=><><div className="kh-language-bar">{actions}</div>
                  {displayUnits.some(u => u.section === 'manual') && (
                    <section className="kh-version kh-wiki-intro">
                      <h2>主题导读</h2>
                      {displayUnits.filter(u => u.section === 'manual').map(u => <Markdown key={u.id}>{renderText(u.text)}</Markdown>)}
                    </section>
                  )}
                {displayUnits.filter(u => u.section !== 'manual').map(u => (
                  <section key={u.id} className="kh-version">
                    {!u.stale && u.section !== 'manual' && u.citations.length > 1 && (
                      <small className="kh-muted">相同事实,{u.citations.length} 处原文出处</small>
                    )}
                    {u.stale && <p className="kh-text-error">来源已更新，请核对这段补充。</p>}
                    <Markdown>{renderText(u.text)}</Markdown>
                    {u.citations.length > 3 ? (
                      <details className="kh-citations-fold">
                        <summary>原文证据 {u.citations.length} 处</summary>
                        <div className="kh-citations">
                          {u.citations.map((c, i) => (
                            <button key={i} onClick={() => openCitation(c)}>
                              [{i + 1}] {c.name || c.source_name || '原文证据'}
                            </button>
                          ))}
                        </div>
                      </details>
                    ) : (
                      <div className="kh-citations">
                        {u.citations.map((c, i) => (
                          <button key={i} onClick={() => openCitation(c)}>
                            [{i + 1}] 原文证据
                          </button>
                        ))}
                      </div>
                    )}
                  </section>
                ))}
                </>}
                </LanguageContent>
              ) : (
                <Empty title="Wiki 正文尚未生成">
                  <p>原文索引完成后仍可提问；处理状态与失败重试请查看通知。</p>
                </Empty>
              )}
            </div>
            <WikiEvidenceRail
              sources={p.sources || []}
              citations={(p.units || []).flatMap(unit => unit.citations || [])}
              onSource={openCitation}
            />
          </div>
        ) : null}
      </section>
      {upload && kh.library && (
        <Upload
          libraryId={kh.library.id}
          folderId={query.get('folder') || ''}
          folders={list(folders.data)}
          onDone={() => void pages.reload()}
          onClose={() => setUpload(false)}
        />
      )}{' '}
      {deleting && p && (
        <Confirm
          title="删除此页面？"
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await remove(`/wiki/${p.id}`)
            setSelected('')
            await pages.reload()
          }}
        >
          删除主题或卡片，不删除原始资料。
        </Confirm>
      )}{' '}
      {citation && <SourceDrawer citation={citation} onClose={close} />}{' '}
      {drawer && p && (
        <Modal
          drawer
          title={
            drawer === 'sources' ? '来源与证据' : drawer === 'versions' ? '版本历史' : '编辑建议'
          }
          onClose={close}
        >
          {drawer === 'sources' ? (
            <>
              {p.sources.map(s => (
                <div key={s.id} className="kh-row">
                  <div>
                    <strong>{s.name}</strong>
                    <p className="kh-muted">当前文件版本 {s.current_version}</p>
                  </div>
                  <button
                    onClick={() =>
                      openCitation({ source_id: s.id, version_id: s.current_version, name: s.name })
                    }
                  >
                    核对原文
                  </button>
                </div>
              ))}
              {!p.sources.length && <Empty title="暂无可读来源" />}
            </>
          ) : drawer === 'versions' ? (
            <Versions
              page={p}
              onRead={r => {
                setRevision(r)
                close()
              }}
              onSource={openCitation}
            />
          ) : (
            <Suggestions page={p} onDone={page.reload} />
          )}
        </Modal>
      )}
      {node && view !== 'graph' && (
        <Modal title={node.type === 'conflict' ? '来源冲突' : '节点详情'} drawer onClose={close}>
          <h2>{node.title}</h2>
          <GraphDetails node={node} onSource={openCitation} />
          {node.page_id && (
            <button
              className="primary"
              style={{ marginTop: 20 }}
              onClick={() => {
                select(node.page_id!)
                setView('files')
                close()
              }}
            >
              打开 Wiki
            </button>
          )}
          {node.type === 'source' && (
            <button
              style={{ marginTop: 20, marginLeft: 8 }}
              onClick={() => openCitation({ source_id: node.id, version_id: node.version_id })}
            >
              查看原文
            </button>
          )}
        </Modal>
      )}
      {creating && kh.library && (
        <CreatePage
          libraryId={kh.library.id}
          onClose={() => setCreating(false)}
          onDone={async id => {
            setCreating(false)
            await pages.reload()
            select(id)
          }}
        />
      )}
    </div>
  )
}
function Versions({
  page,
  onRead,
  onSource,
}: {
  page: Page
  onRead: (revision: number) => void
  onSource: (c: Citation) => void
}) {
  const [tab, setTab] = useState('wiki')
  const revisions = useResource<Revision[]>(`/wiki/${page.id}/revisions`)
  const files = useResource<{ id: string; ordinal: number; status: string; created_at: string }[]>(
    page.source_id ? `/sources/${page.source_id}/versions` : null
  )
  return (
    <>
      <div className="kh-tabs">
        <button className={tab === 'wiki' ? 'active' : ''} onClick={() => setTab('wiki')}>
          Wiki 修订
        </button>
        {page.source_id && (
          <button className={tab === 'file' ? 'active' : ''} onClick={() => setTab('file')}>
            文件版本
          </button>
        )}
      </div>
      {tab === 'wiki' ? (
        revisions.error ? (
          <ErrorBox error={revisions.error} />
        ) : (
          list(revisions.data).map(r => (
            <div key={r.id} className="kh-version">
              <h3>Wiki 修订 {r.revision}</h3>
              <p className="kh-muted">{date(r.created_at)}</p>
              <button onClick={() => onRead(r.revision)}>阅读此修订</button>
              {r.source_versions?.map(v => (
                <p key={v.source_id + v.version_id}>
                  <button
                    className="kh-link-button"
                    onClick={() =>
                      onSource({ source_id: v.source_id, version_id: v.version_id, name: v.name })
                    }
                  >
                    {v.name} · 文件版本 {v.ordinal}
                  </button>
                </p>
              ))}
            </div>
          ))
        )
      ) : files.error ? (
        <ErrorBox error={files.error} />
      ) : (
        list(files.data).map(v => (
          <div key={v.id} className="kh-version">
            <h3>文件版本 {v.ordinal}</h3>
            <p className="kh-muted">{date(v.created_at)}</p>
            <Badge value={v.status} />
            <br />
            <button onClick={() => onSource({ source_id: page.source_id!, version_id: v.id })}>
              查看此版本原文
            </button>
          </div>
        ))
      )}
    </>
  )
}
function Suggestions({ page, onDone }: { page: Page; onDone: () => Promise<void> }) {
  const resource = useResource<
    {
      id: string
      status: string
      created_at: string
      units?: { text: string }[]
      units_json?: string
    }[]
  >(`/wiki/${page.id}/suggestions`)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  return (
    <>
      {error && <ErrorBox error={error} />}{' '}
      {resource.error ? (
        <ErrorBox error={resource.error} />
      ) : resource.loading ? (
        <Loading />
      ) : !list(resource.data).length ? (
        <Empty title="暂无编辑建议" />
      ) : (
        list(resource.data).map(s => (
          <div key={s.id} className="kh-version">
            <Badge value={s.status} />
            <small>{date(s.created_at)}</small>
            {s.units?.map((u, i) => (
              <Markdown key={i}>{u.text}</Markdown>
            ))}
            {page.permissions?.edit && s.status === 'pending' && (
              <div className="kh-actions">
                {[
                  ['accept', '接受'],
                  ['reject', '拒绝'],
                ].map(([decision, label]) => (
                  <button
                    key={decision}
                    disabled={busy === s.id}
                    onClick={async () => {
                      setBusy(s.id)
                      try {
                        await post(`/wiki/${page.id}/suggestions/${s.id}`, {
                          decision,
                          revision: page.revision,
                        })
                        await resource.reload()
                        await onDone()
                      } catch (e) {
                        setError(errorText(e))
                      } finally {
                        setBusy('')
                      }
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))
      )}
    </>
  )
}
export function CreatePage({
  libraryId,
  onClose,
  onDone,
  initialContent = '',
  initialSources = [],
}: {
  libraryId: string
  onClose: () => void
  onDone: (id: string) => void
  initialContent?: string
  initialSources?: string[]
}) {
  const [kind, setKind] = useState(initialContent ? 'card' : 'topic')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState(initialContent)
  const [ids, setIds] = useState(initialSources)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sourceSearch, setSourceSearch] = useState('')
  const [sourceQuery, setSourceQuery] = useState('')
  const [sourcePage, setSourcePage] = useState(1)
  useEffect(() => {
    const timer = setTimeout(() => { setSourceQuery(sourceSearch); setSourcePage(1) }, 300)
    return () => clearTimeout(timer)
  }, [sourceSearch])
  const sources = useResource<{items: Source[]; total: number}>(`/libraries/${libraryId}/sources?page=${sourcePage}&page_size=50&q=${encodeURIComponent(sourceQuery)}`)
  return (
    <Modal title="新建主题 / 知识卡片" dirty={!!title || !!content} onClose={onClose}>
      <form
        className="kh-form"
        onSubmit={async e => {
          e.preventDefault()
          setBusy(true)
          try {
            const p = await post<Wiki>(`/libraries/${libraryId}/wiki`, {
              title,
              kind,
              source_ids: ids,
              content,
            })
            onDone(p.id)
          } catch (e) {
            setError(errorText(e))
          } finally {
            setBusy(false)
          }
        }}
      >
        <label className="kh-field">
          <span>类型</span>
          <select value={kind} onChange={e => setKind(e.target.value)}>
            <option value="topic">Wiki 主题</option>
            <option value="card">知识卡片</option>
          </select>
        </label>
        <label className="kh-field">
          <span>名称</span>
          <input required value={title} onChange={e => setTitle(e.target.value)} />
        </label>
        <label className="kh-field">
          <span>人工补充 {kind === 'card' ? '（必填）' : '（可选）'}</span>
          <textarea
            required={kind === 'card'}
            rows={5}
            value={content}
            onChange={e => setContent(e.target.value)}
          />
        </label>
        <p>明确选择来源，新增资料不会自动扩大主题范围。已选 {ids.length} 个来源。</p>
        <input aria-label="搜索关联来源" placeholder="搜索来源文件名" value={sourceSearch} onChange={e => setSourceSearch(e.target.value)} />
        <div className="kh-toolbar">
          <button type="button" disabled={sourcePage <= 1 || sources.loading} onClick={() => setSourcePage(n => n - 1)}>上一页来源</button>
          <span>第 {sourcePage} 页 · 共 {sources.data?.total || 0} 个来源</span>
          <button type="button" disabled={sources.loading || sourcePage * 50 >= (sources.data?.total || 0)} onClick={() => setSourcePage(n => n + 1)}>下一页来源</button>
        </div>
        {sources.error && <ErrorBox error={sources.error} />}{' '}
        {list(sources.data)
          .filter(s => s.current_version)
          .map(s => (
            <label className="kh-check" key={s.id}>
              <input
                type="checkbox"
                checked={ids.includes(s.id)}
                onChange={() =>
                  setIds(old => (old.includes(s.id) ? old.filter(v => v !== s.id) : [...old, s.id]))
                }
              />
              {s.name}
            </label>
          ))}
        {error && <ErrorBox error={error} />}
        <div className="kh-form-actions">
          <CloseButton />
          <button className="primary" disabled={busy || !ids.length}>
            {busy ? '正在创建…' : '创建'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
