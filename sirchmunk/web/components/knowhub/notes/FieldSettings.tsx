'use client'
import { useState } from 'react'
import { notesApi, type Field, type TaskTable } from '@/lib/notes'
import { errorText } from '@/lib/knowhub'
import { Modal, useDirty } from '../UI'
export default function FieldSettings({
  table,
  onSaved,
  onClose,
}: {
  table: TaskTable
  onSaved: (table: TaskTable) => void
  onClose: () => void
}) {
  const [fields, setFields] = useState<Field[]>(table.fields),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const dirty = JSON.stringify(fields) !== JSON.stringify(table.fields)
  useDirty(dirty)
  const update = (index: number, value: Partial<Field>) =>
    setFields(v => v.map((f, i) => (i === index ? { ...f, ...value } : f)))
  return (
    <Modal title="自定义字段" dirty={dirty} onClose={onClose}>
      <div className="kn-workspace">
        {error && (
          <p role="alert" className="kn-error">
            {error}
          </p>
        )}
        <p className="kn-muted">
          字段用于同一张待办表的所有记录。已有字段保持类型，避免改变数据含义。
        </p>
        {fields.map((f, i) => (
          <div key={f.id} className="kn-field-row">
            <label className="kn-label">
              字段名称
              <input
                value={f.name}
                disabled={busy}
                onChange={e => update(i, { name: e.target.value })}
              />
            </label>
            <label className="kn-label">
              类型
              <select
                value={f.type}
                disabled={busy || table.fields.some(v => v.id === f.id)}
                onChange={e => update(i, { type: e.target.value as Field['type'] })}
              >
                {[
                  ['text', '文本'],
                  ['number', '数字'],
                  ['date', '日期'],
                  ['select', '单选'],
                  ['checkbox', '勾选'],
                ].map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            {f.type === 'select' && (
              <label className="kn-label">
                选项（每行一个）
                <textarea
                  value={(f.options || []).join('\n')}
                  onChange={e => update(i, { options: e.target.value.split('\n') })}
                />
              </label>
            )}
            {!table.fields.some(v => v.id === f.id) && (
              <button disabled={busy} onClick={() => setFields(v => v.filter(x => x.id !== f.id))}>
                移除新字段
              </button>
            )}
          </div>
        ))}
        <div className="kn-toolbar">
          <button
            disabled={busy}
            onClick={() =>
              setFields(v => [...v, { id: crypto.randomUUID(), name: '', type: 'text' }])
            }
          >
            添加字段
          </button>
          <button
            disabled={
              busy ||
              !dirty ||
              fields.some(
                f => !f.name.trim() || (f.type === 'select' && !f.options?.some(o => o.trim()))
              )
            }
            onClick={async () => {
              setBusy(true)
              setError('')
              try {
                onSaved(
                  await notesApi.saveTable(
                    table,
                    fields.map(f => ({
                      ...f,
                      name: f.name.trim(),
                      options: f.options?.map(o => o.trim()).filter(Boolean),
                    }))
                  )
                )
                onClose()
              } catch (e) {
                setError(`${errorText(e)}；草稿保留，请检查版本冲突。`)
              } finally {
                setBusy(false)
              }
            }}
          >
            保存字段
          </button>
        </div>
      </div>
    </Modal>
  )
}
