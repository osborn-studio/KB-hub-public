'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { statuses, type Task, type TaskStatus, type TaskTable, type Summary } from '@/lib/notes'
const priorityLabels = { high: '高优先级', medium: '普通', low: '低优先级' } as const
function Card({ task, onOpen }: { task: Task; onOpen: (task: Task) => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.id,
    disabled: !task.permissions.edit,
  })
  return (
    <article
      className="kn-card"
      ref={setNodeRef}
      style={{
        transform: transform ? `translate3d(${transform.x}px,${transform.y}px,0)` : undefined,
        opacity: isDragging ? 0.5 : 1,
      }}
    >
      <button
        className="kn-drag"
        {...attributes}
        {...listeners}
        aria-label={`移动 ${task.title}`}
        disabled={!task.permissions.edit}
      >
        ⠿ 移动
      </button>
      <button className="kn-card-title" onClick={() => onOpen(task)}>
        {task.title}
      </button>
      <span className={`kn-priority kn-priority-${task.priority || 'medium'}`}>
        {priorityLabels[task.priority || 'medium']}
      </span>
      <span className="kn-muted">
        {task.due_at ? `截止 ${task.due_at.slice(0, 10)}` : '无截止日期'}
      </span>
    </article>
  )
}
function Lane({
  status,
  tasks,
  onOpen,
}: {
  status: TaskStatus
  tasks: Task[]
  onOpen: (task: Task) => void
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status })
  return (
    <section ref={setNodeRef} className={`kn-lane ${isOver ? 'kn-over' : ''}`}>
      <h3>
        {statuses[status]} <small>{tasks.length}</small>
      </h3>
      {tasks.map(t => (
        <Card key={t.id} task={t} onOpen={onOpen} />
      ))}
      {!tasks.length && <p className="kn-muted">暂无待办</p>}
    </section>
  )
}
export default function TaskViews({
  tasks,
  table,
  summary,
  view,
  onView,
  onOpen,
  onMove,
  busy,
}: {
  tasks: Task[]
  table: TaskTable
  summary: Summary | null
  view: string
  onView: (view: string) => void
  onOpen: (task: Task) => void
  onMove: (task: Task, status: TaskStatus) => void
  busy: boolean
}) {
  const [filter, setFilter] = useState('')
  const columns = useMemo<ColumnDef<Task>[]>(
    () => [
      {
        accessorKey: 'title',
        header: '待办',
        cell: ({ row }) => (
          <button className="kn-text-button" onClick={() => onOpen(row.original)}>
            {row.original.title}
          </button>
        ),
      },
      { accessorKey: 'status', header: '状态', cell: ({ row }) => statuses[row.original.status] },
      {
        accessorKey: 'priority',
        header: '优先级',
        cell: ({ row }) => priorityLabels[row.original.priority || 'medium'],
      },
      {
        accessorKey: 'due_at',
        header: '截止日期',
        cell: ({ row }) => row.original.due_at?.slice(0, 10) || '—',
      },
      ...table.fields.map(f => ({
        id: f.id,
        header: f.name,
        accessorFn: (t: Task) => t.custom_values[f.id],
        cell: ({ getValue }: { getValue: () => unknown }) => {
          const v = getValue()
          return typeof v === 'boolean' ? (v ? '是' : '否') : String(v ?? '—')
        },
      })),
    ],
    [table.fields, onOpen]
  )
  const grid = useReactTable({
    data: tasks,
    columns,
    getRowId: task => task.id,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    state: { globalFilter: filter },
    onGlobalFilterChange: setFilter,
  })
  const scrollRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLTableSectionElement>(null)
  const rows = grid.getRowModel().rows
  const virtual = rows.length > 100
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    enabled: virtual && view === 'table',
    getScrollElement: () => scrollRef.current,
    getItemKey: index => rows[index].id,
    estimateSize: () => 52,
    overscan: 8,
    scrollMargin: headerRef.current?.offsetHeight ?? 44,
  })
  useEffect(() => {
    // Filters and a different table should start at their first matching row.
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [filter, table.id])
  const virtualRows = rowVirtualizer.getVirtualItems()
  const visibleRows = virtual
    ? virtualRows.length ? virtualRows.map(item => ({ row: rows[item.index], item }))
      : rows.slice(0, 30).map(row => ({ row, item: undefined }))
    : rows.map(row => ({ row, item: undefined }))
  const margin = rowVirtualizer.options.scrollMargin
  const topSpace = virtualRows.length ? Math.max(0, virtualRows[0].start - margin) : 0
  const bottomSpace = virtualRows.length
    ? Math.max(0, rowVirtualizer.getTotalSize() - (virtualRows[virtualRows.length - 1].end - margin)) : 0
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor)
  )
  const filtered = tasks.filter(t => t.title.toLowerCase().includes(filter.toLowerCase()))
  const drop = ({ active, over }: DragEndEvent) => {
    if (busy || !over) return
    const status = String(over.id) as TaskStatus
    const task = tasks.find(t => t.id === active.id)
    if (task && status in statuses && status !== task.status) onMove(task, status)
  }
  return (
    <div>
      <div className="kn-toolbar">
        <div className="kn-tabs" role="group" aria-label="待办视图">
          {[
            ['table', '表格'],
            ['board', '看板'],
            ['progress', '进度'],
          ].map(([v, n]) => (
            <button key={v} aria-pressed={view === v} onClick={() => onView(v)}>
              {n}
            </button>
          ))}
        </div>
        <label>
          筛选待办{' '}
          <input aria-label="筛选待办" value={filter} onChange={e => setFilter(e.target.value)} />
        </label>
      </div>
      {view === 'progress' ? (
        <div className="kn-progress">
          {summary ? (
            <>
              <h3>
                已完成 {summary.done} / {summary.total}
              </h3>
              <progress max={1} value={summary.completion_ratio} />
              <p>{Math.round(summary.completion_ratio * 100)}% 完成</p>
              <div className="kn-grid">
                {Object.entries(statuses).map(([s, n]) => (
                  <div key={s}>
                    {n}
                    <strong>{summary[s as TaskStatus]}</strong>
                  </div>
                ))}
              </div>
              <p className="kn-muted">进度由服务器汇总；Bot 运行成功不会自动代表待办完成。</p>
            </>
          ) : (
            <p>进度尚未加载。</p>
          )}
        </div>
      ) : view === 'board' ? (
        <>
          <p className="kn-muted">
            拖动“移动”手柄改变状态；键盘可聚焦手柄，空格拾取、方向键移动、空格放下。详情也可修改状态。
          </p>
          <DndContext sensors={sensors} onDragEnd={drop}>
            <div className="kn-board" aria-busy={busy}>
              {(Object.keys(statuses) as TaskStatus[]).map(s => (
                <Lane
                  key={s}
                  status={s}
                  tasks={filtered.filter(t => t.status === s)}
                  onOpen={onOpen}
                />
              ))}
            </div>
          </DndContext>
        </>
      ) : (
        <div className="kn-table-wrap" ref={scrollRef} tabIndex={0} role="region" aria-label={`待办表格，共 ${rows.length} 条`}>
          <table aria-rowcount={rows.length + 1}>
            <thead ref={headerRef}>
              {grid.getHeaderGroups().map(g => (
                <tr key={g.id}>
                  {g.headers.map(h => (
                    <th key={h.id}>{flexRender(h.column.columnDef.header, h.getContext())}</th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {virtual && topSpace > 0 && <tr aria-hidden="true"><td colSpan={columns.length} style={{ height: topSpace, padding: 0, border: 0 }} /></tr>}
              {visibleRows.map(({ row: r, item }) => (
                <tr key={r.id} data-index={item?.index} ref={item ? rowVirtualizer.measureElement : undefined} aria-rowindex={item ? item.index + 2 : rows.indexOf(r) + 2}>
                  {r.getVisibleCells().map(c => (
                    <td key={c.id}>{flexRender(c.column.columnDef.cell, c.getContext())}</td>
                  ))}
                </tr>
              ))}
              {virtual && bottomSpace > 0 && <tr aria-hidden="true"><td colSpan={columns.length} style={{ height: bottomSpace, padding: 0, border: 0 }} /></tr>}
            </tbody>
          </table>
          {!grid.getRowModel().rows.length && <p className="kn-muted">暂无匹配待办。</p>}
        </div>
      )}
    </div>
  )
}
