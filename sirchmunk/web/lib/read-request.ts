/** One active read per resource owner; mutations never use this lane. */
export class ReadRequest {
  private active: { key: string; controller: AbortController; promise: Promise<unknown> } | null = null

  busy(key: string | null) { return this.active?.key === key }

  cancel() {
    this.active?.controller.abort()
    this.active = null
  }

  run<T>(key: string, read: (signal: AbortSignal) => Promise<T>, timeoutMs = 30000): Promise<T> {
    if (this.active?.key === key) return this.active.promise as Promise<T>
    this.cancel()
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const stopped = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
      timer = setTimeout(() => controller.abort(new Error('加载超时，请重试或缩小查询范围')), timeoutMs)
    })
    const promise = Promise.race([Promise.resolve().then(() => read(controller.signal)), stopped])
      .finally(() => {
        clearTimeout(timer)
        if (this.active?.controller === controller) this.active = null
      })
    this.active = { key, controller, promise }
    return promise
  }
}
