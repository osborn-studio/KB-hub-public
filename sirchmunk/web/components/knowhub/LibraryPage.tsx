'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { FileText, FolderClosed, FolderPlus, Plus, UploadCloud, ChevronLeft } from 'lucide-react'
import { useKnowhub } from '@/context/KnowhubContext'
import {
  bytes,
  date,
  errorText,
  Folder,
  Library,
  list,
  patch,
  post,
  remove,
  Source,
  useQuery,
  useResource,
} from '@/lib/knowhub'
import { CloseButton, Badge, Confirm, Empty, ErrorBox, Loading, Modal, Title } from './UI'
import Upload from './Upload'
import SourcePreview from './SourcePreview'
export type Action = {
  kind: string
  source?: Source
  folder?: Folder
  library?: Library
  space?: 'personal' | 'company'
}
export default function LibraryPage() {
  const kh = useKnowhub()
  const query = useQuery()
  const [folderId, setFolderId] = useState('')
  const [home, setHome] = useState(true)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [action, setAction] = useState<Action | null>(null)
  const [preview, setPreview] = useState<Source | null>(null)
  const [upload, setUpload] = useState<{ source?: Source } | null>(null)
  const folders = useResource<Folder[]>(
    kh.library ? `/libraries/${kh.library.id}/folders?refresh=${kh.refreshKey}` : null
  )
  const sources = useResource<Source[]>(
    kh.library
      ? `/libraries/${kh.library.id}/sources${folderId ? `?folder_id=${folderId}` : ''}`
      : null,
    7000
  )
  useEffect(() => {
    setFolderId(query.get('folder') || '')
    setSearch(query.get('q') || '')
    setStatus(query.get('status') || 'all')
    if (query.get('library')) setHome(false)
  }, [query])
  const chooseFolder = (id: string) => {
    setHome(false)
    setFolderId(id)
    const u = new URL(window.location.href)
    if (id) u.searchParams.set('folder', id)
    else u.searchParams.delete('folder')
    if (kh.library) u.searchParams.set('library', kh.library.id)
    window.history.replaceState(null, '', u)
  }
  const refresh = async () => {
    await Promise.all([sources.reload(), folders.reload(), kh.refresh()])
    kh.changed()
  }
  const lib = kh.library
  const currentFolder = list(folders.data).find(f => f.id === folderId)
  const permission = currentFolder?.permissions || lib?.permissions
  const rows = list(sources.data).filter(
    s =>
      s.name.toLowerCase().includes(search.toLowerCase()) &&
      (status === 'all' || s.source_status === status || s.wiki_status === status)
  )
  return (
    <div className="kh-split">
      <aside className="kh-panel kh-context">
        <button className={`kh-context-item ${home ? 'active' : ''}`} onClick={() => setHome(true)}>
          全部知识库
        </button>
        {(['personal', 'company'] as const).map(space => (
          <section key={space}>
            <h3>{space === 'personal' ? '个人知识库' : '公司知识库'}</h3>
            {kh.libraries
              .filter(l => l.space === space)
              .map(l => (
                <button
                  key={l.id}
                  className={`kh-context-item ${!home && lib?.id === l.id ? 'active' : ''}`}
                  onClick={() => {
                    kh.selectLibrary(l.id)
                    setHome(false)
                    setFolderId('')
                  }}
                >
                  <FolderClosed size={17} />
                  <span>{l.name}</span>
                </button>
              ))}
          </section>
        ))}
        {!home && lib && (
          <>
            <h3>{lib.name} · 文件夹</h3>
            <button
              className={`kh-context-item ${!folderId ? 'active' : ''}`}
              onClick={() => chooseFolder('')}
            >
              全部资料
            </button>
            {list(folders.data).map(f => (
              <button
                key={f.id}
                className={`kh-context-item ${folderId === f.id ? 'active' : ''}`}
                style={{ paddingLeft: f.parent_id ? 28 : 12 }}
                onClick={() => chooseFolder(f.id)}
              >
                <FolderClosed size={15} />
                <span>{f.name}</span>
              </button>
            ))}
          </>
        )}
      </aside>
      <section className="kh-panel">
        {home ? (
          <>
            <Title
              title="全部知识库"
              description="选择知识库，再浏览目录与文件。个人和公司资料在此分组。"
              actions={
                <>
                  <button onClick={() => setAction({ kind: 'library-create', space: 'personal' })}>
                    <Plus size={16} />
                    新建个人库
                  </button>
                  {kh.user?.role === 'admin' && (
                    <button
                      className="primary"
                      onClick={() => setAction({ kind: 'library-create', space: 'company' })}
                    >
                      <Plus size={16} />
                      新建公司库
                    </button>
                  )}
                </>
              }
            />
            <div className="kh-toolbar">
              <input
                aria-label="搜索知识库"
                placeholder="搜索知识库"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
            {(['personal', 'company'] as const).map(space => (
              <section key={space} className="kh-library-group">
                <h2>{space === 'personal' ? '个人知识库' : '公司知识库'}</h2>
                <div className="kh-grid">
                  {kh.libraries
                    .filter(l => l.space === space && l.name.includes(search))
                    .map(l => (
                      <article className="kh-card" key={l.id}>
                        <FolderClosed className="kh-card-icon" />
                        <h2>
                          <button
                            className="kh-link-button"
                            onClick={() => {
                              kh.selectLibrary(l.id)
                              setHome(false)
                            }}
                          >
                            {l.name}
                          </button>
                        </h2>
                        <p>{l.description || '尚未添加知识库介绍'}</p>
                        <div className="kh-actions">
                          <span className="kh-badge">
                            {l.space === 'personal'
                              ? '仅本人可见'
                              : l.public
                                ? '公司公共库'
                                : '受限知识库'}
                          </span>
                          {(l.space === 'personal' || kh.user?.role === 'admin') && (
                            <button onClick={() => setAction({ kind: 'library-edit', library: l })}>
                              库设置
                            </button>
                          )}
                        </div>
                      </article>
                    ))}
                </div>
                {!kh.libraries.some(l => l.space === space) && (
                  <p className="kh-muted">此分组暂无可访问知识库。</p>
                )}
              </section>
            ))}
          </>
        ) : !lib ? (
          <Empty title="请先选择或创建知识库" />
        ) : (
          <>
            <div className="kh-breadcrumb">
              <button onClick={() => setHome(true)}>
                <ChevronLeft size={16} />
                全部知识库
              </button>
              <span>/</span>
              <span>{lib.space === 'personal' ? '个人' : '公司'}</span>
              <span>/</span>
              <strong>{lib.name}</strong>
              {currentFolder && (
                <>
                  <span>/</span>
                  <span>{currentFolder.name}</span>
                </>
              )}
            </div>
            <Title
              title={currentFolder?.name || lib.name}
              description={
                currentFolder
                  ? `${lib.name} / ${currentFolder.name}`
                  : lib.description || '原件、Wiki 与来源证据保持关联。'
              }
              actions={
                <>
                  <button
                    disabled={!permission?.upload}
                    onClick={() => setAction({ kind: 'folder-create' })}
                  >
                    <FolderPlus size={16} />
                    新建文件夹
                  </button>
                  <button
                    className="primary"
                    disabled={!permission?.upload || !kh.user?.active}
                    onClick={() => setUpload({})}
                  >
                    <UploadCloud size={16} />
                    添加资料
                  </button>
                </>
              }
            />
            <div className="kh-toolbar">
              <input
                aria-label="搜索资料"
                placeholder="搜索当前范围资料"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              <select
                aria-label="处理状态"
                value={status}
                onChange={e => setStatus(e.target.value)}
              >
                <option value="all">所有状态</option>
                <option value="success">可用</option>
                <option value="processing">处理中</option>
                <option value="failed">失败</option>
              </select>
              {folderId && permission?.edit && (
                <>
                  <button onClick={() => setAction({ kind: 'folder-edit', folder: currentFolder })}>
                    目录设置
                  </button>
                  <button
                    onClick={() => setAction({ kind: 'folder-delete', folder: currentFolder })}
                  >
                    删除目录
                  </button>
                </>
              )}
              <Link
                className="kh-button push"
                href={`/?library=${lib.id}${folderId ? `&folder=${folderId}` : ''}`}
              >
                在此范围提问
              </Link>
            </div>
            {sources.error ? (
              <ErrorBox error={sources.error} retry={sources.reload} />
            ) : sources.loading && !sources.data ? (
              <Loading />
            ) : !rows.length ? (
              <Empty title={search ? '没有匹配的资料' : '此处还没有资料'}>
                <p>支持 PDF、DOCX、XLSX 和 PPTX。上传后自动整理 Wiki。</p>
              </Empty>
            ) : (
              <div className="kh-table-wrap">
                <table className="kh-table">
                  <thead>
                    <tr>
                      <th>资料名称</th>
                      <th>原文 / Wiki</th>
                      <th>大小</th>
                      <th>更新时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(s => (
                      <tr key={s.id}>
                        <td>
                          <button className="kh-link-button" onClick={() => setPreview(s)}>
                            <FileText size={16} />
                            {s.name}
                          </button>
                        </td>
                        <td>
                          <div className="kh-actions">
                            <Badge value={s.source_status} />
                            <Badge value={s.wiki_status} />
                          </div>
                        </td>
                        <td>{bytes(s.size)}</td>
                        <td>
                          <small>{date(s.updated_at)}</small>
                        </td>
                        <td>
                          <div className="kh-actions">
                            <button onClick={() => setPreview(s)}>预览</button>
                            <Link
                              href={`/library?library=${lib.id}&source=${s.id}&folder=${folderId}`}
                            >
                              查看资料
                            </Link>
                            <button onClick={() => setAction({ kind: 'source', source: s })}>
                              更多
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>
      {preview && <SourcePreview source={preview} onClose={() => setPreview(null)} />}{' '}
      {upload && lib && (
        <Upload
          libraryId={lib.id}
          folderId={folderId}
          folders={list(folders.data)}
          replaces={upload.source}
          onDone={() => void refresh()}
          onClose={() => setUpload(null)}
        />
      )}{' '}
      {action && (
        <LibraryAction
          action={action}
          folderId={folderId}
          folders={list(folders.data)}
          onClose={() => setAction(null)}
          onDone={refresh}
          onUpload={s => {
            setAction(null)
            setUpload({ source: s })
          }}
        />
      )}
    </div>
  )
}
export function LibraryAction({
  action,
  folderId,
  folders,
  onClose,
  onDone,
  onUpload,
}: {
  action: Action
  folderId: string
  folders: Folder[]
  onClose: () => void
  onDone: () => Promise<void>
  onUpload: (s: Source) => void
}) {
  const kh = useKnowhub()
  const source = action.source
  const lib = action.library || kh.library
  const [name, setName] = useState(
    source?.name || action.folder?.name || action.library?.name || ''
  )
  const [description, setDescription] = useState(
    source?.description || action.library?.description || ''
  )
  const [target, setTarget] = useState(source?.folder_id || action.folder?.parent_id || folderId)
  const [tags, setTags] = useState(source?.tags?.join('，') || '')
  const [publicLib, setPublicLib] = useState(!!action.library?.public)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState(action.kind)
  const [company, setCompany] = useState('')
  const [companyFolder, setCompanyFolder] = useState('')
  const [publishTarget, setPublishTarget] = useState('')
  const companySources = useResource<Source[]>(company ? `/libraries/${company}/sources` : null)
  const companyFolders = useResource<Folder[]>(company ? `/libraries/${company}/folders` : null)
  const [dirty, setDirty] = useState(false)
  // UX-06:移动/编辑目录时,当前目录及其全部后代不能成为目标(防环);下拉展示完整祖先路径
  const excludedTargets = (() => {
    const excluded = new Set<string>()
    if (mode === 'folder-edit' && action.folder) {
      excluded.add(action.folder.id)
      const byId = new Map(folders.map(f => [f.id, f]))
      for (const folder of folders) {
        let cursor: Folder | undefined = folder
        while (cursor?.parent_id) {
          if (cursor.parent_id === action.folder.id) {
            excluded.add(folder.id)
            break
          }
          cursor = byId.get(cursor.parent_id)
        }
      }
    }
    return excluded
  })()
  const companyFolderPath = (id: string) => {
    const byId = new Map(list(companyFolders.data).map(f => [f.id, f]))
    const names: string[] = []
    let cursor = byId.get(id)
    const seen = new Set<string>()
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id)
      names.unshift(cursor.name)
      cursor = cursor.parent_id ? byId.get(cursor.parent_id) : undefined
    }
    return names.join(' / ')
  }
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      if (mode === 'library-create')
        await post('/libraries', {
          name,
          description,
          space: action.space || 'personal',
          public: publicLib,
        })
      else if (mode === 'library-edit')
        await patch(`/libraries/${lib?.id}`, { name, description, public: publicLib })
      else if (mode === 'folder-create')
        await post(`/libraries/${lib?.id}/folders`, { name, parent_id: target || null })
      else if (mode === 'folder-edit')
        await patch(`/folders/${action.folder?.id}`, { name, parent_id: target || null })
      else if (mode === 'source-copy')
        await post(`/sources/${source?.id}/copy`, {name, folder_id:target||null})
      else if (mode === 'source')
        await patch(`/sources/${source?.id}`, {
          name,
          tags: tags
            .split(/[,，]/)
            .map(t => t.trim())
            .filter(Boolean),
          folder_id: target || null,
        })
      else if (mode === 'publish')
        await post(`/sources/${source?.id}/publish`, {
          library_id: company,
          folder_id: companyFolder || null,
          target_id: publishTarget || undefined,
          expected_version: list(companySources.data).find(s => s.id === publishTarget)
            ?.current_version,
        })
      await onDone()
      kh.notify(mode === 'publish' ? '公司独立副本已建立' : '已保存')
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  if (mode.endsWith('delete'))
    return (
      <Confirm
        title="确认删除？"
        onClose={onClose}
        onConfirm={async () => {
          try {
            await remove(
              mode === 'source-delete'
                ? `/sources/${source?.id}`
                : mode === 'folder-delete'
                  ? `/folders/${action.folder?.id}`
                  : `/libraries/${lib?.id}`
            )
          } catch (e) {
            const message = errorText(e)
            if (message.includes('非空') || message.includes('NOT_EMPTY')) {
              throw new Error('目录非空，请先整理资料、Wiki 页面和子目录。')
            }
            throw e
          }
          await onDone()
        }}
      >
        {mode === 'source-delete'
          ? `删除「${source?.name}」后，该资料将退出后续检索。个人资料的公司独立副本不受影响。`
          : '仅可删除空的知识库或文件夹，不会级联删除资料。'}
      </Confirm>
    )
  return (
    <Modal
      title={
        mode === 'publish'
          ? '发布公司副本'
          : mode === 'source-copy' ? '复制文件' : mode === 'source'
            ? '文件管理 · 重命名与移动'
            : mode.startsWith('folder')
              ? '文件夹设置'
              : mode === 'library-create'
                ? '新建知识库'
                : '知识库设置'
      }
      drawer={mode === 'source' || mode === 'library-edit'}
      dirty={dirty}
      onClose={onClose}
    >
      <form
        className="kh-form"
        onChange={() => setDirty(true)}
        onSubmit={e => {
          e.preventDefault()
          void save()
        }}
      >
        {mode === 'publish' ? (
          <>
            <p>
              源文件版本 {source?.current_version || '尚未就绪'}
              。公司副本独立保存，后续不会随个人文件自动变化。
            </p>
            <label className="kh-field">
              <span>公司知识库</span>
              <select
                required
                value={company}
                onChange={e => {
                  setCompany(e.target.value)
                  setCompanyFolder('')
                  setPublishTarget('')
                }}
              >
                <option value="">请选择</option>
                {kh.libraries
                  .filter(l => l.space === 'company' && l.permissions.upload)
                  .map(l => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="kh-field">
              <span>发布方式</span>
              <select value={publishTarget} onChange={e => setPublishTarget(e.target.value)}>
                <option value="">另存为新的独立副本</option>
                {list(companySources.data)
                  .filter(s => s.permissions.edit)
                  .map(s => (
                    <option key={s.id} value={s.id}>
                      更新：{s.name}
                    </option>
                  ))}
              </select>
            </label>
            {publishTarget && (
              <p className="kh-muted">
                将为所选公司资料建立新文件版本。如果公司资料已被他人修改，本次更新会被拒绝，请刷新后核对。
              </p>
            )}
            <label className="kh-field">
              <span>目标文件夹</span>
              <select
                disabled={!!publishTarget}
                value={companyFolder}
                onChange={e => setCompanyFolder(e.target.value)}
              >
                <option value="">根目录</option>
                {list(companyFolders.data).map(f => (
                  <option key={f.id} value={f.id}>
                    {companyFolderPath(f.id) || f.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <>
            <label className="kh-field">
              <span>名称</span>
              <input
                required
                maxLength={200}
                value={name}
                onChange={e => setName(e.target.value)}
                disabled={mode === 'source' && !source?.permissions.edit}
              />
            </label>
            {!mode.startsWith('folder') && !mode.startsWith('source') && (
              <label className="kh-field">
                <span>简介</span>
                <textarea
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  disabled={mode === 'source' && !source?.permissions.edit}
                />
              </label>
            )}
            {(mode.startsWith('source') || mode.startsWith('folder')) && (
              <label className="kh-field">
                <span>{mode.startsWith('source') ? '所在文件夹' : '上级文件夹'}</span>
                <select
                  value={target}
                  onChange={e => setTarget(e.target.value)}
                  disabled={mode === 'source' && !source?.permissions.edit}
                >
                  <option value="">知识库根目录</option>
                  {folders
                    .filter(f => !excludedTargets.has(f.id))
                    .map(f => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {mode.startsWith('library') &&
              (action.library?.space || action.space || lib?.space) === 'company' && (
                <label className="kh-check">
                  <input
                    type="checkbox"
                    checked={publicLib}
                    onChange={e => setPublicLib(e.target.checked)}
                  />
                  公共库：公司成员默认可读
                </label>
              )}
          </>
        )}
        {source && mode === 'source' && (
          <>
            <label className="kh-field">
              <span>标签</span>
              <input
                value={tags}
                disabled={!source.permissions.edit}
                onChange={e => setTags(e.target.value)}
                placeholder="用逗号分隔标签"
              />
            </label>
            <div className="kh-actions">
              <Badge value={source.source_status} />
              <Badge value={source.wiki_status} />
              <small>{bytes(source.size)}</small>
            </div>
            <details>
              <summary>我的权限</summary>
              <p>
                读取：{source.permissions.read ? '允许' : '不允许'} · 上传：
                {source.permissions.upload ? '允许' : '不允许'} · 编辑：
                {source.permissions.edit ? '允许' : '不允许'}
              </p>
              {kh.user?.role === 'admin' && lib?.space === 'company' && (
                <Link
                  href={`/organization?tab=permissions&library=${lib.id}&folder=${source.folder_id || ''}`}
                >
                  管理权限
                </Link>
              )}
            </details>
            <div className="kh-actions">
              <a className="kh-button" href={`/api/kh/sources/${source.id}/original`} download>
                下载原件
              </a>
              {source.permissions.upload && <button type="button" disabled={!source.current_version} onClick={()=>{setMode('source-copy');setDirty(false)}}>复制文件</button>}
              {source.permissions.edit && (
                <button type="button" onClick={() => onUpload(source)}>
                  更新文件
                </button>
              )}
              {lib?.space === 'personal' && (
                <button
                  type="button"
                  disabled={!source.current_version}
                  onClick={() => {
                    setMode('publish')
                    setDirty(false)
                  }}
                >
                  发布公司副本
                </button>
              )}
              {(lib?.space === 'personal' || kh.user?.role === 'admin') && (
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    setMode('source-delete')
                    setDirty(false)
                  }}
                >
                  删除资料
                </button>
              )}
            </div>
          </>
        )}
        {mode === 'library-edit' && (
          <div className="kh-actions">
            {lib?.space === 'company' && (
              <Link className="kh-button" href={`/organization?tab=permissions&library=${lib.id}`}>
                管理权限
              </Link>
            )}
            <button type="button" className="danger" onClick={() => setMode('library-delete')}>
              删除空知识库
            </button>
          </div>
        )}
        {error && <ErrorBox error={error} />}
        <div className="kh-form-actions">
          <CloseButton />
          <button
            className="primary"
            disabled={busy || (mode === 'source' && !source?.permissions.edit)}
          >
            {busy ? '正在保存…' : mode === 'publish' ? '发布副本' : '保存'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
