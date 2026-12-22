'use client'
import dynamic from 'next/dynamic'
const NotesWorkspace = dynamic(() => import('@/components/knowhub/notes/ChenNotesWorkspace'), {
  ssr: false,
  loading: () => <p role="status">正在打开笔记工作台…</p>,
})
export default function NotesPage() {
  return <NotesWorkspace />
}
