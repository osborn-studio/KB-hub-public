'use client'
import {useEffect} from 'react'
import {useRouter} from 'next/navigation'

// Compatibility for old bookmarks; Wiki UI and its data hooks are not imported.
export default function HiddenWiki() {
  const router=useRouter()
  useEffect(() => {
    const old=new URLSearchParams(window.location.search), query=new URLSearchParams()
    for(const key of ['library','folder','source']) {const value=old.get(key); if(value) query.set(key,value)}
    router.replace('/library'+(query.size ? '?'+query : ''))
  }, [router])
  return null
}
