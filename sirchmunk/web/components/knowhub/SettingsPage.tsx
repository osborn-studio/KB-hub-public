'use client'
import { useEffect, useState } from 'react'
import { Plus, ShieldCheck } from 'lucide-react'
import { useKnowhub } from '@/context/KnowhubContext'
import { date, errorText, list, ModelConfig, patch, post, put, useQuery, useResource } from '@/lib/knowhub'
import { CloseButton, Badge, Empty, ErrorBox, Loading, Modal, Title, useDirty } from './UI'
import FeishuConnection from './FeishuConnection'
import AuditLog from './AuditLog'
import RuntimeLogs from './RuntimeLogs'
import LanguageSettings from './LanguageSettings'
import McpSettings from './McpSettings'
import './settings-navigation.css'
type Bindings = { bindings: Record<string, string>; purposes: string[] }
const purposes: Record<string, string> = {
  qa: '问答',
  summary: '摘要',
  classification: '分类',
  tags: '标签',
  wiki: 'Wiki 生成',
}
export default function SettingsPage() {
  const kh = useKnowhub()
  const query = useQuery()
  const [tab, setTab] = useState('account')
  const admin = kh.user?.role === 'admin' && kh.user.active
  const models = useResource<ModelConfig[]>(admin ? '/models' : null)
  const binding = useResource<Bindings>(admin ? '/model-bindings' : null)
  const system = useResource<Record<string, unknown>>('/system')
  const runtimeAvailable = system.data?.runtime_logs_available === true
  const [selected, setSelected] = useState<ModelConfig | null | undefined>(undefined)
  const [bindings, setBindings] = useState<Record<string, string>>({})
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useDirty(dirty)
  useEffect(() => {
    if (binding.data) {
      setBindings(binding.data.bindings)
      setDirty(false)
    }
  }, [binding.data])
  useEffect(() => {
    const requested = query.get('tab')
    const allowed = ['account', 'mcp', 'feishu', ...(admin ? [ 'models', 'language', 'logs', ...(runtimeAvailable ? ['runtime'] : [])] : [])]
    setTab(requested && allowed.includes(requested) ? requested : 'account')
    if (requested === 'data') window.history.replaceState(null, '', '/settings?tab=account')
  }, [admin, query, runtimeAvailable])
  const groups = [
    {name:'个人设置', items:[['account','账户与偏好']]},
    ...(admin ? [{name:'模型能力', items:[['models','模型与 API'],['language','翻译与朗读']]}] : []),
    {name:'连接与同步', items:[['mcp','MCP 接入'], ['feishu','个人飞书同步']]},
    ...(admin ? [{name:'运行与审计', items:[...(runtimeAvailable ? [['runtime','运行日志']] : []),['logs','操作日志']]}] : []),
  ]
  function changeTab(value:string) {
    if (dirty && !window.confirm('模型用途有未保存的修改，确定离开？')) return
    setTab(value)
    window.history.pushState(null, '', '/settings?tab='+value)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }
  return (
    <section className="kh-panel">
      <Title title="设置" description="管理工作台账户、共享模型和用途配置。" />
      <nav className="kh-settings-navigation" aria-label="设置分类">
        {groups.map(group=><div className="kh-settings-group" key={group.name}><span>{group.name}</span><div>
          {group.items.map(([value,label])=><button key={value} aria-current={tab===value?'page':undefined} onClick={()=>changeTab(value)}>{label}</button>)}
        </div></div>)}
      </nav>
      {tab === 'account' ? (
        <div style={{ maxWidth: 800 }}>
          <h2>账户信息</h2>
          {[
            ['姓名', kh.user?.name],
            ['账号', kh.user?.username],
            ['公司角色', kh.user?.role === 'admin' ? '管理员' : '普通成员'],
            ['账号状态', kh.user?.active ? '已启用' : '已停用：保留已有个人资料访问'],
          ].map(([label, value]) => (
            <div className="kh-row" key={label}>
              <span className="kh-muted">{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
          <div className="kh-row">
            <span>显示时间</span>
            <span>浏览器本地时区（{Intl.DateTimeFormat().resolvedOptions().timeZone}）</span>
          </div>
          <details style={{ marginTop: 30 }}>
            <summary>系统状态</summary>
            {system.error ? (
              <ErrorBox error={system.error} retry={system.reload} />
            ) : system.loading ? (
              <Loading />
            ) : (
              <>
                {[
                  ['身份验证', system.data?.authenticated ? '已验证' : '未知'],
                  ['共享模型', system.data?.model_available ? '已配置' : '尚未配置'],
                  ...(admin
                    ? [
                        ['数据库引擎', system.data?.database_engine === 'postgresql' ? 'PostgreSQL' : system.data?.database_engine === 'sqlite' ? 'SQLite' : '未知'],
                        ['数据库服务版本', String(system.data?.database_server_version || '未知')],
                        ['数据结构版本', String(system.data?.schema_version || '未知')],
                        ['成员数量', String(system.data?.member_count ?? '未知')],
                        ['模型配置数', String(system.data?.model_count ?? '未知')],
                      ]
                    : []),
                ].map(([k, v]) => (
                  <div className="kh-row" key={String(k)}>
                    <span>{k}</span>
                    <span>{v}</span>
                  </div>
                ))}
              </>
            )}
          </details>
          <button
            style={{ marginTop: 24 }}
            onClick={() => void kh.logout().catch(e => setError(errorText(e)))}
          >
            退出登录
          </button>
          {error && <ErrorBox error={error} />}
        </div>
      ) : tab === 'feishu' ? (
        <FeishuConnection />

      ) : tab === 'mcp' ? (
        <McpSettings />
      ) : tab === 'language' && admin ? (
        <LanguageSettings />
      ) : tab === 'runtime' && admin ? (
        <RuntimeLogs />
      ) : tab === 'logs' ? (
        <AuditLog />
      ) : (
        <>
          <div className="kh-settings-card">
            <Title
              title="模型配置"
              description="密钥只保存在服务端。测试草稿与保存配置是两个独立操作。"
              actions={
                <button className="primary" onClick={() => setSelected(null)}>
                  <Plus size={16} />
                  添加配置
                </button>
              }
            />
            {models.error ? (
              <ErrorBox error={models.error} retry={models.reload} />
            ) : models.loading ? (
              <Loading />
            ) : !list(models.data).length ? (
              <Empty title="还没有模型配置">
                <p>添加兼容的文本模型，然后绑定问答与 Wiki 用途。</p>
              </Empty>
            ) : (
              <div className="kh-table-wrap">
                <table className="kh-table">
                  <thead>
                    <tr>
                      <th>配置名称</th>
                      <th>协议 / 模型</th>
                      <th>密钥</th>
                      <th>状态</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list(models.data).map(m => (
                      <tr key={m.id}>
                        <td>
                          <strong>{m.name}</strong>
                          <br />
                          <small>配置版本 {m.version}</small>
                        </td>
                        <td>
                          {m.provider}
                          <br />
                          <small>{m.model}</small>
                        </td>
                        <td>{m.key_configured ? '已配置' : '未配置'}</td>
                        <td>
                          <Badge value={m.enabled ? 'active' : '已停用'} />
                        </td>
                        <td>
                          <button onClick={() => setSelected(m)}>编辑与测试</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="kh-settings-card">
            <h2>用途绑定</h2>
            <p className="kh-muted">保存后用于新任务；不会自动重新处理历史资料。</p>
            {binding.error && <ErrorBox error={binding.error} retry={binding.reload} />}{' '}
            {(binding.data?.purposes || Object.keys(purposes)).map(p => (
              <label className="kh-row" key={p}>
                <span>{purposes[p] || p}</span>
                <select
                  aria-label={`${purposes[p] || p}模型`}
                  value={bindings[p] || ''}
                  onChange={e => {
                    setBindings({ ...bindings, [p]: e.target.value })
                    setDirty(true)
                  }}
                >
                  <option value="">未绑定</option>
                  {list(models.data)
                    .filter(m => m.enabled && m.key_configured)
                    .map(m => (
                      <option key={m.id} value={m.id}>
                        {m.name} / {m.model}
                      </option>
                    ))}
                </select>
              </label>
            ))}
            {error && <ErrorBox error={error} />}
            <button
              className="primary"
              disabled={busy || !dirty}
              style={{ marginTop: 20 }}
              onClick={async () => {
                setBusy(true)
                setError('')
                try {
                  await put('/model-bindings', { bindings })
                  await binding.reload()
                  kh.notify('用途绑定已保存')
                } catch (e) {
                  setError(errorText(e))
                } finally {
                  setBusy(false)
                }
              }}
            >
              保存用途绑定
            </button>
          </div>
        </>
      )}
      {selected !== undefined && (
        <ModelForm
          config={selected}
          onClose={() => setSelected(undefined)}
          onDone={async () => {
            setSelected(undefined)
            await models.reload()
          }}
        />
      )}
    </section>
  )
}
function ModelForm({
  config,
  onClose,
  onDone,
}: {
  config: ModelConfig | null
  onClose: () => void
  onDone: () => Promise<void>
}) {
  const [draft, setDraft] = useState({
    name: config?.name || '',
    provider: config?.provider || 'openai-compatible',
    base_url: config?.base_url || '',
    model: config?.model || '',
    api_key: '',
    enabled: config?.enabled ?? true,
  })
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [tested, setTested] = useState<{
    ok: boolean
    message: string
    tested_at: string
    duration_ms: number
    draft: boolean
  } | null>(null)
  const update = (field: string, value: string | boolean) => {
    setDraft({ ...draft, [field]: value })
    setDirty(true)
    setTested(null)
  }
  const payload = {
    ...draft,
    ...(!draft.api_key && config ? { api_key: undefined } : {}),
    ...(config ? { id: config.id, version: config.version } : {}),
  }
  useDirty(dirty)
  return (
    <Modal title={config ? '编辑模型配置' : '添加模型配置'} drawer dirty={dirty} onClose={onClose}>
      <form
        className="kh-form"
        onSubmit={async e => {
          e.preventDefault()
          setBusy('save')
          setError('')
          try {
            if (config) await patch(`/models/${config.id}`, payload)
            else await post('/models', payload)
            setDirty(false)
            await onDone()
          } catch (e) {
            setError(errorText(e))
          } finally {
            setBusy('')
          }
        }}
      >
        {[
          ['name', '配置名称'],
          ['base_url', 'API 地址'],
          ['model', '模型名称'],
        ].map(([field, label]) => (
          <label className="kh-field" key={field}>
            <span>{label}</span>
            <input
              required
              type={field === 'base_url' ? 'url' : 'text'}
              value={draft[field as 'name' | 'model' | 'base_url']}
              onChange={e => update(field, e.target.value)}
              placeholder={field === 'base_url' ? 'https://…/v1' : undefined}
            />
          </label>
        ))}
        <label className="kh-field">
          <span>协议</span>
          <select value={draft.provider} onChange={e => update('provider', e.target.value)}>
            <option value="openai-compatible">OpenAI 兼容</option>
            <option value="openai">OpenAI</option>
            <option value="deepseek">DeepSeek</option>
          </select>
        </label>
        <label className="kh-field">
          <span>API Key {config?.key_configured ? '（已配置）' : ''}</span>
          <input
            type="password"
            autoComplete="new-password"
            required={!config?.key_configured}
            value={draft.api_key}
            onChange={e => update('api_key', e.target.value)}
            placeholder={config?.key_configured ? '留空保留现有密钥' : '输入 API Key'}
          />
          <small>新密钥仅在当前表单内保留，不写入浏览器存储。</small>
        </label>
        <label className="kh-check">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={e => update('enabled', e.target.checked)}
          />
          启用此配置
        </label>
        {config && <small>当前版本 {config.version}。停用已绑定配置前需先解除用途绑定。</small>}
        {tested && (
          <div role="status" className={tested.ok ? 'kh-evidence' : 'kh-error'}>
            <ShieldCheck size={18} />
            {tested.message} · {tested.duration_ms} ms
            <br />
            <small>
              {date(tested.tested_at)} · {tested.draft ? '草稿测试，尚未保存' : '当前配置测试'}
            </small>
          </div>
        )}
        {error && <ErrorBox error={error} />}
        <div className="kh-form-actions">
          <button
            type="button"
            disabled={!!busy || !draft.base_url || !draft.model}
            onClick={async () => {
              setBusy('test')
              setError('')
              try {
                setTested(await post('/models/test', payload))
              } catch (e) {
                setError(errorText(e))
              } finally {
                setBusy('')
              }
            }}
          >
            {busy === 'test' ? '测试中…' : '测试连接'}
          </button>
          <button className="primary" disabled={!!busy}>
            {busy === 'save' ? '保存中…' : '保存配置'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
