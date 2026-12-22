export type ContentRef = {kind: string; id: string; scope: string; version?: string; context?: Record<string, string | number>}
export type LanguageSnapshot = {ref: ContentRef; content_hash: string; text: string; translatable: boolean}
export type LanguageTask = {
  task_id?: string; status: string; ref?: ContentRef; content_hash?: string;
  artifact_id?: string; text?: string; complete?: boolean;
  units?: {id: string; original: string; text: string; start: number; end: number}[];
  worker_available?: boolean;
  usage?: {calls_started?: number; source_characters?: number; duration_ms?: number};
  progress?: {completed_units: number; total_units: number};
  segments?: {index: number; url: string; mime: string; duration?: number}[];
  error?: {code?: string; message?: string} | string;
}

export async function languageRequest<T>(path: string, body?: unknown, signal?: AbortSignal, method?: string): Promise<T> {
  const response = await fetch('/api/kh/language' + path, {
    method: method || (body === undefined ? 'GET' : 'POST'), credentials: 'same-origin', signal,
    headers: body === undefined ? undefined : {'Content-Type':'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = await response.json()
  if (!response.ok) throw new Error(json.error?.message || '语言服务暂时不可用')
  return json.data as T
}

export function taskError(task: LanguageTask): string {
  return typeof task.error === 'string' ? task.error : task.error?.message || '处理未完成，请检查服务配置后重试'
}

export function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return }
    const cancel = () => { clearTimeout(timer); reject(new DOMException('Aborted','AbortError')) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve() }, ms)
    signal.addEventListener('abort', cancel, {once:true})
  })
}

export async function waitTask(task: LanguageTask, signal: AbortSignal, onProgress?: (task: LanguageTask) => void): Promise<LanguageTask> {
  const deadline = Date.now() + 10 * 60 * 1000
  while (['queued','running'].includes(task.status)) {
    onProgress?.(task)
    if (task.status === 'queued' && task.worker_available === false) throw new Error('语言任务已排队，但 worker 尚未运行，请联系管理员启动语言服务')
    if (Date.now() > deadline) throw new Error('等待处理超时，可稍后重试；原文未改变')
    await delay(1200, signal)
    task = await languageRequest<LanguageTask>('/tasks/' + encodeURIComponent(task.task_id!), undefined, signal)
  }
  if (['failed','interrupted'].includes(task.status)) throw new Error(taskError(task))
  return task
}

// Conservative visibility hint only. The server makes the authoritative decision.
export function likelyEnglish(text: string): boolean {
  const clean = text.replace(/```[\s\S]*?```|`[^`]*`|https?:\/\/\S+/g, '')
  return clean.split(/[。！？\n]|(?<=[.!?])\s+/).some(part => !/[\u3400-\u9fff]/.test(part) && /[a-z]{3,}/.test(part))
}
