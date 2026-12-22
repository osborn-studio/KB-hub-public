'use client'
import { useEffect, useState } from 'react'
import { errorText } from '@/lib/knowhub'
import { notesApi, type Bot, type Skill } from '@/lib/notes'
export function useLibraryCapabilities(libraryId?: string) {
  const [bots, setBots] = useState<Bot[]>([]),
    [skills, setSkills] = useState<Skill[]>([])
  const [botsLoading, setBotsLoading] = useState(false),
    [skillsLoading, setSkillsLoading] = useState(false)
  const [botError, setBotError] = useState(''),
    [skillError, setSkillError] = useState(''),
    [reload, setReload] = useState(0)
  useEffect(() => {
    setBots([])
    setSkills([])
    setBotError('')
    setSkillError('')
    setBotsLoading(Boolean(libraryId))
    setSkillsLoading(Boolean(libraryId))
    if (!libraryId) return
    let active = true
    void notesApi
      .bots(libraryId)
      .then(value => {
        if (active) setBots(value)
      })
      .catch(e => {
        if (active) setBotError(errorText(e))
      })
      .finally(() => {
        if (active) setBotsLoading(false)
      })
    void notesApi
      .skills(libraryId)
      .then(value => {
        if (active) setSkills(value)
      })
      .catch(e => {
        if (active) setSkillError(errorText(e))
      })
      .finally(() => {
        if (active) setSkillsLoading(false)
      })
    return () => {
      active = false
    }
  }, [libraryId, reload])
  return {
    bots,
    skills,
    botsLoading,
    skillsLoading,
    botError,
    skillError,
    retry: () => setReload(v => v + 1),
  }
}
export function LibraryCapabilities({
  value,
}: {
  value: ReturnType<typeof useLibraryCapabilities>
}) {
  return (
    <section className="kn-capabilities" aria-label="当前知识库助手能力">
      <div className="kn-toolbar">
        <h2>当前知识库 Skills 与 Bot</h2>
        <button onClick={value.retry}>重试助手连接</button>
      </div>
      <p className="kn-muted">助手连接独立加载，笔记和待办编辑可继续使用。</p>
      <div className="kn-link-columns">
        <div>
          <h3>Skills</h3>
          {value.skillsLoading && <p role="status">正在连接助手并加载 Skills…</p>}
          {value.skillError && (
            <p className="kn-error" role="alert">
              Skills 加载失败：{value.skillError}
            </p>
          )}
          {value.skills.map(s => (
            <article key={s.id}>
              <strong>{s.name}</strong> · {s.available ? '可用' : '不可用'}
              <p>{s.description}</p>
            </article>
          ))}
          {!value.skillsLoading && !value.skillError && !value.skills.length && (
            <p className="kn-muted">当前库未提供 Skills。</p>
          )}
        </div>
        <div>
          <h3>Bot</h3>
          {value.botsLoading && <p role="status">助手连接中，正在加载 Bot…</p>}
          {value.botError && (
            <p className="kn-error" role="alert">
              Bot 加载失败：{value.botError}
            </p>
          )}
          {value.bots.map(b => (
            <article key={b.id}>
              <strong>{b.name}</strong> · {b.available ? '可用' : '不可用'}
              <p>{b.description}</p>
            </article>
          ))}
          {!value.botsLoading && !value.botError && !value.bots.length && (
            <p className="kn-muted">当前库未提供 Bot，执行入口暂不可用。</p>
          )}
        </div>
      </div>
    </section>
  )
}
