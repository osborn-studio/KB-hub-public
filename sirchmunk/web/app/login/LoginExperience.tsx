'use client'
import {useEffect, useRef, useState} from 'react'
import {useKnowhub} from '@/context/KnowhubContext'
import {api, errorText} from '@/lib/knowhub'
import {ErrorBox} from '@/components/knowhub/UI'
import KnowledgePlanet from '@/components/knowhub/KnowledgePlanet'
import {Eye, EyeOff, ArrowUpRight, ArrowRight, Network, Check, FileText, Link2, BookOpen, Layers3, ListChecks} from 'lucide-react'
import './login.css'

const EDITION = '2027'
type Totals = {libraries: number; sources: number; notes: number; tasks: number}
const format = (n: number) => new Intl.NumberFormat('zh-CN').format(n)

export default function LoginExperience() {
  const kh = useKnowhub()
  const [username, setUsername] = useState(''), [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false), [error, setError] = useState('')
  const [busy, setBusy] = useState(false), [phase, setPhase] = useState('intro')
  const [reduced, setReduced] = useState(false)
  const [totals, setTotals] = useState<Totals | null>(null)
  const [clock, setClock] = useState('')
  const lock = useRef(false), mounted = useRef(true), skip = useRef<(() => void) | null>(null)
  const skipTransition = useRef(false)
  useEffect(() => {
    mounted.current = true
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => {setReduced(media.matches); if (media.matches) {setPhase(old => old === 'intro' ? 'idle' : old)}}
    update(); media.addEventListener('change', update)
    return () => {mounted.current = false; media.removeEventListener('change', update); skip.current?.()}
  }, [])
  useEffect(() => {
    if (phase !== 'intro') return
    const timer = setTimeout(() => setPhase('idle'), 1400)
    return () => clearTimeout(timer)
  }, [phase])
  useEffect(() => {
    const tick = () => {if (!document.hidden) setClock(new Date().toLocaleTimeString('zh-CN', {hour12: false}))}
    tick(); const timer = setInterval(tick, 1000); return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    let pending = false
    const refresh = async () => {
      if (document.hidden || pending) return
      pending = true
      try {
        const data = await api<Totals>('/login-stats', {signal: controller.signal})
        if (!controller.signal.aborted) setTotals(data)
      } catch {if (!controller.signal.aborted) setTotals(null)}
      finally {pending = false}
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 30000)
    document.addEventListener('visibilitychange', refresh)
    return () => {controller.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', refresh)}
  }, [])
  const wait = (ms: number) => new Promise<void>(resolve => {
    const finish = () => {clearTimeout(timer); skip.current = null; resolve()}
    const timer = setTimeout(finish, ms); skip.current = finish
  })
  const real = !!kh.user && !kh.checking && phase !== 'authenticating'
  const metrics = [
    {label: '知识库', value: totals?.libraries, icon: Layers3},
    {label: '来源文件', value: totals?.sources, icon: FileText},
    {label: '知识笔记', value: totals?.notes, icon: BookOpen},
    {label: '待办事项', value: totals?.tasks, icon: ListChecks},
  ]
  return <main className="kp-login" data-phase={phase} >
    <header className="kp-header">
      <a href="/login" className="kp-brand" aria-label="Knowhub 登录首页"><Network size={24}/><span>Knowhub</span></a>
      <span className="kp-edition">知识宇宙 / {EDITION}</span>
      <div className="kp-playback"><span className="kp-clock"><i/>{clock || '本地时间'}</span>
      </div>
    </header>
    <div className="kp-world">
      <section className="kp-story" aria-label="知识数据展示">
        <h1>让知识，<br/><span>连接成宇宙。</span></h1>
        <p className="kp-story-copy">每一份资料，都是新的起点。<br/>从发现，到关联，再到行动。</p>
        <div className="kp-metrics">{metrics.map(({label, value, icon: Icon}, i) => <div className={`kp-metric kp-metric-${i}`} key={label}>
          <Icon size={17}/><strong key={value}>{value === undefined ? '—' : format(value)}</strong><span>{label}</span></div>)}</div>
      </section>
      <section className="kp-universe" aria-label="2027 知识星球">
        <div className="kp-year" aria-hidden="true">{EDITION}</div>
        <div className="kp-orbit-label kp-label-top"><Network size={16}/>知识正在连接</div>
        <div className="kp-planet-stage"><KnowledgePlanet paused={reduced} active={busy}/></div>
        <div className="kp-orbit-label kp-label-bottom"><Link2 size={15}/>{real ? '你的下一次发现，从这里开始' : '资料 → 笔记 → 关联 → 行动'}</div>
        <p className="kp-drag-hint">拖动星球，探索不同视角 <ArrowUpRight size={14}/></p>
      </section>
      <section className="kp-form-panel" aria-labelledby="kp-login-heading">
        <div className="kp-form-mark"><Layers3 size={23}/><span>你的知识，<br/>在这里汇合。</span><ArrowUpRight size={27}/></div>
        <h2 id="kp-login-heading">欢迎回来</h2><p className="kp-form-copy">登录，继续你的下一次发现。</p>
        <form className="kp-form" onSubmit={async e => {
          e.preventDefault(); if (lock.current) return
          lock.current = true; skipTransition.current = false; setBusy(true); setError(''); setPhase('authenticating')
          try {await kh.login(username.trim(), password, {beforeNavigate: async () => {
            if (!mounted.current) return
            setPassword(''); setPhase('connected'); await wait(reduced ? 100 : 650)
            if (!mounted.current || skipTransition.current) return
            setPhase('departing'); await wait(reduced ? 100 : 950)
          }})} catch (err) {if (mounted.current) {setError(errorText(err)); setPhase('idle')}}
          finally {lock.current = false; if (mounted.current) setBusy(false)}
        }}>
          <label><span>账号</span><input required autoComplete="username" name="username" placeholder="请输入账号" value={username} onChange={e => setUsername(e.target.value)} readOnly={busy}/></label>
          <label><span>密码</span><div className="kp-password"><input type={showPassword ? 'text' : 'password'} required autoComplete="current-password" name="password" placeholder="请输入密码" value={password} onChange={e => setPassword(e.target.value)} readOnly={busy}/>
            <button type="button" onClick={() => setShowPassword(v => !v)} aria-pressed={showPassword} aria-label={showPassword ? '隐藏密码' : '显示密码'}>{showPassword ? <EyeOff size={19}/> : <Eye size={19}/>}</button></div></label>
          {error && <ErrorBox error={error}/>}
          <button className="kp-submit" disabled={busy} type="submit"><span>{phase === 'connected' || phase === 'departing' ? '正在进入工作台' : busy ? '正在验证身份…' : '登录工作台'}</span>{phase === 'connected' ? <Check size={20}/> : <ArrowRight size={20}/>}</button>
          <p className="kp-help">账号或访问遇到问题，请联系管理员。</p>
        </form>
        <div className="kp-form-footer"><span>一处汇集，无限关联。</span><span>{EDITION}<ArrowUpRight size={14}/></span></div>
      </section>
    </div>
    <footer className="kp-footer"><span>原文有据 · 思考有迹 · 知识相连</span><span>KNOWHUB / A CONNECTED WORLD</span><span>{real ? '已连接你的知识空间' : '登录后连接你的真实知识空间'}</span></footer>
    <div className="kp-scene-wipe" aria-hidden="true"><Network size={70}/><span>KNOWHUB {EDITION}</span></div>
    {(phase === 'intro' || phase === 'connected' || phase === 'departing') && <button className="kp-skip" onClick={() => {if (phase === 'intro') setPhase('idle'); else {skipTransition.current = true; skip.current?.()}}}>跳过动画 <ArrowRight size={15}/></button>}
    <span className="kh-sr" role="status">{phase === 'connected' || phase === 'departing' ? '登录成功，正在进入工作台。' : ''}</span>
  </main>
}
