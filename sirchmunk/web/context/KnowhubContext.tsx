'use client'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { api, errorText, Library, list, Member, post } from '@/lib/knowhub'
import { dshParentOrigin } from '@/lib/dsh-embed'
type Context = {
  user: Member | null
  checking: boolean
  embedded: boolean
  libraries: Library[]
  library: Library | null
  space: string
  setSpace: (space: string) => void
  selectLibrary: (id: string, options?: { replace?: boolean }) => void
  refresh: () => Promise<void>
  login: (username: string, password: string, options?: {beforeNavigate?: () => Promise<void>}) => Promise<void>
  logout: () => Promise<void>
  error: string
  notice: string
  notify: (message: string) => void
  refreshKey: number
  changed: () => void
}
const KnowhubContext = createContext<Context | null>(null)
export function KnowhubProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const [user, setUser] = useState<Member | null>(null)
  const [checking, setChecking] = useState(true)
  const [embedded, setEmbedded] = useState(false)
  const [libraries, setLibraries] = useState<Library[]>([])
  const [libraryId, setLibraryId] = useState('')
  const [space, setSpaceValue] = useState('personal')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const refresh = useCallback(async () => {
    try {
      const values = list(await api<Library[]>('/libraries'))
      setLibraries(values)
      setError('')
      setLibraryId(old => (values.some(v => v.id === old) ? old : ''))
    } catch (e) {
      setError(errorText(e))
      setLibraries([])
    }
  }, [])
  const expire = useCallback(() => {
    setUser(null)
    setLibraries([])
    const parentOrigin = dshParentOrigin()
    if (parentOrigin) {
      setChecking(true)
      window.parent.postMessage({ type: 'knowhub:session-required' }, parentOrigin)
      return
    }
    const next = window.location.pathname + window.location.search
    router.replace(`/login?next=${encodeURIComponent(next)}`)
  }, [router])
  useEffect(() => {
    setEmbedded(Boolean(dshParentOrigin()))
    void api<Member>('/me')
      .then(async u => {
        setUser(u)
        await refresh()
      })
      .catch(() => {
        if (window.location.pathname != '/login') expire()
      })
      .finally(() => setChecking(false))
    window.addEventListener('kh-session-expired', expire)
    return () => window.removeEventListener('kh-session-expired', expire)
  }, [expire, refresh])
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const id = params.get('library')
    const sp = params.get('space')
    if (id) setLibraryId(id)
    if (sp === 'company' || sp === 'personal') setSpaceValue(sp)
  }, [pathname])
  const library =
    libraries.find(l => l.id === libraryId) || libraries.find(l => l.space === space) || null
  useEffect(() => {
    if (library && library.id === libraryId) setSpaceValue(library.space)
  }, [library, libraryId])
  const selectLibrary = (id: string, options: { replace?: boolean } = {}) => {
    if (!window.dispatchEvent(new Event('kh-before-navigate', { cancelable: true }))) return
    setLibraryId(id)
    const target = libraries.find(l => l.id === id)
    if (target) setSpaceValue(target.space)
    const url = new URL(window.location.href)
    url.searchParams.set('library', id)
    url.searchParams.delete('folder')
    url.searchParams.delete('page')
    const method = options.replace ? 'replaceState' : 'pushState'
    window.history[method](null, '', url)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }
  const setSpace = (value: string) => {
    if (!window.dispatchEvent(new Event('kh-before-navigate', { cancelable: true }))) return
    setSpaceValue(value)
    const lib = libraries.find(l => l.space === value)
    setLibraryId(lib?.id || '')
    const url = new URL(window.location.href)
    url.searchParams.set('space', value)
    url.searchParams.delete('folder')
    url.searchParams.delete('page')
    if (lib) url.searchParams.set('library', lib.id)
    else url.searchParams.delete('library')
    window.history.replaceState(null, '', url)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }
  const login = async (username: string, password: string, options?: {beforeNavigate?: () => Promise<void>}) => {
    const u = await post<Member>('/login', { username, password })
    setUser(u)
    await refresh()
    const next = new URLSearchParams(window.location.search).get('next')
    const safe =
      next && /^\/(?:$|[a-z])/.test(next) && !next.startsWith('/login') && !next.includes('\\')
        ? next
        : '/'
    // Finish presentation only after authentication; preserve centralized redirect validation.
    try { await options?.beforeNavigate?.() } finally { router.replace(safe) }
  }
  const logout = async () => {
    await post('/logout')
    setUser(null)
    setLibraries([])
    router.replace('/login')
  }
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(''), 6000)
    return () => clearTimeout(t)
  }, [notice])
  return (
    <KnowhubContext.Provider
      value={{
        user,
        checking,
        embedded,
        libraries,
        library,
        space,
        setSpace,
        selectLibrary,
        refresh,
        login,
        logout,
        error,
        notice,
        notify: setNotice,
        refreshKey,
        changed: () => setRefreshKey(v => v + 1),
      }}
    >
      {children}
    </KnowhubContext.Provider>
  )
}
export function useKnowhub() {
  const value = useContext(KnowhubContext)
  if (!value) throw new Error('KnowhubProvider required')
  return value
}
