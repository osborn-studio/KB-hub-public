'use client'
import { useEffect, useRef, useState } from 'react'
import { Mic, Square, X, LoaderCircle } from 'lucide-react'
import { api, errorText } from '@/lib/knowhub'
import { pcmWave } from '@/lib/audio-input'

type Recording = { stream: MediaStream; context: AudioContext; node: ScriptProcessorNode; source: MediaStreamAudioSourceNode; gain: GainNode; chunks: Float32Array[]; rate: number }

export default function VoiceInput({ disabled, onText, onError, onBusy }: {
  disabled: boolean; onText: (text: string) => void; onError: (error: string) => void; onBusy: (busy: boolean) => void
}) {
  const [state, setState] = useState<'idle'|'starting'|'recording'|'transcribing'>('idle')
  const [seconds, setSeconds] = useState(0)
  const recording = useRef<Recording | null>(null)
  const request = useRef<AbortController | null>(null)
  const alive = useRef(true)
  const generation = useRef(0)
  const finishRef = useRef<() => void>(() => {})
  function release() {
    const value = recording.current
    recording.current = null
    if (!value) return
    value.node.onaudioprocess = null
    value.node.disconnect(); value.source.disconnect(); value.gain.disconnect()
    value.stream.getTracks().forEach(track => track.stop())
    void value.context.close()
  }
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; generation.current++; release(); request.current?.abort(); onBusy(false) }
  }, [])
  useEffect(() => {
    if (state !== 'recording') return
    const started = Date.now()
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - started) / 1000)
      setSeconds(elapsed)
      if (elapsed >= 120) finishRef.current()
    }, 250)
    return () => clearInterval(timer)
  }, [state])
  async function start() {
    if (disabled || state !== 'idle') return
    const epoch = ++generation.current
    setState('starting'); onBusy(true); onError('')
    let acquired: MediaStream | null = null
    let opened: AudioContext | null = null
    try {
      const config = await api<{ available: boolean; message: string }>('/speech-input/config')
      if (!alive.current || epoch !== generation.current) return
      if (!config.available) throw new Error(config.message)
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前窗口无法使用麦克风，请在本机浏览器中打开 KnowHub')
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
      acquired = stream
      if (!alive.current || epoch !== generation.current) { stream.getTracks().forEach(t => t.stop()); return }
      const context = new AudioContext()
      opened = context
      const source = context.createMediaStreamSource(stream)
      const node = context.createScriptProcessor(4096, 1, 1)
      const gain = context.createGain(); gain.gain.value = 0
      const value: Recording = { stream, context, source, node, gain, chunks: [], rate: context.sampleRate }
      recording.current = value
      let samples = 0
      node.onaudioprocess = event => {
        if (recording.current !== value) return
        const remaining = Math.floor(value.rate * 120) - samples
        if (remaining <= 0) { finishRef.current(); return }
        const chunk = new Float32Array(event.inputBuffer.getChannelData(0).subarray(0, remaining))
        value.chunks.push(chunk); samples += chunk.length
      }
      source.connect(node); node.connect(gain); gain.connect(context.destination)
      await context.resume()
      if (!alive.current || epoch !== generation.current) return
      setSeconds(0); setState('recording')
    } catch (error) {
      // A constructor can fail before recording.current is assigned. A stale
      // startup must also never close a newer recording after cancellation.
      if (recording.current?.stream === acquired) release()
      acquired?.getTracks().forEach(track => track.stop())
      if (opened && opened.state !== 'closed') void opened.close()
      if (!alive.current || epoch !== generation.current) return
      const denied = error instanceof DOMException && error.name === 'NotAllowedError'
      onError(denied ? '麦克风权限未获允许，请在 DSH 或系统设置中允许此窗口使用麦克风，也可独立打开 KnowHub 后重试。' : errorText(error))
      setState('idle'); onBusy(false)
    }
  }
  function cancel() {
    generation.current++; release(); request.current?.abort(); setState('idle'); onBusy(false)
  }
  async function finish() {
    const value = recording.current
    if (!value) return
    const epoch = generation.current
    release(); setState('transcribing')
    try {
      const form = new FormData(); form.append('audio', pcmWave(value.chunks, value.rate), 'microphone.wav')
      request.current = new AbortController()
      const result = await api<{ text: string }>('/speech-input/transcribe', { method: 'POST', body: form, signal: request.current.signal })
      if (alive.current && epoch === generation.current) onText(result.text)
    } catch (error) {
      if (alive.current && epoch === generation.current) onError(errorText(error))
    } finally {
      if (alive.current && epoch === generation.current) { setState('idle'); onBusy(false) }
    }
  }
  finishRef.current = () => void finish()
  return <div className="kh-voice-input" aria-live="polite">
    {state === 'idle' ? <button type="button" disabled={disabled} onClick={() => void start()} aria-label="语音输入" title="本地语音转文字，确认后发送"><Mic size={17}/><span>语音输入</span></button> : <>
      {state === 'recording' ? <button type="button" className="kh-recording" onClick={() => void finish()} aria-label="结束录音并转文字"><Square size={15}/>结束录音 {seconds}s</button> : <span><LoaderCircle size={16}/>{state === 'starting' ? '连接麦克风…' : '本地转写中…'}</span>}
      <button type="button" onClick={cancel} aria-label="取消录音或转写"><X size={15}/></button>
    </>}
  </div>
}
