'use client'
import { useState } from 'react'
import { errorText } from '@/lib/knowhub'
import {
  notesApi, quadrants, taskQuadrant,
  statuses,
  type Task,
  type TaskTable,
  type Note,
  type Bot,
  type Skill,
  type RunPreview,
} from '@/lib/notes'
import { Modal, useDirty } from '../UI'
import {localDateTime} from '@/lib/calendar'
import {taskTimePayload} from '@/lib/task-time'
export default function TaskDetail({
  task,
  table,
  notes,
  bots,
  skills,
  onSaved,
  onClose,
  onOpenNote,
}: {
  task: Task
  table: TaskTable
  notes: Note[]
  bots: Bot[]
  skills: Skill[]
  onSaved: (t: Task) => void
  onClose: () => void
  onOpenNote: (id: string) => void
}) {
  const [draft, setDraft] = useState<Task>(task),
    [base, setBase] = useState(task),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [preview, setPreview] = useState<RunPreview | null>(null),
    [run, setRun] = useState<{ run_id: string; status: string; assistant_url: string } | null>(null)
  const uncertainKey = 'kh-run-uncertain:' + task.id + ':' + task.revision
  const [uncertain, setUncertain] = useState(() => {
    try {
      return sessionStorage.getItem(uncertainKey) === '1'
    } catch {
      return false
    }
  })
  const dirty = JSON.stringify(draft) !== JSON.stringify(base),
    editable = task.permissions.edit === true
  useDirty(dirty)
  const update = (value: Partial<Task>) => {
    setDraft(v => ({ ...v, ...value }))
    setPreview(null)
  }
  async function save() {
    setBusy(true)
    setError('')
    try {
      const times=draft.start_at
        ? taskTimePayload(localDateTime(new Date(draft.start_at)),draft.due_at?localDateTime(new Date(draft.due_at)):'')
        : {start_at:null,due_at:draft.due_at?new Date(draft.due_at).toISOString():null}
      const value = await notesApi.saveTask(base, {
        title: draft.title,
        description: draft.description,
        status: draft.status,
        quadrant: taskQuadrant(draft),
        ...times,
        assignee_bot_id: draft.assignee_bot_id,
        linked_note_ids: draft.linked_note_ids,
        custom_values: draft.custom_values,
      })
      setBase(value)
      setDraft(value)
      setPreview(null)
      onSaved(value)
    } catch (e) {
      setError(`${errorText(e)}。修改已保留，冲突时请复制修改并重新打开详情合并。`)
    } finally {
      setBusy(false)
    }
  }
  const bot = bots.find(b => b.id === draft.assignee_bot_id && b.available)
  return (
    <Modal title="待办详情" dirty={dirty} onClose={onClose} drawer>
      <div className="kn-workspace kn-detail">
        {error && (
          <p className="kn-error" role="alert">
            {error}
          </p>
        )}
        <fieldset disabled={!editable || busy}>
          <label className="kn-label">
            标题
            <input value={draft.title} onChange={e => update({ title: e.target.value })} />
          </label>
          <label className="kn-label">
            说明
            <textarea
              rows={5}
              value={draft.description || ''}
              onChange={e => update({ description: e.target.value })}
            />
          </label>
          <div className="kn-grid">
            <label className="kn-label">
              状态
              <select
                value={draft.status}
                onChange={e => update({ status: e.target.value as Task['status'] })}
              >
                {Object.entries(statuses).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="kn-label">
              四象限
              <select
                value={taskQuadrant(draft)}
                onChange={e => update({ quadrant: e.target.value as Task['quadrant'] })}
              >
                {Object.entries(quadrants).map(([key,label])=><option value={key} key={key}>{label}</option>)}
              </select>
            </label>
            <label className="kn-label">
              开始时间
              <input type="datetime-local" aria-label="待办开始时间"
                value={draft.start_at ? localDateTime(new Date(draft.start_at)) : ''}
                onChange={e=>update({start_at:e.target.value||null})}/>
            </label>
            <label className="kn-label">
              截止时间
              <input
                type="datetime-local"
                aria-label="待办截止时间"
                min={draft.start_at ? localDateTime(new Date(draft.start_at)) : undefined}
                value={draft.due_at ? localDateTime(new Date(draft.due_at)) : ''}
                onChange={e => update({ due_at: e.target.value || null })}
              />
            </label>
          </div>
          <label className="kn-label">
            执行 Bot
            <select
              value={draft.assignee_bot_id || ''}
              onChange={e => update({ assignee_bot_id: e.target.value || null })}
            >
              <option value="">未指派</option>
              {bots.map(b => (
                <option key={b.id} value={b.id} disabled={!b.available}>
                  {b.name}
                  {!b.available ? '（不可用）' : ''}
                </option>
              ))}
            </select>
          </label>
          <h3>自定义字段</h3>
          {table.fields.map(f => (
            <label key={f.id} className="kn-label">
              {f.name}
              {f.type === 'select' ? (
                <select
                  value={String(draft.custom_values[f.id] ?? '')}
                  onChange={e =>
                    update({ custom_values: { ...draft.custom_values, [f.id]: e.target.value } })
                  }
                >
                  <option value="">未设置</option>
                  {f.options?.map(o => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input
                  type={
                    f.type === 'checkbox'
                      ? 'checkbox'
                      : f.type === 'number'
                        ? 'number'
                        : f.type === 'date'
                          ? 'date'
                          : 'text'
                  }
                  checked={f.type === 'checkbox' ? Boolean(draft.custom_values[f.id]) : undefined}
                  value={
                    f.type === 'checkbox' ? undefined : String(draft.custom_values[f.id] ?? '')
                  }
                  onChange={e =>
                    update({
                      custom_values: {
                        ...draft.custom_values,
                        [f.id]:
                          f.type === 'checkbox'
                            ? e.target.checked
                            : f.type === 'number'
                              ? e.target.value === ''
                                ? null
                                : Number(e.target.value)
                              : e.target.value,
                      },
                    })
                  }
                />
              )}
            </label>
          ))}
          <h3>关联笔记</h3>
          {notes.map(n => (
            <label className="kn-check" key={n.id}>
              <input
                type="checkbox"
                checked={draft.linked_note_ids.includes(n.id)}
                onChange={e =>
                  update({
                    linked_note_ids: e.target.checked
                      ? [...draft.linked_note_ids, n.id]
                      : draft.linked_note_ids.filter(id => id !== n.id),
                  })
                }
              />
              {n.title}
            </label>
          ))}
        </fieldset>
        <div className="kn-links">
          {notes
            .filter(n => draft.linked_note_ids.includes(n.id))
            .map(n => (
              <button key={n.id} onClick={() => onOpenNote(n.id)}>
                打开：{n.title}
              </button>
            ))}
        </div>
        <button
          className="primary"
          disabled={!editable || !dirty || busy}
          onClick={() => void save()}
        >
          {busy ? '正在保存…' : '保存待办'}
        </button>
        <h3>当前知识库 Skills</h3>
        {skills.length ? (
          <ul>
            {skills.map(s => (
              <li key={s.id}>
                <strong>{s.name}</strong> · {s.available ? '可用' : '不可用'}
                <p>{s.description}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="kn-muted">当前库未提供可用 Skills。</p>
        )}
        <h3>Bot 执行</h3>
        {uncertain && (
          <p role="alert" className="kn-error">
            确认请求的结果未能核实，本详情已禁止重复执行。请先到助手核对回执。
            <a href={`/assistant?library=${encodeURIComponent(task.library_id)}`}>打开助手</a>
          </p>
        )}
        <p className="kn-muted">
          执行前先保存待办，再审核预览并确认。运行回执与待办完成状态分别记录。
        </p>
        <button
          disabled={!editable || dirty || busy || !bot || !!run || uncertain}
          onClick={async () => {
            setBusy(true)
            setError('')
            try {
              setPreview(await notesApi.preview(base))
            } catch (e) {
              setError(errorText(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          生成执行预览
        </button>
        {!bot && <p className="kn-muted">未指派可用 Bot，不能执行。</p>}
        {preview && (
          <section className="kn-preview">
            <h4>确认执行预览</h4>
            <p className="kn-prewrap">{preview.summary}</p>
            <p>有效期至：{preview.expires_at}</p>
            <button
              disabled={busy || dirty || Date.parse(preview.expires_at) < Date.now()}
              onClick={async () => {
                setBusy(true)
                setError('')
                try {
                  setRun(await notesApi.confirm(preview))
                  setPreview(null)
                } catch (e) {
                  setPreview(null)
                  setUncertain(true)
                  try {
                    sessionStorage.setItem('kh-run-uncertain:' + base.id + ':' + base.revision, '1')
                  } catch {}
                  setError(`${errorText(e)}。执行结果未知时请先在助手核实，避免重复运行。`)
                } finally {
                  setBusy(false)
                }
              }}
            >
              确认并执行
            </button>
            <button disabled={busy} onClick={() => setPreview(null)}>
              取消
            </button>
          </section>
        )}
        {run && (
          <p role="status">
            运行 {run.run_id}：{run.status} ·{' '}
            {/^\/assistant(?:[/?#]|$)/.test(run.assistant_url) && (
              <a href={run.assistant_url}>查看助手回执</a>
            )}
          </p>
        )}
      </div>
    </Modal>
  )
}
