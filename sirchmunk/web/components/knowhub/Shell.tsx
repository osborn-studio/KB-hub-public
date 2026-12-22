'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  Bell,
  Bot,
  NotebookPen,
  BookOpen,
  Boxes,
  ChartNoAxesCombined,
  FileText,
  Flame,
  LogOut,
  Menu,
  MessageSquare,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  RefreshCw,
  Settings,
  Users,
  X,
  Zap,
} from 'lucide-react'
import { useKnowhub } from '@/context/KnowhubContext'
import { date, errorText, Job, labels, list, post, useResource } from '@/lib/knowhub'
import { Badge, Empty, ErrorBox, Loading } from './UI'
import GlobalSearch from './GlobalSearch'
import KnowhubLogo from './KnowhubLogo'
import BotWorkspace from './BotWorkspace'
const mainNav = [
  ['/', '对话', MessageSquare],
  ['/library', '知识库', FileText],
  ['/notes', '笔记与待办', NotebookPen],
  ['/assistant', 'kbot 助手', Bot],
  ['/hotspot', '行业热点', Flame],
  ['/knowledge', '知识簇', Boxes],
  ['/summary', '知识总结', ChartNoAxesCombined],
  ['/ontology', '本体建模', Network],
  ['/usage', 'Token 消耗', Zap],
] as const
const manageNav = [
  ['/plugins', '插件管理', Puzzle],
  ['/organization', '组织与权限', Users],
  ['/settings', '设置', Settings],
] as const
// Shared by the rail and page header, independent of which route loads first.
const featureColors: Record<string, string> = {
  '/': '#087bbd', '/assistant': '#087bbd', '/library': '#079c91',
  '/notes': '#7757d5', '/hotspot': '#e57719',
  '/summary': '#087bbd', '/knowledge': '#087bbd', '/ontology': '#089f85',
  '/usage': '#087bbd', '/plugins': '#087bbd', '/organization': '#087bbd', '/settings': '#087bbd',
}
export default function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname(),
    kh = useKnowhub()
  const [notifications, setNotifications] = useState(false),
    [logoutError, setLogoutError] = useState('')
  const [botOpened, setBotOpened] = useState(false)
  useEffect(() => {
    if (pathname === '/assistant') setBotOpened(true)
    if (!kh.user) setBotOpened(false)
  }, [pathname, kh.user])
  const [collapsed, setCollapsed] = useState(false),
    [mobile, setMobile] = useState(false),
    [mobileOpen, setMobileOpen] = useState(false)
  const railRef = useRef<HTMLElement>(null),
    toggleRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem('kh-rail-collapsed') === '1')
    } catch {}
    const query = window.matchMedia('(max-width: 800px)')
    const update = () => {
      setMobile(query.matches)
      if (!query.matches) setMobileOpen(false)
    }
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    setMobileOpen(false)
  }, [pathname])
  useEffect(() => {
    if (!mobile || !mobileOpen) return
    const previous = document.activeElement as HTMLElement | null
    const getButtons = () =>
      Array.from(
        railRef.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled])') || []
      ).filter(item => item.offsetParent !== null)
    getButtons()[0]?.focus()
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setMobileOpen(false)
        return
      }
      if (event.key !== 'Tab') return
      const buttons = getButtons(),
        first = buttons[0],
        last = buttons[buttons.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', keyboard)
    return () => {
      document.body.style.overflow = overflow
      window.removeEventListener('keydown', keyboard)
      ;(previous?.isConnected ? previous : toggleRef.current)?.focus()
    }
  }, [mobile, mobileOpen])
  const toggleRail = () => {
    if (mobile) {
      setMobileOpen(v => !v)
      return
    }
    setCollapsed(old => {
      const value = !old
      try {
        localStorage.setItem('kh-rail-collapsed', value ? '1' : '0')
      } catch {}
      return value
    })
  }
  if (pathname === '/login') return <>{children}</>
  if (kh.checking) return <Loading text="正在验证身份…" />
  if (!kh.user) return <Loading text={kh.embedded ? '正在连接 DSH 项目…' : '正在返回登录…'} />
  const navLink = ([path, name, Icon]: (typeof mainNav)[number] | (typeof manageNav)[number]) => (
    <Link
      key={path}
      prefetch={false}
      href={path}
      className={pathname === path ? 'active' : ''}
      style={{ '--feature-color': featureColors[path] } as CSSProperties}
      aria-current={pathname === path ? 'page' : undefined}
      aria-label={name}
      title={name}
      onClick={() => setMobileOpen(false)}
    >
      <span className="kh-nav-icon"><Icon size={17} strokeWidth={1.9} aria-hidden="true" /></span>
      <span className="kh-nav-label">{name}</span>
    </Link>
  )
  return (
    <div
      className={`kh-app kh-app-v2 kh-apple-workspace kh-sky-workspace ${collapsed ? 'kh-rail-collapsed' : ''} ${mobileOpen ? 'kh-mobile-nav-open' : ''} ${['/', '/library'].includes(pathname) ? 'kh-with-context' : ''}`}
    >
      <a className="kh-skip" href="#main-content">
        跳到主内容
      </a>
      {mobile && mobileOpen && (
        <button
          className="kh-mobile-backdrop"
          tabIndex={-1}
          aria-label="关闭导航"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside
        id="kh-navigation"
        ref={railRef}
        className="kh-rail"
        aria-label="工作台导航"
        role={mobile && mobileOpen ? 'dialog' : undefined}
        aria-modal={mobile && mobileOpen ? true : undefined}
        aria-hidden={mobile && !mobileOpen ? true : undefined}
        inert={mobile && !mobileOpen}
      >
        <div className="kh-rail-heading">
          <Link
            href="/"
            className="kh-brand-lockup"
            aria-label="Knowhub 首页"
            onClick={() => setMobileOpen(false)}
          >
            <KnowhubLogo />
          </Link>
          <button
            className="kh-mobile-nav-close kh-icon"
            aria-label="关闭导航"
            onClick={() => setMobileOpen(false)}
          >
            <X size={19} />
          </button>
        </div>
        <nav className="kh-primary-nav" aria-label="主导航">
          <small className="kh-nav-section">工作中心</small>
          {mainNav.filter(([path]) => ['/', '/assistant'].includes(path)).map(navLink)}
          <small className="kh-nav-section">知识资产</small>
          {mainNav.filter(([path]) => ['/library', '/notes'].includes(path)).map(navLink)}
          <small className="kh-nav-section">洞察与图谱</small>
          {[mainNav[4], mainNav[6], mainNav[5], mainNav[7]].map(navLink)}
        </nav>
        <nav className="kh-management-nav" aria-label="管理导航">
          <small className="kh-nav-section">系统管理</small>
          {mainNav.filter(([path])=>path==='/usage').map(navLink)}
          {(kh.user.role === 'admin'
            ? manageNav
            : manageNav.filter(([path]) => path === '/settings')
          ).map(navLink)}
          {!kh.embedded && (
            <button
              className="kh-rail-logout"
              aria-label="退出登录"
              title="退出登录"
              onClick={() => {
                if (window.dispatchEvent(new Event('kh-before-navigate', { cancelable: true })))
                  void kh.logout().catch(e => setLogoutError(errorText(e)))
              }}
            >
              <LogOut size={18} />
              <span>退出登录</span>
            </button>
          )}
        </nav>
      </aside>
      <div className="kh-frame" inert={mobile && mobileOpen}>
        <header className="kh-topbar">
          <button
            ref={toggleRef}
            className="kh-sidebar-toggle kh-icon"
            aria-label={
              mobile ? (mobileOpen ? '关闭导航' : '打开导航') : collapsed ? '展开导航' : '折叠导航'
            }
            title={mobile ? '导航' : collapsed ? '展开导航' : '折叠导航'}
            aria-expanded={mobile ? mobileOpen : !collapsed}
            aria-controls="kh-navigation"
            onClick={toggleRail}
          >
            {mobile ? (
              <Menu size={20} />
            ) : collapsed ? (
              <PanelLeftOpen size={19} />
            ) : (
              <PanelLeftClose size={19} />
            )}
          </button>
          {/* The active knowledge base is selected inside the knowledge/library views.
              Keeping the global bar focused on navigation avoids a second, ambiguous
              scope control in the Bot and hotspot workflows. */}
          <div className="kh-feature-heading" style={{ '--feature-color': featureColors[pathname] || 'var(--color-primary)' } as CSSProperties}>
            {(() => { const item = [...mainNav, ...manageNav].find(([path]) => path === pathname); if (!item) return null; const Icon = item[2]; return <><span className="kh-nav-icon"><Icon size={15}/></span><strong>{item[1]}</strong></> })()}
          </div>
          <GlobalSearch disabled={mobile && mobileOpen} />
          <div className="kh-top-controls">
            <button
              className="kh-icon"
              aria-label="处理通知"
              title="通知与任务"
              aria-expanded={notifications}
              onClick={() => setNotifications(v => !v)}
            >
              <Bell size={19} />
            </button>
            <Link
              href="/settings"
              className="kh-profile"
              aria-label="账户设置"
              title={kh.user.name || kh.user.username}
            >
              <span className="kh-avatar">{(kh.user.name || kh.user.username).slice(0, 1)}</span>
              <strong>{kh.user.name || kh.user.username}</strong>
            </Link>
          </div>
        </header>
        {(kh.error || logoutError) && (
          <ErrorBox error={kh.error || logoutError} retry={() => void kh.refresh()} />
        )}
        <main id="main-content" className="kh-main" tabIndex={-1}>
          {children}
          {botOpened && kh.user && <div style={{display:pathname === '/assistant' ? 'contents' : 'none'}}>
            <BotWorkspace key={kh.user.id}/>
          </div>}
        </main>
      </div>
      {notifications && <Notifications close={() => setNotifications(false)} />}
      <div role="status" aria-live="polite" className={kh.notice ? 'kh-toast' : ''}>
        {kh.notice}
      </div>
    </div>
  )
}
function Notifications({ close }: { close: () => void }) {
  const kh = useKnowhub()
  const resource = useResource<Job[]>(`/jobs?refresh=${kh.refreshKey}`, 5000)
  const [filter, setFilter] = useState('active')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const jobs = list(resource.data).filter(
    job =>
      filter === 'all' ||
      (filter === 'failed'
        ? ['error', 'failed'].includes(job.status)
        : !['success', 'done', 'completed', 'failed', 'error'].includes(job.status))
  )
  return (
    <aside
      className="kh-notifications"
      aria-label="通知与任务"
      onKeyDown={e => {
        if (e.key === 'Escape') close()
      }}
    >
      <header>
        <div>
          <h2>通知与任务</h2>
          <p>文件处理在后台继续运行</p>
        </div>
        <button className="kh-icon" aria-label="关闭通知" onClick={close}>
          <X size={20} />
        </button>
      </header>
      <div className="kh-tabs">
        {[
          ['active', '文件处理中'],
          ['failed', '处理失败'],
          ['all', '全部'],
        ].map(([id, title]) => (
          <button className={filter === id ? 'active' : ''} key={id} onClick={() => setFilter(id)}>
            {title}
          </button>
        ))}
      </div>
      {error && <ErrorBox error={error} />}
      <div className="kh-notification-list">
        {resource.error ? (
          <ErrorBox error={resource.error} retry={resource.reload} />
        ) : resource.loading && !resource.data ? (
          <Loading />
        ) : !jobs.length ? (
          <Empty title="当前没有任务" />
        ) : (
          jobs.map(job => (
            <details className="kh-job" key={job.id}>
              <summary>
                <strong>{job.name}</strong>
                <Badge value={job.status} />
              </summary>
              <small>{date(job.updated_at)}</small>
              <ol>
                {job.stages?.map((stage, i) => (
                  <li key={i}>
                    <span>{labels[stage.name] || stage.name}</span>
                    <Badge value={stage.status} />
                    {stage.error && <p className="kh-text-error">{stage.error}</p>}
                  </li>
                ))}
              </ol>
              <div className="kh-actions">
                {['failed', 'error'].includes(job.status) && (
                  <button
                    disabled={busy === job.id}
                    onClick={async () => {
                      setBusy(job.id)
                      try {
                        await post(`/jobs/${job.id}/retry`)
                        await resource.reload()
                      } catch (e) {
                        setError(errorText(e))
                      } finally {
                        setBusy('')
                      }
                    }}
                  >
                    <RefreshCw size={15} />
                    重试
                  </button>
                )}
                <Link className="kh-button" href={`/library?source=${job.source_id}`} onClick={close}>
                  打开资料
                </Link>
              </div>
            </details>
          ))
        )}
      </div>
    </aside>
  )
}
