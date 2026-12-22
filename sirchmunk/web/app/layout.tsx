import type { Metadata } from 'next'
import './globals.css'
import './knowhub.css'
import './reference-ui.css'
import './apple-workspace.css'
import './answer-reading.css'
import './sky-workspace.css'
import { KnowhubProvider } from '@/context/KnowhubContext'
import Shell from '@/components/knowhub/Shell'
export const metadata: Metadata = {
  title: 'Knowhub · 投研知识工作台',
  description: '从原文与 Wiki 寻找依据，让研究可追溯。',
}
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <KnowhubProvider>
          <Shell>{children}</Shell>
        </KnowhubProvider>
      </body>
    </html>
  )
}
