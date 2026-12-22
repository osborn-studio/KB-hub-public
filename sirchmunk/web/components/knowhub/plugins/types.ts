export type PluginInfo = {
  id: string
  name: string
  version: string
  harness_version: string
  enabled: boolean
  installed: boolean
  capabilities?: string[]
  status?: string
  source?: string
  provenance?: { repository?: string; commit?: string; license?: string }
}

export type PluginLaunch = {
  scope_id: string
  frame_url: string | null
  state: 'idle' | 'starting' | 'ready' | 'failed'
  phase?: string
  elapsed_ms?: number
  message?: string
  metadata?: PluginInfo
}

// The status endpoint returns registration metadata with a nested runtime.
// The open endpoint returns PluginLaunch directly.
export type PluginStatus = PluginInfo & { runtime?: PluginLaunch }

export const capabilityLabels: Record<string, string> = {
  'knowledge.read': '检索与读取授权知识',
  'knowledge.draft': '提交笔记与待办草稿',
  'tasks.confirmed': '确认后创建待办',
  'models.platform': '调用平台授权模型',
  'bot.team': 'Bot 团队协作',
  search: '检索当前知识库', read_source: '读取授权原文', citations: '引用原文',
  drafts: '提交笔记草稿', tasks: '关联待办与执行回执', team: 'Bot 团队协作',
  knowledge_search: '检索当前知识库', source_read: '读取授权原文',
  note_draft: '提交笔记草稿', task_read: '读取关联待办', team_tools: 'Bot 团队协作',
}
