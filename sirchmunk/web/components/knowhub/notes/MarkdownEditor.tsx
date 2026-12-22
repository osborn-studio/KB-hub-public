'use client'
import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import { notesApi } from '@/lib/notes'
import '@milkdown/crepe/theme/common/style.css'
import '@milkdown/crepe/theme/frame.css'
export default function MarkdownEditor({
  noteId,
  value,
  onChange,
  readOnly = false,
  initialSource = false,
  sourceMode,
  showFormatting = true,
  onImagePasting,
}: {
  noteId: string
  value: string
  onChange: (value: string) => void
  readOnly?: boolean
  initialSource?: boolean
  sourceMode?: boolean
  showFormatting?: boolean
  onImagePasting?: (pasting: boolean) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const latest = useRef(value)
  latest.current = value
  const callback = useRef(onChange)
  callback.current = onChange
  const [localSource, setSource] = useState(initialSource)
  const [loadFailed, setLoadFailed] = useState(false)
  const source = loadFailed || (sourceMode ?? localSource)
  const instanceRef = useRef<import('@milkdown/crepe').Crepe | null>(null)
  const syncedValue = useRef(value)
  const commands = useRef<Record<string, () => void>>({})
  const prepareRichPaste = useRef<(() => (images: string) => void) | null>(null)
  const pendingPaste = useRef<AbortController | null>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [pasting, setPasting] = useState(false)
  useEffect(() => {
    setPasting(false)
    return () => {
      pendingPaste.current?.abort()
      pendingPaste.current = null
    }
  }, [noteId, source])
  useEffect(() => {
    if (source || !root.current) return
    let disposed = false,
      initialized = false
    let previousMarkdown = ''
    let instance: import('@milkdown/crepe').Crepe | undefined
    setReady(false)
    void import('@milkdown/crepe')
      .then(async ({ Crepe }) => {
        if (disposed || !root.current) return
        instance = new Crepe({
          root: root.current,
          defaultValue: latest.current,
          featureConfigs: {
            [Crepe.Feature.ImageBlock]: {
              onUpload: async (file: File) => {
                try {
                  return (await notesApi.upload(noteId, file)).url
                } catch (e) {
                  setError(e instanceof Error ? e.message : '图片上传失败')
                  throw e
                }
              },
            },
          },
        })
        const publish = (markdown: string) => {
          if (!disposed && initialized && markdown !== previousMarkdown) {
            previousMarkdown = markdown
            syncedValue.current = markdown
            callback.current(markdown)
          }
        }
        instance.on(listener => listener.markdownUpdated((_ctx, markdown) => publish(markdown)))
        await instance.create()
        if (disposed) {
          await instance.destroy()
          return
        }
        instance.setReadonly(readOnly)
        previousMarkdown = instance.getMarkdown()
        syncedValue.current = latest.current
        initialized = true
        instanceRef.current = instance
        const [common, gfm, history, utils, { editorViewCtx }] = await Promise.all([
          import('@milkdown/kit/preset/commonmark'), import('@milkdown/kit/preset/gfm'),
          import('@milkdown/kit/plugin/history'), import('@milkdown/kit/utils'),
          import('@milkdown/kit/core'),
        ])
        if (disposed) return
        const editor = instance
        const view = editor.editor.action(ctx => ctx.get(editorViewCtx))
        prepareRichPaste.current = () => {
          const selection = view.state.selection.getBookmark()
          return images => {
            view.dispatch(view.state.tr.setSelection(selection.resolve(view.state.doc)))
            editor.editor.action(utils.insert(images))
            publish(editor.getMarkdown())
          }
        }
        const run = (fn: (ctx: import('@milkdown/kit/ctx').Ctx) => unknown) => () => {
          instance?.editor.action(fn)
          root.current?.querySelector<HTMLElement>('[contenteditable=true]')?.focus()
        }
        commands.current = {
          bold: run(utils.callCommand(common.toggleStrongCommand.key)),
          italic: run(utils.callCommand(common.toggleEmphasisCommand.key)),
          strike: run(utils.callCommand(gfm.toggleStrikethroughCommand.key)),
          paragraph: run(utils.callCommand(common.turnIntoTextCommand.key)),
          h1: run(utils.callCommand(common.wrapInHeadingCommand.key, 1)),
          h2: run(utils.callCommand(common.wrapInHeadingCommand.key, 2)),
          h3: run(utils.callCommand(common.wrapInHeadingCommand.key, 3)),
          bullet: run(utils.callCommand(common.wrapInBulletListCommand.key)),
          ordered: run(utils.callCommand(common.wrapInOrderedListCommand.key)),
          table: run(utils.callCommand(gfm.insertTableCommand.key, {row:3,col:3})),
          undo: run(utils.callCommand(history.undoCommand.key)),
          redo: run(utils.callCommand(history.redoCommand.key)),
        }
        setReady(true)
      })
      .catch(e => {
        if (!disposed) {
          setError(e instanceof Error ? e.message : '编辑器加载失败')
          setLoadFailed(true)
          setSource(true)
        }
      })
    return () => {
      disposed = true
      instanceRef.current = null
      prepareRichPaste.current = null
      commands.current = {}
      if (initialized) void instance?.destroy()
    }
  }, [noteId, source, readOnly])
  useEffect(() => {
    const instance = instanceRef.current
    if (!source && ready && instance && syncedValue.current !== value) {
      void import('@milkdown/kit/utils').then(({replaceAll}) => {
        if (instanceRef.current === instance && syncedValue.current !== latest.current) {
          syncedValue.current = latest.current
          instance.editor.action(replaceAll(latest.current))
        }
      })
    }
  }, [value, source, ready])

  async function pasteImages(event: ClipboardEvent<HTMLDivElement>) {
    const target = source ? textarea.current : root.current
    if (readOnly || !target?.contains(event.target as Node)) return
    const { files, items } = event.clipboardData
    const images = Array.from(files).filter(file => file.type.startsWith('image/'))
    if (!images.length) {
      for (const item of Array.from(items)) {
        if (item.kind !== 'file' || !item.type.startsWith('image/')) continue
        const file = item.getAsFile()
        if (file) images.push(file)
      }
    }
    if (!images.length) return
    event.preventDefault()
    event.stopPropagation()
    if (pendingPaste.current) return

    const sourceInput = source ? textarea.current : null
    const instance = instanceRef.current
    const insertRich = source ? null : prepareRichPaste.current?.()
    if (!sourceInput && !insertRich) return
    const before = sourceInput?.value.slice(0, sourceInput.selectionStart) || ''
    const after = sourceInput?.value.slice(sourceInput.selectionEnd) || ''
    const controller = new AbortController()
    pendingPaste.current = controller
    setError('')
    setPasting(true)
    onImagePasting?.(true)
    instance?.setReadonly(true)
    try {
      const results = await Promise.allSettled(images.map(image => notesApi.upload(noteId, image, controller.signal)))
      if (controller.signal.aborted) return
      const links = results.flatMap(result =>
        result.status === 'fulfilled' ? [`![粘贴的图片](${result.value.url})`] : []
      ).join('\n\n')
      if (links && sourceInput) {
        const prefix = before ? before + '\n\n' + links : links
        callback.current(prefix + '\n\n' + after)
        requestAnimationFrame(() => {
          if (document.activeElement === sourceInput) sourceInput.setSelectionRange(prefix.length + 2, prefix.length + 2)
        })
      } else if (links) {
        insertRich?.(links)
      }
      const failed = results.find(result => result.status === 'rejected')
      if (failed) {
        const details = failed.reason instanceof Error ? failed.reason.message : '请重试'
        setError(links ? `部分图片上传失败：${details}` : `图片粘贴失败：${details}`)
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '图片粘贴失败')
    } finally {
      if (pendingPaste.current === controller) {
        pendingPaste.current = null
        instance?.setReadonly(readOnly)
        setPasting(false)
        onImagePasting?.(false)
      }
    }
  }

  return (
    <div className={`kn-editor ${source ? 'kn-markdown-mode' : 'kn-document-mode'}`} onPasteCapture={pasteImages}>
      {sourceMode === undefined && <div className="kn-toolbar">
        <span>Markdown 图文笔记</span>
        <button type="button" disabled={pasting} onClick={() => setSource(v => !v)}>
          {source ? '图文编辑' : 'Markdown 源码'}
        </button>
      </div>}
      {!source && showFormatting && <div className="kn-word-toolbar" role="toolbar" aria-label="文档格式工具栏">
        {([['undo','撤销'],['redo','重做'],['paragraph','正文'],['h1','标题 1'],['h2','标题 2'],['h3','标题 3'],['bold','加粗'],['italic','斜体'],['strike','删除线'],['bullet','项目符号'],['ordered','编号'],['table','插入表格']] as const).map(([command,label]) =>
          <button type="button" key={command} disabled={!ready||readOnly||pasting} aria-label={label} onMouseDown={e=>e.preventDefault()} onClick={()=>commands.current[command]?.()}>{label}</button>
        )}
      </div>}
      {error && (
        <p role="alert" className="kn-error">
          {error}
        </p>
      )}
      {pasting && <p role="status">正在上传图片…</p>}
      {source ? (
        <textarea
          ref={textarea}
          aria-label="Markdown 正文"
          className="kn-source"
          value={value}
          readOnly={readOnly||pasting}
          onChange={e => onChange(e.target.value)}
        />
      ) : (
        <>
          <div ref={root} className="kn-document-scroll" />
          {!ready && <p role="status">正在加载编辑器…</p>}
        </>
      )}
    </div>
  )
}
