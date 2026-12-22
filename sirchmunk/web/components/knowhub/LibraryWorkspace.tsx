'use client'
import Link from 'next/link'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import {
  ChevronDown,
  ChevronRight,
  FileText,
  FolderClosed,
  FolderPlus,
  Grid2X2,
  List as ListIcon,
  Plus,
  UploadCloud,
} from 'lucide-react'
import { useKnowhub } from '@/context/KnowhubContext'
import { bytes, date, errorText, Folder, list, post, Source, useQuery, useResource } from '@/lib/knowhub'
import { Badge, Empty, ErrorBox, Loading, Modal, Title } from './UI'
import { Action, LibraryAction } from './LibraryPage'
import SourcePreview from './SourcePreview'
import Upload from './Upload'
import GlassFolder, { hashString } from '@/components/ui/glass-folder-cards'
import styles from './LibraryFolders.module.css'

const folderColors = ['#e3ecf6']

type LibraryFilter = 'all' | 'mine' | 'shared'
type SourcePage = {items: Source[]; total: number; page: number; page_size: number; folder_previews: Record<string,{total: number; items: Source[]}>}
export default function LibraryWorkspace() {
  const kh = useKnowhub()
  const query = useQuery()
  const [libraryId, setLibraryId] = useState('')
  const [folderId, setFolderId] = useState('')
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [librarySearch, setLibrarySearch] = useState('')
  const [view, setView] = useState<'list' | 'grid'>('list')
  const [action, setAction] = useState<Action | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [upload, setUpload] = useState<{ source?: Source } | null>(null)
  const [preview, setPreview] = useState<Source | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<string[]>([])
  const [retrying, setRetrying] = useState('')
  const retrySource = async (item: Source) => {
    setRetrying(item.id)
    try {
      await post(`/sources/${item.id}/retry`, {})
      await refresh()
    } catch (e) {
      kh.notify(errorText(e))
    } finally {
      setRetrying('')
    }
  }
  useEffect(() => {
    setLibraryId(query.get('library') || '')
    setFolderId(query.get('folder') || '')
    setSearch(query.get('q') || '')
  }, [query])
  const linkedSourceId = query.get('source') || ''
  const linkedSource = useResource<Source>(kh.user && linkedSourceId ? `/sources/${encodeURIComponent(linkedSourceId)}` : null)
  useEffect(() => {
    if (!linkedSourceId || linkedSource.data?.id !== linkedSourceId) return
    setLibraryId(linkedSource.data.library_id)
    setFolderId(linkedSource.data.folder_id || '')
    setPreview(linkedSource.data)
  }, [linkedSourceId, linkedSource.data])
  useEffect(() => {if (linkedSource.error) kh.notify(linkedSource.error)}, [linkedSource.error])
  const library = kh.libraries.find(item => item.id === libraryId)
  const folders = useResource<Folder[]>(
    library ? `/libraries/${library.id}/folders?refresh=${kh.refreshKey}` : null
  )
  useEffect(() => { setPage(1); setSelected([]) }, [libraryId,folderId,search])
  const sourceQuery = new URLSearchParams({page:String(page),page_size:'100',q:search,previews:view==='grid'?'1':'0'})
  if (folderId) sourceQuery.set('folder_id',folderId)
  const sources = useResource<SourcePage>(library ? `/libraries/${library.id}/sources?${sourceQuery}` : null, 7000, true)
  const available = kh.libraries.filter(item =>
    filter === 'all' || filter === 'mine'
      ? filter === 'all' || item.owner_id === kh.user?.id
      : item.space === 'company' && item.owner_id !== kh.user?.id
  )
  const visibleLibraries = available.filter(item =>
    item.name.toLocaleLowerCase().includes(librarySearch.toLocaleLowerCase())
  )
  const chooseLibrary = (id: string) => {
    setLibraryId(id)
    setFolderId('')
    setSearch('')
    setSelected([])
    kh.selectLibrary(id)
  }
  const chooseFolder = (id: string) => {
    setFolderId(id)
    setSearch('')
    setSelected([])
    const url = new URL(window.location.href)
    if (id) url.searchParams.set('folder', id)
    else url.searchParams.delete('folder')
    url.searchParams.delete('q')
    window.history.pushState(null, '', url)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }
  const showOverview = () => {
    setLibraryId('')
    setFolderId('')
    setSearch('')
    setSelected([])
    const url = new URL(window.location.href)
    url.searchParams.delete('library')
    url.searchParams.delete('folder')
    url.searchParams.delete('q')
    url.searchParams.delete('page')
    window.history.pushState(null, '', url)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }
  const refresh = async () => {
    await Promise.all([folders.reload(), sources.reload(), kh.refresh()])
    kh.changed()
  }
  const current = folders.data?.find(item => item.id === folderId)
  const permission = current?.permissions || library?.permissions
  const folderById = useMemo(
    () => new Map(list(folders.data).map(folder => [folder.id, folder])),
    [folders.data]
  )
  const folderPath = (id?: string | null) => {
    const path: string[] = []
    let cursor = id ? folderById.get(id) : undefined
    const seen = new Set<string>()
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id)
      path.unshift(cursor.name)
      cursor = cursor.parent_id ? folderById.get(cursor.parent_id) : undefined
    }
    return path.join(' / ')
  }
  const folderChain = (id?: string | null): string[] => {
    const chain: string[] = []
    let cursor = id ? folderById.get(id) : undefined
    const seen = new Set<string>()
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id)
      chain.unshift(cursor.id)
      cursor = cursor.parent_id ? folderById.get(cursor.parent_id) : undefined
    }
    return chain
  }
  const displayFolders = list(folders.data).map(folder => ({
    ...folder,
    name: folderPath(folder.id) || folder.name,
  }))
  const childFolders = list(folders.data).filter(
    item =>
      (item.parent_id || '') === folderId &&
      item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())
  )
  const rows = list(sources.data?.items)
  const total = sources.data?.total || 0
  const currentPage = sources.data?.page || page
  const pageCount = Math.max(1,Math.ceil(total/100))
  const toggleSelected = (id: string) =>
    setSelected(old => (old.includes(id) ? old.filter(value => value !== id) : [...old, id]))
  const renderFolder = (folder: Folder, depth: number): React.ReactNode => {
    const open = expanded.has(folder.id)
    const children = list(folders.data).filter(item => item.parent_id === folder.id)
    return (
      <div key={folder.id}>
        <div
          className={'kh-library-tree-row ' + (folderId === folder.id ? 'active' : '')}
          style={{ paddingLeft: 12 + depth * 15 }}
        >
          <button
            className="kh-tree-toggle"
            aria-label={`${open ? '收起' : '展开'}${folder.name}`}
            onClick={() =>
              setExpanded(old => {
                const next = new Set(old)
                open ? next.delete(folder.id) : next.add(folder.id)
                return next
              })
            }
          >
            {children.length ? open ? <ChevronDown size={15} /> : <ChevronRight size={15} /> : null}
          </button>
          <button className="kh-tree-title" onClick={() => chooseFolder(folder.id)}>
            <FolderClosed size={16} />
            <span>{folder.name}</span>
          </button>
        </div>
        {open && children.map(child => renderFolder(child, depth + 1))}
      </div>
    )
  }
  const returnUrl = library
    ? `/library?library=${library.id}${folderId ? `&folder=${folderId}` : ''}${search ? `&q=${encodeURIComponent(search)}` : ''}`
    : ''
  return (
    <div className="kh-split kh-library-workspace">
      <aside className="kh-panel kh-context">
        <button className="primary" disabled={!kh.user?.active} onClick={() => setCreateOpen(true)}>
          <Plus size={17} />
          新建知识库
        </button>
        <input
          aria-label="搜索知识库"
          placeholder="搜索知识库"
          value={librarySearch}
          onChange={event => setLibrarySearch(event.target.value)}
        />
        <button
          className={'kh-context-item ' + (!library && filter === 'all' ? 'active' : '')}
          onClick={() => {
            setFilter('all')
            showOverview()
          }}
        >
          全部知识库 <small>{kh.libraries.length}</small>
        </button>
        <button
          className={'kh-context-item ' + (!library && filter === 'mine' ? 'active' : '')}
          onClick={() => {
            setFilter('mine')
            showOverview()
          }}
        >
          我创建的{' '}
          <small>{kh.libraries.filter(item => item.owner_id === kh.user?.id).length}</small>
        </button>
        <button
          className={'kh-context-item ' + (!library && filter === 'shared' ? 'active' : '')}
          onClick={() => {
            setFilter('shared')
            showOverview()
          }}
        >
          与我共享{' '}
          <small>
            {
              kh.libraries.filter(item => item.space === 'company' && item.owner_id !== kh.user?.id)
                .length
            }
          </small>
        </button>
        {(['company', 'personal'] as const).map(space => (
          <div key={space} className="kh-library-tree-group">
            <h3>{space === 'company' ? '公司知识库' : '个人知识库'}</h3>
            {available
              .filter(
                item =>
                  item.space === space &&
                  item.name.toLocaleLowerCase().includes(librarySearch.toLocaleLowerCase())
              )
              .map(item => (
                <div key={item.id}>
                  <button
                    className={'kh-context-item ' + (libraryId === item.id ? 'active' : '')}
                    onClick={() => chooseLibrary(item.id)}
                  >
                    <FolderClosed size={16} />
                    <span>{item.name}</span>
                  </button>
                  {libraryId === item.id && (
                    <div className="kh-library-tree">
                      <button
                        className={'kh-library-tree-row ' + (!folderId ? 'active' : '')}
                        onClick={() => chooseFolder('')}
                      >
                        <span>全部文件</span>
                      </button>
                      {list(folders.data)
                        .filter(folder => !folder.parent_id)
                        .map(folder => renderFolder(folder, 0))}
                    </div>
                  )}
                </div>
              ))}
          </div>
        ))}
      </aside>
      <section className={`kh-panel ${styles.opening}`} key={`${libraryId}:${folderId}`}>

        {!library ? (
          <>
            <Title title="知识库" description="选择个人或公司知识库，再浏览其中的文件夹与资料。" />
            <div className={styles.grid}>
              {visibleLibraries.map((item, index) => (
                <article key={item.id} className={styles.card}>
                  <GlassFolder
                    label={item.name}
                    onActivate={() => chooseLibrary(item.id)}
                    meta={item.space === 'personal' ? '个人知识库' : item.public ? '公司公共库' : '公司受限库'}
                    art="none" material="solid" style={{'--gf-color': folderColors[index % folderColors.length]} as CSSProperties}
                    seed={hashString(item.id) % 17}
                    width={280}
                    appear={false}
                  />
                  <p className={styles.description}>{item.description || '进入知识库查看文件夹与资料'}</p>
                  <button className={styles.enter} onClick={() => chooseLibrary(item.id)} aria-label={`进入知识库：${item.name}`}>
                    进入知识库 <ChevronRight size={15} />
                  </button>
                </article>
              ))}
              {!visibleLibraries.length && <Empty title={librarySearch ? '没有匹配的知识库' : '此处还没有知识库'} />}
            </div>
          </>
        ) : (
          <>
            <div className="kh-breadcrumb">
              <button onClick={showOverview}>知识库</button>
              <span>/</span>
              <span>{library.space === 'personal' ? '个人' : '公司'}</span>
              <span>/</span>
              <button onClick={() => chooseFolder('')}>{library.name}</button>
              {/* UX-01:面包屑列出完整祖先链,每层可返回 */}
              {folderId &&
                folderChain(folderId).map((target, index, chain) => {
                  const name = folderById.get(target)?.name || ''
                  return (
                    <span key={target} style={{ display: 'inline-flex', gap: 4 }}>
                      <span>/</span>
                      {index === chain.length - 1 ? (
                        <strong>{name}</strong>
                      ) : (
                        <button onClick={() => chooseFolder(target)}>{name}</button>
                      )}
                    </span>
                  )
                })}
            </div>
            <Title
              title={current?.name || library.name}
              description={library.description || '按文件夹浏览原件，点击文件名可预览。'}
              actions={
                <>
                  {(library.owner_id === kh.user?.id ||
                    (library.space === 'company' && kh.user?.role === 'admin')) && (
                    <button onClick={() => setAction({ kind: 'library-edit', library })}>
                      知识库设置
                    </button>
                  )}
                  <button
                    disabled={!permission?.upload}
                    onClick={() => setAction({ kind: 'folder-create' })}
                  >
                    <FolderPlus size={16} />
                    新建文件夹
                  </button>
                  <button
                    className="primary"
                    disabled={!permission?.upload}
                    onClick={() => setUpload({})}
                  >
                    <UploadCloud size={16} />
                    上传文件
                  </button>
                </>
              }
            />
            <div className="kh-toolbar kh-library-toolbar">
              <input
                aria-label="搜索当前目录"
                placeholder="搜索当前目录"
                value={search}
                onChange={event => {
                  const value = event.target.value
                  setSearch(value)
                  const url = new URL(window.location.href)
                  if (value) url.searchParams.set('q', value)
                  else url.searchParams.delete('q')
                  window.history.replaceState(null, '', url)
                }}
              />
              <small className="kh-muted">
                {folderId ? `当前目录「${folderPath(folderId)}」` : '全部文件（含子目录）'}
                {search ? ` · 筛选「${search}」` : ''}
              </small>
              {selected.length > 0 && (
                <Link
                  className="kh-button"
                  href={`/?library=${library.id}&sources=${selected.join(',')}`}
                >
                  就已选 {selected.length} 份文件提问
                </Link>
              )}
              {folderId && permission?.edit && (
                <>
                  <button onClick={() => setAction({ kind: 'folder-edit', folder: current })}>
                    目录设置
                  </button>
                  <button onClick={() => setAction({ kind: 'folder-delete', folder: current })}>
                    删除目录
                  </button>
                </>
              )}
              {folderId && <small className="kh-muted">路径：{folderPath(folderId)}</small>}
              <div className="kh-segment push">
                <button
                  aria-label="列表视图"
                  className={view === 'list' ? 'active' : ''}
                  onClick={() => setView('list')}
                >
                  <ListIcon size={16} />
                </button>
                <button
                  aria-label="卡片视图"
                  className={view === 'grid' ? 'active' : ''}
                  onClick={() => setView('grid')}
                >
                  <Grid2X2 size={16} />
                </button>
              </div>
            </div>
            {sources.error ? (
              <ErrorBox error={sources.error} retry={sources.reload} />
            ) : sources.loading && !sources.data ? (
              <Loading />
            ) : view === 'list' ? (
              <div className="kh-table-wrap kh-library-table">
                <table className="kh-table">
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          aria-label="选择本页所有文件"
                          checked={!!rows.length && selected.length === rows.length}
                          onChange={event =>
                            setSelected(event.target.checked ? rows.map(item => item.id) : [])
                          }
                        />
                      </th>
                      <th>名称</th>
                      <th>更新时间</th>
                      <th>原文状态</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {childFolders.map(folder => (
                      <tr key={folder.id} style={{cursor:'pointer'}} onClick={e=>{if(!(e.target as HTMLElement).closest('button'))chooseFolder(folder.id)}}>
                        <td />
                        <td>
                          <button
                            className="kh-link-button kh-file-name"
                            onClick={() => chooseFolder(folder.id)}
                          >
                            <FolderClosed size={19} />
                            {folder.name}
                          </button>
                        </td>
                        <td>—</td>
                        <td>—</td>
                        <td>
                          <button onClick={() => chooseFolder(folder.id)}>进入</button>
                        </td>
                      </tr>
                    ))}
                    {rows.map(item => (
                      <tr key={item.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`选择${item.name}`}
                            checked={selected.includes(item.id)}
                            onChange={() => toggleSelected(item.id)}
                          />
                        </td>
                        <td>
                          <button
                            className="kh-link-button kh-file-name"
                            onClick={() => setPreview(item)}
                          >
                            <FileText size={19} />
                            {item.name}
                            {!folderId && item.folder_id && (
                              <small className="kh-muted">{folderPath(item.folder_id)}</small>
                            )}
                          </button>
                        </td>
                        <td>{date(item.updated_at)}</td>
                        <td title={item.status_detail || undefined}>
                          <Badge value={item.source_status} />
                          {item.source_status === 'failed' && item.status_detail && (
                            <small className="kh-text-error kh-hotspot-summary" style={{ maxWidth: 220 }}>
                              {item.failed_stage === 'parse' || item.failed_stage === 'source_index'
                                ? '文件问题'
                                : '模型问题'}
                              ：{item.status_detail}
                            </small>
                          )}
                        </td>
                        <td>
                          <div className="kh-actions">
                            {['failed'].includes(item.source_status) ||
                              ['failed'].includes(item.wiki_status) ? (
                              <button
                                disabled={retrying === item.id}
                                title="重试最近一次失败的处理任务"
                                onClick={() => void retrySource(item)}
                              >
                                {retrying === item.id ? '重试中…' : '重试'}
                              </button>
                            ) : null}
                            <button onClick={() => setPreview(item)}>预览</button>

                            <button onClick={() => setAction({ kind: 'source', source: item })}>
                              文件管理
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!childFolders.length && !rows.length && (
                  <Empty title={search ? '没有匹配的资料' : '此文件夹还没有资料'}>
                    {search ? (
                      <p>
                        当前目录与全部文件中均无匹配「{search}」的资料。
                        <button className="kh-link-button" onClick={() => {
                          setSearch('')
                          const url = new URL(window.location.href)
                          url.searchParams.delete('q')
                          window.history.replaceState(null, '', url)
                        }}>
                          清除筛选
                        </button>
                      </p>
                    ) : (
                      <p>上传后会在此处显示文件。</p>
                    )}
                  </Empty>
                )}
              </div>
            ) : (
              <div className={styles.grid}>
                {childFolders.map((folder, index) => {
                  const contents = list(sources.data?.folder_previews[folder.id]?.items)
                  const folderPermission = folder.permissions || library.permissions
                  return (
                    <article className={styles.card} key={folder.id}>
                      <GlassFolder
                        label={folder.name}
                        onActivate={() => chooseFolder(folder.id)}
                        art="none" material="solid" style={{'--gf-color': folderColors[index % folderColors.length]} as CSSProperties}
                        seed={hashString(folder.id) % 17}
                        width={280}
                        appear={false}
                        files={contents.map(item => ({ id: item.id, name: item.name, meta: bytes(item.size) }))}
                        action="more"
                        menu={[
                          { label: '进入文件夹', onSelect: () => chooseFolder(folder.id) },
                          ...(folderPermission?.edit ? [{ label: '重命名 / 移动文件夹', onSelect: () => setAction({ kind: 'folder-edit', folder }) }] : []),
                          ...(folderPermission?.delete ? [{ label: '删除空文件夹', danger:true, onSelect: () => setAction({kind:'folder-delete',folder}) }] : []),
                        ]}
                        onFileSelect={file => {
                          const source = contents.find(item => item.id === file.id)
                          if (source) setPreview(source)
                        }}
                      />
                      <p className={styles.description}>{contents.length ? `共 ${sources.data?.folder_previews[folder.id]?.total} 份 · 预览最近 ${contents.length} 份` : '暂无直属文件，可进入查看子目录'}</p>
                      <button className={styles.enter} onClick={() => chooseFolder(folder.id)} aria-label={`进入文件夹：${folder.name}`}>
                        进入文件夹 <ChevronRight size={15} />
                      </button>
                    </article>
                  )
                })}
                {rows.map(item => (
                  <article key={item.id} className="kh-card kh-file-card">
                  <button
                    style={{border:0,background:'none',textAlign:'left',display:'grid',gap:8,width:'100%'}}
                    onClick={() => setPreview(item)}
                  >
                    <FileText size={28} />
                    <strong>{item.name}</strong>
                    <small>
                      {!folderId && item.folder_id ? `${folderPath(item.folder_id)} · ` : ''}
                      {bytes(item.size)} · {date(item.updated_at)}
                    </small>
                  </button><div className="kh-actions"><button onClick={()=>setAction({kind:'source',source:item})}>文件管理</button><button disabled={!item.permissions.upload||!item.current_version} onClick={()=>setAction({kind:'source-copy',source:item})}>复制</button><button disabled={!item.permissions.delete} onClick={()=>setAction({kind:'source-delete',source:item})}>删除</button></div></article>
                ))}
                {!childFolders.length && !rows.length && (
                  <Empty title={search ? '没有匹配的资料' : '此文件夹还没有资料'}>
                    {search ? (
                      <p>
                        没有匹配「{search}」的资料。
                        <button className="kh-link-button" onClick={() => {
                          setSearch('')
                          const url = new URL(window.location.href)
                          url.searchParams.delete('q')
                          window.history.replaceState(null, '', url)
                        }}>
                          清除筛选
                        </button>
                      </p>
                    ) : (
                      <p>上传后会在此处显示文件。</p>
                    )}
                  </Empty>
                )}
              </div>
            )}
            {!sources.error && <nav className="kh-toolbar" aria-label="文件分页" style={{marginTop:16}}>
              <small className="kh-muted">共 {total.toLocaleString()} 份文件 · 第 {currentPage} / {pageCount} 页 · 每页最多 100 份</small>
              <button className="push" disabled={sources.loading || currentPage<=1} onClick={()=>{setSelected([]);setPage(currentPage-1)}}>上一页</button>
              <button disabled={sources.loading || currentPage>=pageCount} onClick={()=>{setSelected([]);setPage(currentPage+1)}}>下一页</button>
            </nav>}
          </>
        )}
      </section>
      {createOpen && (
        <Modal title="选择知识库类型" onClose={() => setCreateOpen(false)}>
          <p className="kh-muted">个人知识库仅本人可见；公司知识库按组织权限共享。</p>
          <div className="kh-actions" style={{ marginTop: 20 }}>
            <button
              onClick={() => {
                setCreateOpen(false)
                setAction({ kind: 'library-create', space: 'personal' })
              }}
            >
              新建个人知识库
            </button>
            {kh.user?.role === 'admin' && (
              <button
                className="primary"
                onClick={() => {
                  setCreateOpen(false)
                  setAction({ kind: 'library-create', space: 'company' })
                }}
              >
                新建公司知识库
              </button>
            )}
          </div>
        </Modal>
      )}
      {preview && <SourcePreview source={preview} onClose={() => {
        setPreview(null)
        if (linkedSourceId) {const url=new URL(window.location.href); url.searchParams.delete('source'); url.searchParams.set('library',preview.library_id); if(preview.folder_id) url.searchParams.set('folder',preview.folder_id); window.history.replaceState({},'',url); window.dispatchEvent(new PopStateEvent('popstate'))}
      }} />}{' '}
      {upload && library && (
        <Upload
          libraryId={library.id}
          folderId={folderId}
          folders={displayFolders}
          replaces={upload.source}
          onDone={() => void refresh()}
          onClose={() => setUpload(null)}
        />
      )}{' '}
      {action && (
        <LibraryAction
          action={action}
          folderId={folderId}
          folders={displayFolders}
          onClose={() => setAction(null)}
          onDone={refresh}
          onUpload={source => {
            setAction(null)
            setUpload({ source })
          }}
        />
      )}
    </div>
  )
}
