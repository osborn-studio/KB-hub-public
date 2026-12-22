'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { BookOpen, FileText, ListTodo, NotebookPen, Search } from 'lucide-react'
import { useKnowhub } from '@/context/KnowhubContext'
import { api, errorText } from '@/lib/knowhub'
import { Modal } from './UI'
type Hit = {
  id: string
  type: 'source' | 'wiki' | 'note' | 'task'
  title: string
  page_id: string
  snippet: string
  library_id: string
  library_name: string
  href?: string
}
const typeNames = { source: '文件', wiki: 'Wiki', note: '笔记', task: '待办' }
const typeIcons = { source: FileText, wiki: BookOpen, note: NotebookPen, task: ListTodo }
export default function GlobalSearch({ disabled = false }: { disabled?: boolean }) {
  const kh = useKnowhub()
  const [open, setOpen] = useState(false),
    [q, setQ] = useState(''),
    [hits, setHits] = useState<Hit[]>([]),
    [pending, setPending] = useState(false),
    [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        !disabled &&
        !event.isComposing &&
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault()
        setOpen(v => !v)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [disabled])
  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [open])
  useEffect(() => {
    let cancelled = false
    const controller = new AbortController(),
      needle = q.trim()
    setError('')
    setHits([])
    if (!open || !needle || !kh.libraries.length) {
      setPending(false)
      return
    }
    setPending(true)
    const timer = setTimeout(() => {
      const requests = kh.libraries.map(async library => {
        const items = await api<Omit<Hit, 'library_id' | 'library_name'>[]>(
          '/search?library_id=' +
            encodeURIComponent(library.id) +
            '&include_wiki=false&q=' +
            encodeURIComponent(needle),
          { signal: controller.signal }
        )
        if (!cancelled)
          setHits(old =>
            [
              ...old,
              ...items.filter(item => item.type !== 'wiki').map(item => ({
                ...item,
                library_id: library.id,
                library_name: library.name,
              })),
            ].slice(0, 50)
          )
      })
      void Promise.allSettled(requests).then(results => {
        if (cancelled) return
        const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
        setError(
          failures.length === results.length
            ? errorText(failures[0].reason)
            : failures.length
              ? '部分知识库暂未返回，已显示可用结果。'
              : ''
        )
        setPending(false)
      })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [q, open, kh.libraries])
  return (
    <>
      <button
        disabled={disabled}
        className="kh-global-search-trigger"
        aria-label="搜索文件、笔记与待办"
        title="搜索 · Ctrl K"
        aria-keyshortcuts="Control+k Meta+k"
        onClick={() => setOpen(true)}
      >
        <Search size={17} aria-hidden="true" />
        <span>搜索工作空间</span>
        <kbd>Ctrl K</kbd>
      </button>
      {open && (
        <Modal title="搜索工作空间" onClose={() => setOpen(false)}>
          <div className="kh-search-input">
            <Search size={20} aria-hidden="true" />
            <label htmlFor="kh-global-search-query" className="kh-sr-only">
              搜索所有可访问知识库
            </label>
            <input
              id="kh-global-search-query"
              ref={input}
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder="文件、笔记或待办"
              autoComplete="off"
            />
          </div>
          <div className="kh-search-results" aria-busy={pending}>
            {error && (
              <p className="kh-search-error" role="alert">
                {error}
              </p>
            )}
            {pending && (
              <p className="kh-search-status" role="status">
                {hits.length ? '正在搜索其余知识库…' : '正在搜索…'}
              </p>
            )}
            {!kh.libraries.length ? (
              <p>暂无可访问的知识库。</p>
            ) : !q.trim() ? (
              <p>输入关键词，搜索个人与公司知识库。</p>
            ) : !pending && !hits.length && !error ? (
              <p>没有匹配的结果。</p>
            ) : (
              hits.map(hit => {
                const Icon = typeIcons[hit.type] || FileText
                return (
                  <Link
                    key={hit.library_id + '-' + hit.type + '-' + hit.id}
                    href={
                      hit.href?.startsWith('/notes?')
                        ? hit.href
                        : '/library?library=' +
                          encodeURIComponent(hit.library_id) +
                          '&source=' +
                          encodeURIComponent(hit.id)
                    }
                    onClick={() => setOpen(false)}
                  >
                    <span className="kh-search-result-icon">
                      <Icon size={18} aria-hidden="true" />
                    </span>
                    <span>
                      <strong>{hit.title}</strong>
                      <small>
                        {hit.library_name} · {typeNames[hit.type]}
                        {hit.snippet ? ' · ' + hit.snippet.slice(0, 90) : ''}
                      </small>
                    </span>
                  </Link>
                )
              })
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
