import { api, patch, post, list, type Folder, type Permissions } from './knowhub'
export type Note = {
  id: string
  library_id: string
  folder_id?: string | null
  title: string
  markdown: string
  revision: number
  source_id?: string
  source_version_id?: string
  index_status: string
  updated_at: string
  permissions: Permissions
}
export type Field = {
  id: string
  name: string
  type: 'text' | 'number' | 'date' | 'select' | 'checkbox'
  options?: string[]
}
export type TaskTable = {
  id: string
  library_id: string
  title: string
  fields: Field[]
  revision: number
  permissions: Permissions
}
export type TaskStatus = 'todo' | 'doing' | 'done' | 'cancelled'
export const quadrants = { important_urgent: '重要且紧急', important: '重要不紧急', urgent: '紧急不重要', neither: '不重要不紧急' } as const
export type TaskQuadrant = keyof typeof quadrants
export const taskQuadrant = (task: Pick<Task, 'quadrant' | 'priority'>): TaskQuadrant => task.quadrant || ({high:'important_urgent',medium:'important',low:'neither'} as const)[task.priority || 'medium']
export type TaskPriority = 'high' | 'medium' | 'low'
export type Task = {
  id: string
  table_id: string
  library_id: string
  title: string
  description: string
  status: TaskStatus
  quadrant?: TaskQuadrant
  priority: TaskPriority
  start_at?: string | null
  due_at: string | null
  assignee_bot_id: string | null
  linked_note_ids: string[]
  custom_values: Record<string, unknown>
  revision: number
  updated_at: string
  permissions: Permissions
}
export type Summary = {
  total: number
  todo: number
  doing: number
  done: number
  cancelled: number
  completion_ratio: number
}
export type Bot = { id: string; name: string; description?: string; available: boolean }
export type Skill = { id: string; name: string; description: string; available: boolean }
export type RunPreview = {
  id: string
  task_id: string
  task_revision: number
  bot_id: string
  summary: string
  expires_at: string
}
export const statuses: Record<TaskStatus, string> = {
  todo: '待处理',
  doing: '进行中',
  done: '已完成',
  cancelled: '已取消',
}
const id = encodeURIComponent
export const notesApi = {
  notes: (library: string) => api<Note[]>(`/notes?library_id=${id(library)}`),
  note: (value: string) => api<Note>(`/notes/${id(value)}`),
  createNote: (library: string, title: string, folder: string | null = null) =>
    post<Note>('/notes', { library_id: library, title, folder_id: folder, markdown: '' }),
  copyNote: (note: Note, folder: string | null, title: string) =>
    post<Note>(`/notes/${id(note.id)}/copy`, { revision: note.revision, folder_id: folder, title }),
  saveNote: (note: Note, body: Partial<Pick<Note, 'title' | 'markdown' | 'folder_id'>>) =>
    patch<Note>(`/notes/${id(note.id)}`, { revision: note.revision, ...body }),
  deleteNote: (note: Note) =>
    api<{ ok: boolean }>(`/notes/${id(note.id)}?revision=${note.revision}`, { method: 'DELETE' }),
  folders: async (library: string) =>
    list(await api<Folder[]>(`/libraries/${id(library)}/folders`)),
  backlinks: (value: string) =>
    api<{ notes: Note[]; tasks: Task[] }>(`/notes/${id(value)}/backlinks`),
  upload: async (note: string, file: File, signal?: AbortSignal) => {
    const body = new FormData()
    body.append('file', file)
    return api<{ id: string; url: string; name: string }>(`/notes/${id(note)}/assets`, {
      method: 'POST',
      body,
      signal,
    })
  },
  tables: (library: string) => api<TaskTable[]>(`/task-tables?library_id=${id(library)}`),
  createTable: (library: string, title: string) =>
    post<TaskTable>('/task-tables', { library_id: library, title }),
  saveTable: (table: TaskTable, fields: Field[]) =>
    patch<TaskTable>(`/task-tables/${id(table.id)}`, { revision: table.revision, fields }),
  tasks: (table: string) => api<Task[]>(`/task-tables/${id(table)}/tasks`),
  createTask: (table: string, title: string, body: Partial<Pick<Task, 'description' | 'status' | 'priority' | 'quadrant' | 'start_at' | 'due_at' | 'assignee_bot_id' | 'linked_note_ids'>> = {}) =>
    post<Task>(`/task-tables/${id(table)}/tasks`, { title, ...body }),
  saveTask: (task: Task, body: Partial<Task>) =>
    patch<Task>(`/tasks/${id(task.id)}`, { ...body, revision: task.revision }),
  deleteTask: (task: Task) =>
    api<{ ok: boolean }>(`/tasks/${id(task.id)}?revision=${task.revision}`, { method: 'DELETE' }),
  summary: (table: string) => api<Summary>(`/task-tables/${id(table)}/summary`),
  bots: (library: string) => api<Bot[]>(`/libraries/${id(library)}/bots`),
  skills: (library: string) => api<Skill[]>(`/libraries/${id(library)}/skills`),
  preview: (task: Task) =>
    post<RunPreview>(`/tasks/${id(task.id)}/run-previews`, { revision: task.revision }),
  confirm: (preview: RunPreview) =>
    post<{ run_id: string; status: string; assistant_url: string }>(
      `/run-previews/${id(preview.id)}/confirm`,
      { confirm: true }
    ),
}
