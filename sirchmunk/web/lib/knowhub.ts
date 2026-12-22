import { ReadRequest } from './read-request'
import { useCallback, useEffect, useRef, useState } from 'react'

export type Permissions = { read?: boolean; answer?: boolean; upload?: boolean; edit?: boolean; delete?: boolean; manage?: boolean }
export type Member = {
  id: string
  username: string
  name: string
  role: string
  active: boolean
  department_id?: string | null
}
export type Library = {
  id: string
  name: string
  description: string
  space: 'personal' | 'company'
  owner_id: string
  public: boolean
  permissions: Permissions
}
export type Folder = {
  id: string
  library_id: string
  name: string
  parent_id?: string | null
  permissions?: Permissions
}
export type Source = {
  web?: WebMetadata | null
  id: string
  library_id: string
  folder_id?: string | null
  name: string
  mime: string
  size: number
  current_version: string
  candidate_version?: string
  page_id?: string
  source_status: string
  wiki_status: string
  job_status?: string
  failed_stage?: string
  status_detail?: string
  created_at: string
  updated_at: string
  permissions: Permissions
  description?: string
  tags?: string[]
}
export type Citation = {
  web?: WebMetadata | null
  block_id?: string
  library_id?: string
  source_id: string
  name?: string
  source_name?: string
  version?: string
  version_id?: string
  source_version?: string
  location?: string | Record<string, unknown>
  locator?: string | Record<string, unknown>
  excerpt?: string
  text?: string
  page_id?: string
  citation_number?: number
}
export type Job = {
  id: string
  source_id: string
  name: string
  status: string
  stages: { name: string; status: string; error?: string }[]
  created_at: string
  updated_at: string
  page_id?: string
}
export type Wiki = {
  id: string
  title: string
  source_id?: string
  library_id: string
  kind?: string
  status?: string
  content?: string
  markdown?: string
  ai_content?: string
  manual_content?: string
  revision?: string | number
  version?: string | number
  sources?: Citation[]
  citations?: Citation[]
  permissions?: Permissions
  updated_at?: string
}
export type Conversation = {
  enable_web_search?: boolean
  id: string
  title: string
  library_ids: string[]
  source_ids: string[]
  folder_ids: string[]
  created_at: string
  messages?: Message[]
}
export type Message = {
  web_search?: WebSearchRun | null
  error?: {code:string;message:string}|null
  id?: string
  role: string
  content: string
  citations?: Citation[]
  coverage?: { sources_total?: number; sources_used?: number; blocks_total?: number; blocks_used?: number }
  status?: string
  created_at?: string
}
export type ChatAttachment = { id: string; source_id?: string; version_id?: string; status?: string; source?: Source }
export type FileCapability = { extension: string; status: string; ocr_required: boolean; ocr_available: boolean }
export type WebMetadata = { url?: string; final_url?: string; fetched_at?: string; published_at?: string; body_hash?: string; extractor_version?: string; truncated?: boolean; archive_format?: string; pdf_render?: {status?: 'complete'|'partial'; resource_count?: number} }
export type WebSearchRun = {
  enabled: boolean; query: string; stage: string; web_status: string; warnings: string[]
  candidate_count: number; read_count: number; cited_count: number; saved_count: number; reused_count: number; failed_count: number
  library_id?: string
  items: { id: string; url: string; title: string; status: string; reason?: string; relevance_reason?: string; source_id?: string; version_id?: string; fetched_at?: string; truncated?: boolean }[]
}
export type ModelConfig = {
  id: string
  name: string
  provider: string
  base_url: string
  model: string
  enabled: boolean
  key_configured: boolean
  version: number
  last_test?: string
  last_test_at?: string
}
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message)
  }
}
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/kh${path}`, {
    ...options,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      ...(options.body && !(options.body instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...options.headers,
    },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401 && path !== '/login' && path !== '/me')
      window.dispatchEvent(new Event('kh-session-expired'))
    throw new ApiError(
      response.status,
      body?.error?.code || 'REQUEST_FAILED',
      body?.error?.message || `请求失败（${response.status}）`
    )
  }
  return body?.data as T
}
export const post = <T>(path: string, body: unknown = {}) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(body) })
export const patch = <T>(path: string, body: unknown) =>
  api<T>(path, { method: 'PATCH', body: JSON.stringify(body) })
export const put = <T>(path: string, body: unknown) =>
  api<T>(path, { method: 'PUT', body: JSON.stringify(body) })
export const remove = (path: string) => api(path, { method: 'DELETE' })
export const list = <T>(data: T[] | { items?: T[] } | null | undefined): T[] =>
  Array.isArray(data) ? data : data?.items || []
export const errorText = (e: unknown) => (e instanceof Error ? e.message : '请求未完成，请重试')
export const KNOWLEDGE_REFRESH_MS = 5000
export function useResource<T>(path: string | null, interval = 0, background = false) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(!!path)
  const generation = useRef(0)
  const request = useRef(new ReadRequest())
  const fetchResource = useCallback(async (silent = false) => {
    if (request.current.busy(path)) return
    const key = ++generation.current
    if (!path) {
      setData(null)
      setLoading(false)
      return
    }

    if (!silent) setLoading(true)
    try {
      const value = await request.current.run(path, signal => api<T>(path, { signal }))
      if (key === generation.current) {
        setData(value)
        setError('')
      }
    } catch (e) {
      if (key === generation.current) {
        setError(errorText(e))
        if (!silent) setData(null)
      }
    } finally {
      if (key === generation.current) {

        setLoading(false)
      }
    }
  }, [path])
  const reload = useCallback(() => { request.current.cancel(); return fetchResource(false) }, [fetchResource])
  useEffect(() => {
    setData(null)
    setError('')

    void reload()
    const refresh = () => {
      if (document.visibilityState === 'visible') void fetchResource(true)
    }
    const timer = interval ? setInterval(refresh, interval) : undefined
    if (background) {
      document.addEventListener('visibilitychange', refresh)
      window.addEventListener('focus', refresh)
    }
    return () => {
      ++generation.current
      request.current.cancel()
      if (timer) clearInterval(timer)
      if (background) {
        document.removeEventListener('visibilitychange', refresh)
        window.removeEventListener('focus', refresh)
      }
    }
  }, [reload, fetchResource, interval, background])
  return { data, error, loading, reload, setData }
}
export function useQuery() {
  const [query, setQuery] = useState<URLSearchParams>(new URLSearchParams())
  useEffect(() => {
    const update = () => setQuery(new URLSearchParams(window.location.search))
    update()
    window.addEventListener('popstate', update)
    return () => window.removeEventListener('popstate', update)
  }, [])
  return query
}
export const date = (value?: string) => {
  if (!value) return '未知'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '未知' : d.toLocaleString('zh-CN', { hour12: false })
}
export const number = (value?: number | null) =>
  value == null ? '未知' : value.toLocaleString('zh-CN')
export const bytes = (value: number) =>
  value >= 1048576 ? `${(value / 1048576).toFixed(1)} MB` : `${Math.ceil(value / 1024)} KB`
const locationLabels: Record<string, string> = {
  page: '页码',
  paragraph: '段落',
  sheet: '工作表',
  range: '区域',
  slide: '幻灯片',
  table: '表格',
  row: '行',
  kind: '类型',
  cell: '单元格',
  heading_path: '章节',
  shape: '内容块',
}
export const locationText = (value: Citation['location']) =>
  typeof value === 'string'
    ? value
    : value
      ? Object.entries(value)
          .filter(
            ([k, v]) =>
              !['kind', 'type', 'start', 'end', 'version_id'].includes(k) && String(v).length > 0
          )
          .map(([k, v]) => `${locationLabels[k] || k}: ${v}`)
          .join(' · ')
      : '定位信息未提供'
export const labels: Record<string, string> = {
  no_evidence: '依据不足',
  success: '已完成',
  current: '当前版本',
  candidate: '候选版本',
  historical: '历史版本',
  pending: '等待处理',
  queued: '等待处理',
  running: '处理中',
  processing: '处理中',
  blocked: '未生成',
  skipped: '未请求生成',
  done: '已完成',
  completed: '已完成',
  ready: '可用',
  indexed: '已索引',
  failed: '失败',
  error: '失败',
  stopped: '已停止',
  cancelled: '已取消',
  stale: '需更新',
  parsing: '解析中',
  parse: '解析',
  source_index: '原文索引',
  wiki: 'Wiki 生成',
  wiki_generate: 'Wiki 生成',
  wiki_index: 'Wiki 索引',
  personal: '个人空间',
  company: '公司空间',
  admin: '管理员',
  member: '普通成员',
  active: '有效',
  unknown: '未知',
}
export async function streamMessage(
  id: string,
  content: string,
  onEvent: (event: string, data: unknown) => void,
  signal: AbortSignal,
  enableWebSearch = false,
  attachmentOptions: { attachment_ids?: string[]; combine_library?: boolean } = {}
) {
  const response = await fetch(`/api/kh/conversations/${encodeURIComponent(id)}/messages`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, enable_web_search: enableWebSearch, ...attachmentOptions }),
    signal,
  })
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event('kh-session-expired'))
    const body = await response.json().catch(() => null)
    throw new ApiError(
      response.status,
      body?.error?.code || 'STREAM_FAILED',
      body?.error?.message || '回答请求失败'
    )
  }
  if (!response.body) throw new Error('浏览器未收到回答数据流')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const parse = (block: string) => {
    let event = 'message'
    const data: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
    }
    if (data.length) {
      let payload: unknown = data.join('\n')
      try {
        payload = JSON.parse(payload as string)
      } catch {}
      onEvent(event, payload)
    }
  }
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
    let split
    while ((split = buffer.indexOf('\n\n')) >= 0) {
      parse(buffer.slice(0, split))
      buffer = buffer.slice(split + 2)
    }
  }
  if (buffer.trim()) parse(buffer)
}
