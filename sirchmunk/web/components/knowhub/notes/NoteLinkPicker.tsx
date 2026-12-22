'use client'

import { useState } from 'react'
import { ChevronRight, FileText, WandSparkles } from 'lucide-react'
import { errorText, post, type Library } from '@/lib/knowhub'
import type { Note } from '@/lib/notes'
import { ErrorBox, Modal } from '../UI'
import { noteLinks } from './workspace-model'

const MAX_CANDIDATES = 24
const DRAFT_CHARS = 10000
type Suggestion = { note_id: string; reason: string }

function relevantNotes(notes: Note[], title: string, markdown: string) {
  if (notes.length <= MAX_CANDIDATES) return notes
  const words = new Intl.Segmenter('zh', { granularity: 'word' })
  const terms = (value: string) => new Set(
    Array.from(words.segment(value.toLowerCase()))
      .filter(part => part.isWordLike && part.segment.length > 1)
      .map(part => part.segment),
  )
  const query = terms(title + '\n' + markdown.slice(0, DRAFT_CHARS))
  const matches = (value: string) => [...terms(value)].filter(term => query.has(term)).length
  return notes
    .map(note => ({ note, score: 4 * matches(note.title) + matches(note.markdown.slice(0, 2000)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_CANDIDATES)
    .map(candidate => candidate.note)
}

function noteLink(note: Note) {
  const label = note.title.replace(/([\\[\]])/g, '\\$1').replace(/[\r\n]+/g, ' ')
  return `[${label}](/notes?note=${encodeURIComponent(note.id)})`
}

export default function NoteLinkPicker({ note, title, markdown, notes, libraries, onInsert, onClose }: {
  note: Note
  title: string
  markdown: string
  notes: Note[]
  libraries: Library[]
  onInsert: (markup: string) => void
  onClose: () => void
}) {
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const others = notes.filter(option => option.id !== note.id)
  const linked = new Set(noteLinks(markdown, others, note.id).map(option => option.id))
  const eligible = others.filter(option => !linked.has(option.id) && option.permissions.answer !== false)
  const byId = new Map(eligible.map(option => [option.id, option]))
  const matches = others.filter(option => option.title.toLowerCase().includes(search.trim().toLowerCase()))
  const libraryName = (option: Note) => libraries.find(library => library.id === option.library_id)?.name
  const displayed = suggestions?.flatMap(suggestion => {
    const target = byId.get(suggestion.note_id)
    return target ? [{target, reason: suggestion.reason}] : []
  })

  async function suggest() {
    setLoading(true)
    setError('')
    setSuggestions(null)
    setSelected([])
    try {
      const candidates = relevantNotes(eligible, title, markdown)
      const result = await post<{ links: Suggestion[] }>(`/notes/${encodeURIComponent(note.id)}/assist`, {
        operation: 'links',
        markdown: markdown.slice(0, DRAFT_CHARS),
        candidate_ids: candidates.map(candidate => candidate.id),
      })
      setSuggestions(result.links)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setLoading(false)
    }
  }

  function apply() {
    const links = displayed?.filter(({ target }) => selected.includes(target.id)).map(({ target }) => noteLink(target))
    if (links?.length) onInsert('\n\n' + links.map(link => '- ' + link).join('\n') + '\n\n')
  }

  return (
    <Modal title="插入笔记双链" onClose={onClose}>
      <div className="nw-dialog-form">
        <div className="nw-link-controls">
          <input autoFocus aria-label="搜索关联笔记" placeholder="搜索笔记名称…" value={search} onChange={e => setSearch(e.target.value)} />
          <button type="button" className="nw-tool purple tinted" disabled={note.permissions.answer === false || loading || !markdown.trim() || !eligible.length} onClick={() => void suggest()}>
            <WandSparkles size={16} />{loading ? '正在推荐…' : 'AI 推荐双链'}
          </button>
        </div>
        {error && <ErrorBox error={error} />}
        {loading && <p role="status">正在查找与正文相关的笔记…</p>}
        {displayed && (
          <section className="nw-link-suggestions" aria-label="AI 双链建议">
            {displayed.length ? (
              <>
                {displayed.map(({ target, reason }) => (
                  <label key={target.id}>
                    <input type="checkbox" checked={selected.includes(target.id)} onChange={e => setSelected(ids => e.target.checked ? [...ids, target.id] : ids.filter(id => id !== target.id))} />
                    <span><strong>{target.title}</strong><small>{libraryName(target)}</small>{reason && <span>{reason}</span>}</span>
                  </label>
                ))}
                <button type="button" className="primary" disabled={!selected.length} onClick={apply}>插入所选双链</button>
              </>
            ) : <p role="status">暂未找到相关笔记，可以继续手动搜索。</p>}
          </section>
        )}
        <div className="nw-picker-results" aria-label="可插入的笔记">
          {matches.map(option => (
            <button type="button" key={option.id} onClick={() => onInsert(noteLink(option))}>
              <FileText size={16} /><span>{option.title}<small>{libraryName(option)}</small></span><ChevronRight size={15} />
            </button>
          ))}
          {!matches.length && <p>没有匹配的笔记。</p>}
        </div>
      </div>
    </Modal>
  )
}
