import {delay, languageRequest, LanguageTask, taskError} from './language'

export type SpeechState = 'idle' | 'generating' | 'playing' | 'blocked' | 'error'
type Listener = (state: SpeechState, error?: string) => void

/** One audio owner across the app. Generation tokens make late callbacks inert. */
class SpeechPlayer {
  private owner = ''
  private controller?: AbortController
  private audio?: HTMLAudioElement
  private objectUrl = ''
  private listener?: Listener
  private release?: () => void
  private resumePlayback?: () => void

  stop(owner?: string) {
    if (owner && owner !== this.owner) return
    this.controller?.abort()
    this.audio?.pause()
    if (this.audio) { this.audio.onended = null; this.audio.onerror = null; this.audio.removeAttribute('src'); this.audio.load() }
    this.release?.()
    this.release = undefined
    this.resumePlayback = undefined
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl)
    this.objectUrl = ''; this.audio = undefined
    this.listener?.('idle'); this.listener = undefined; this.owner = ''
  }

  resume(owner: string) { if (this.owner === owner) this.resumePlayback?.() }

  async start(owner: string, create: (signal: AbortSignal) => Promise<LanguageTask>, listener: Listener) {
    this.stop(); this.owner = owner; this.listener = listener
    const controller = new AbortController(); this.controller = controller
    const {signal} = controller
    const emit = (state: SpeechState, error?: string) => { if (!signal.aborted) listener(state,error) }
    emit('generating')
    try {
      let task = await create(signal)
      let next = 0
      const deadline = Date.now() + 20 * 60 * 1000
      while (!signal.aborted) {
        if (task.status === 'queued' && task.worker_available === false) throw new Error('朗读任务已排队，但 worker 尚未运行，请联系管理员启动语言服务')
        if (Date.now() > deadline) throw new Error('朗读等待超时，请稍后重试')
        if (['failed','interrupted'].includes(task.status)) throw new Error(taskError(task))
        const segment = task.segments?.find(item => item.index === next)
        if (segment) {
          const url = new URL(segment.url, window.location.origin)
          if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/kh/language/audio/')) throw new Error('音频地址无效')
          const response = await fetch(url, {credentials:'same-origin', signal})
          if (!response.ok) throw new Error('音频不可访问，权限或内容可能已变化')
          const blob = await response.blob()
          if (signal.aborted) return
          if (this.objectUrl) URL.revokeObjectURL(this.objectUrl)
          this.objectUrl = URL.createObjectURL(blob)
          const audio = new Audio(this.objectUrl); this.audio = audio
          await new Promise<void>((resolve, reject) => {
            this.release = resolve
            audio.onended = () => { if (signal.aborted || this.audio !== audio) return; this.resumePlayback = undefined; resolve() }
            audio.onerror = () => { if (!signal.aborted && this.audio === audio) reject(new Error('浏览器无法播放该音频')) }
            const play = () => {
              if (signal.aborted) return
              void audio.play().then(() => emit('playing')).catch(error => {
                if (signal.aborted || this.audio !== audio) return
                if (error?.name === 'NotAllowedError') { this.resumePlayback = play; emit('blocked') }
                else reject(new Error('音频播放失败，请重试'))
              })
            }
            play()
          })
          next++
          if (signal.aborted) return
        } else if (task.status === 'ready' || task.complete) {
          if (!next) throw new Error('没有可播放的音频')
          this.stop(owner); return
        } else {
          emit('generating'); await delay(1200, signal)
        }
        task = await languageRequest<LanguageTask>('/tasks/' + encodeURIComponent(task.task_id!), undefined, signal)
      }
    } catch (error) {
      if (!signal.aborted) {
        this.audio?.pause()
        if (this.objectUrl) URL.revokeObjectURL(this.objectUrl)
        this.objectUrl = ''
        emit('error', error instanceof Error ? error.message : '朗读失败')
      }
    }
  }
}
export const speechPlayer = new SpeechPlayer()
