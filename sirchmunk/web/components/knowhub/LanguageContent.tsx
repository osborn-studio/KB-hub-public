'use client'
import {useEffect, useRef, useState, ReactNode, useId} from 'react'
import {LoaderCircle, Square, Volume2} from 'lucide-react'
import {ContentRef, LanguageSnapshot, LanguageTask, languageRequest, likelyEnglish, waitTask} from '@/lib/language'
import {speechPlayer, SpeechState} from '@/lib/speech-player'
import {Markdown} from './UI'

type Props = {
  contentRef: ContentRef; text?: string; disabled?: boolean; label?: string;
  children?: (value: {text: string; translated: boolean; actions: ReactNode; renderText: (part: string) => string}) => ReactNode;
}

export default function LanguageContent({contentRef, text = '', disabled = false, label = '当前正文', children}: Props) {
  const owner = useId()
  const key = JSON.stringify(contentRef) + text
  const sequence = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const snapshot = useRef<LanguageSnapshot | null>(null)
  const [translation, setTranslation] = useState<LanguageTask | null>(null)
  const [translating, setTranslating] = useState(false)
  const [translationStatus, setTranslationStatus] = useState('')
  const [speech, setSpeech] = useState<SpeechState>('idle')
  const [error, setError] = useState('')
  useEffect(() => {
    sequence.current++; snapshot.current = null; controller.current?.abort(); speechPlayer.stop(owner)
    setTranslation(null); setTranslating(false); setError('')
    return () => { sequence.current++; controller.current?.abort(); speechPlayer.stop(owner) }
  }, [key, owner])

  async function resolve(signal: AbortSignal) {
    const value = await languageRequest<LanguageSnapshot>('/resolve', {ref: contentRef}, signal)
    // If caller displays an explicit text body, do not silently process a newer
    // upstream body under the old title. Formatting whitespace is immaterial.
    if (text && text.replace(/\s+/g,' ').trim() !== value.text.replace(/\s+/g,' ').trim()) {
      throw new Error('正文已更新，请刷新当前内容后重试')
    }
    snapshot.current = value
    return value
  }

  async function toggleTranslation() {
    speechPlayer.stop(owner); setError('')
    if (translation) { sequence.current++; controller.current?.abort(); setTranslating(false); setTranslation(null); return }
    const seq = ++sequence.current
    controller.current?.abort()
    const active = new AbortController(); controller.current = active
    setTranslating(true)
    setTranslationStatus('正在读取正文…')
    try {
      const source = await resolve(active.signal)
      if (!source.translatable) return
      const task = await languageRequest<LanguageTask>('/translations', {ref: source.ref}, active.signal)
      const result = await waitTask(task, active.signal, progress => {
        if (seq !== sequence.current || active.signal.aborted) return
        const counts = progress.progress
        setTranslationStatus(progress.status === 'queued' ? '翻译已排队…' : counts
          ? `已翻译 ${counts.completed_units}/${counts.total_units} 段，其余显示原文…`
          : '正在翻译首批内容…')
        if (progress.text && counts?.completed_units && progress.content_hash === source.content_hash && progress.ref?.version === source.ref.version) {
          setTranslation(progress)
        }
      })
      if (seq !== sequence.current || active.signal.aborted) return
      if (result.status === 'unchanged') return
      if (result.content_hash !== source.content_hash || result.ref?.version !== source.ref.version || !result.text || !result.artifact_id) throw new Error('翻译结果与当前正文不一致')
      setTranslation(result)
    } catch (e) { if (!active.signal.aborted && seq === sequence.current) setError(`翻译未完成，未翻译部分保留原文。${e instanceof Error ? e.message : '请重试'}`) }
    finally { if (seq === sequence.current) setTranslating(false) }
  }

  function toggleSpeech() {
    if (speech === 'blocked') { speechPlayer.resume(owner); return }
    if (speech === 'playing' || speech === 'generating') { speechPlayer.stop(owner); return }
    setError('')
    void speechPlayer.start(owner, async signal => {
      const source = await resolve(signal)
      if (translation && source.content_hash !== translation.content_hash) throw new Error('译文已失效，请恢复原文后重试')
      return languageRequest<LanguageTask>('/speech', {
        ref: source.ref, text_variant: translation ? 'translation' : 'original',
        ...(translation ? {translation_id: translation.artifact_id} : {}),
      }, signal)
    }, (state, message) => { setSpeech(state); if (message) setError(message) })
  }

  const playing = ['generating','playing'].includes(speech)
  const speechTitle = speech === 'blocked' ? '点击播放' : playing ? '停止朗读' : `朗读${translation ? '译文' : label}`
  const actions = <span className="kh-language-tools" aria-label={`${label}语言操作`}>
    {(!text || translation || likelyEnglish(text)) && <button type="button" className={translation ? 'active' : ''} disabled={disabled || (translating && !translation)}
      aria-label={translation ? '恢复原文' : `翻译${label}`} title={translation ? '恢复原文' : '英文转简体中文'} aria-pressed={!!translation} onClick={() => void toggleTranslation()}>
      {translating ? <LoaderCircle size={18} className="kh-language-spin"/> : <span aria-hidden="true">译</span>}
    </button>}
    <button type="button" disabled={disabled || translating || (!!translation && !translation.complete)} onClick={toggleSpeech} aria-label={speechTitle} title={speechTitle} aria-pressed={playing}>
      {speech === 'generating' ? <LoaderCircle size={18} className="kh-language-spin"/> : playing ? <Square size={17}/> : <Volume2 size={19}/>}
    </button>
    {speech === 'blocked' && <span className="kh-language-hint" role="status">点击播放</span>}
    {translating && <span className="kh-language-hint" role="status">{translationStatus}</span>}
    {speech === 'generating' && <span className="kh-language-hint" role="status">正在准备音频，首段就绪后播放…</span>}
    {error && <span className="kh-language-hint" role="status">{error}</span>}
  </span>
  const shown = translation?.text || text
  function renderText(part: string) {
    if (!translation?.units || !part) return part
    const original = snapshot.current?.text || text
    // Python offsets count Unicode code points, so match using the same units.
    const chars = Array.from(original), start = Array.from(original.slice(0,original.indexOf(part))).length
    if (!original.includes(part)) return part
    const end = start + Array.from(part).length
    const pieces = translation.units.filter(unit => unit.start >= start && unit.end <= end)
    let cursor = start, result = ''
    for (const unit of pieces) { result += chars.slice(cursor,unit.start).join('') + unit.text; cursor = unit.end }
    return result + chars.slice(cursor,end).join('')
  }
  return <>{children ? children({text: shown, translated: !!translation, actions, renderText}) : <><div className="kh-language-bar">{actions}</div><Markdown>{shown}</Markdown></>}</>
}
