'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Bot, Check, FileCode2, LoaderCircle, Puzzle, RefreshCw } from 'lucide-react'
import { useKnowhub } from '@/context/KnowhubContext'
import { api, errorText } from '@/lib/knowhub'
import { ErrorBox } from '@/components/knowhub/UI'
import { capabilityLabels, type PluginInfo } from '@/components/knowhub/plugins/types'
import BotSkillsWorkspace from '@/components/knowhub/plugins/BotSkillsWorkspace'
import './plugins.css'

export default function PluginsPage() {
  const kh = useKnowhub()
  const [tab,setTab] = useState<'plugins'|'skills'>('plugins')
  const [skillsVisited,setSkillsVisited] = useState(false)
  const [plugin, setPlugin] = useState<PluginInfo | null>(null)
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false)
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [retry, setRetry] = useState(0)
  const operation = useRef<AbortController | null>(null)
  const isAdmin = kh.user?.role === 'admin'
  useEffect(() => () => operation.current?.abort(), [])
  useEffect(() => {
    if (!isAdmin) { setLoading(false); return }
    const controller = new AbortController()
    const timeout = setTimeout(() => { setError('读取插件信息超时，请重试。'); setLoading(false); controller.abort() }, 15000)
    setLoading(true); setError('')
    void api<PluginInfo[]>('/plugins', { signal: controller.signal })
      .then(rows => { if (!controller.signal.aborted) setPlugin(rows.find(p => p.id === 'ds-bot') || null) })
      .catch(e => { if (!controller.signal.aborted) setError(errorText(e)) })
      .finally(() => { clearTimeout(timeout); if (!controller.signal.aborted) setLoading(false) })
    return () => { clearTimeout(timeout); controller.abort() }
  }, [isAdmin, retry])
  async function changeEnabled() {
    if (!plugin || busy || !isAdmin) return
    const action = plugin.enabled ? 'disable' : 'enable'
    if (!window.confirm(plugin.enabled ? '停用 kbot 将阻止新的助手执行，并停止插件工作空间。确认停用？' : '启用 kbot，允许用户在当前权限范围内打开助手？')) return
    const controller = new AbortController(); operation.current = controller
    const timeout = setTimeout(() => { setError('操作等待超时，请刷新核对插件状态后再操作。'); setBusy(false); controller.abort() }, 20000)
    setBusy(true); setError(''); setNotice('')
    try {
      await api('/plugins/ds-bot/' + action, { method: 'POST', body: JSON.stringify({ confirm: true }), signal: controller.signal })
      if (!controller.signal.aborted) { setNotice(action === 'enable' ? 'kbot 插件已启用。' : 'kbot 插件已停用。'); setRetry(v => v + 1) }
    } catch (e) { if (!controller.signal.aborted) setError(errorText(e)) }
    finally { clearTimeout(timeout); if (!controller.signal.aborted) setBusy(false) }
  }
  return <section className="kh-plugins" aria-label="插件管理">
    <header className="kh-plugins-heading"><div><h1>插件与 Skill</h1><p>插件扩展应用能力，Skill 定义 Bot 的工作方法。</p></div>{isAdmin && <button className="kh-plugins-refresh" disabled={loading || busy} onClick={() => setRetry(v => v + 1)}><RefreshCw size={15} />刷新插件状态</button>}</header>
    {!isAdmin ? <div className="kh-plugins-empty"><h2>需要管理员权限</h2><p>请联系管理员管理 kbot 的安装与启停。</p><Link href="/assistant">返回助手</Link></div> : <>
      {error && <ErrorBox error={error} retry={() => setRetry(v => v + 1)} />}
      {notice && <p className="kh-plugins-notice" role="status"><Check size={15} />{notice}</p>}
      <nav className="kh-plugin-tabs" aria-label="插件与技能分类"><button aria-pressed={tab==='plugins'} onClick={()=>setTab('plugins')}><Puzzle size={17}/>插件</button><button aria-pressed={tab==='skills'} onClick={()=>{setSkillsVisited(true);setTab('skills')}}><FileCode2 size={17}/>Skill 技能</button></nav>
      {skillsVisited&&<div hidden={tab!=='skills'}><BotSkillsWorkspace/></div>}
      <section hidden={tab!=='plugins'} aria-label="插件安装与启停">
      {loading && !plugin ? <p className="kh-plugins-loading" role="status"><LoaderCircle size={17} />正在读取Bot 组件…</p> : !plugin ? <div className="kh-plugins-empty"><h2>尚未发现kbot</h2><p>请检查 kbot 源码和运行依赖是否已安装。</p></div> : <article className="kh-plugin-entry">
        <header><div className="kh-plugin-identity"><span className="kh-plugin-icon"><Bot size={25} strokeWidth={1.5} /></span><div><h2>kbot</h2><p>知识库内的智能助理工作区</p></div></div><span className={'kh-plugin-state ' + (plugin.enabled && plugin.installed ? 'enabled' : '')}><i />{!plugin.installed ? '未安装' : plugin.enabled ? '已启用' : '已停用'}</span></header>
        <dl className="kh-plugin-details"><div><dt>插件版本</dt><dd>{plugin.version || '服务端未提供'}</dd></div><div><dt>运行内核版本</dt><dd>{plugin.harness_version || '服务端未提供'}</dd></div><div><dt>安装来源</dt><dd>{plugin.source || plugin.provenance?.repository || '服务端未提供来源信息'}</dd></div>{plugin.provenance?.commit && <div><dt>来源提交</dt><dd className="kh-plugin-commit">{plugin.provenance.commit}</dd></div>}{plugin.provenance?.license && <div><dt>许可证</dt><dd>{plugin.provenance.license}</dd></div>}</dl>
        <section className="kh-plugin-capabilities"><h3>Bot 能力</h3>{plugin.capabilities?.length ? <ul>{plugin.capabilities.map(c => <li key={c}><Check size={14} />{({files:'文件处理',terminal:'终端与代码执行',browser:'浏览器',memory:'记忆',mcp:'MCP 与技能',schedules:'定时任务','bot.team':'多 Bot 团队'} as Record<string,string>)[c] || capabilityLabels[c] || c}</li>)}</ul> : <p>服务端未提供能力清单；请核对插件配置。</p>}<p>操作仍受当前用户与知识库权限约束。原版 Bot 产生的结果和草稿，需要确认后才能保存为笔记。</p></section>
        <footer><div><strong>{plugin.enabled ? '停用后停止 Bot 工作区' : '启用 kbot 工作区'}</strong><p>启停操作保留现有知识库笔记、待办与原生 Bot 回执。</p></div><div className="kh-plugin-actions"><button className={plugin.enabled ? 'kh-plugin-disable' : 'kh-plugin-enable'} disabled={busy || loading || !plugin.installed} onClick={() => void changeEnabled()}>{busy ? '正在更新…' : plugin.enabled ? '停用 kbot' : '启用 kbot'}</button></div></footer>
      </article>}
      <p className="kh-plugins-footnote">团队、文件、终端、浏览器、记忆与 MCP 等功能沿用原始 Bot 实现，可在助手设置中配置。</p>
      </section>
    </>}
  </section>
}
