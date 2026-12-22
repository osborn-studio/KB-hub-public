// DSH 0.2.1-rc.2 has no project-row activation slot. Keep this small DOM
// compatibility adapter isolated: resolve a real workspace by configured path,
// require its stable data-row-key and the exact project-row shape, and leave the
// folder toggle, menu, new-session button and every other workspace alone.
const rowSelector = '[role="treeitem"][aria-expanded][draggable="true"]'

function canonicalPath(value) {
  const path = value.replaceAll('\\', '/').replace(/\/+$/, '')
  return /^[A-Za-z]:\//.test(path) ? path.toLowerCase() : path
}

export function bindProjectEntry({ root, workspaces, workspacePath, open }) {
  let labels = new Map()
  function clear() {
    for (const [label, original] of labels) {
      for (const [name, value] of Object.entries(original)) {
        if (value === null) label.removeAttribute(name)
        else label.setAttribute(name, value)
      }
    }
    labels = new Map()
  }
  function refresh() {
    clear()
    const items = workspaces.getSnapshot().items
    const projects = items.filter(item => canonicalPath(item.path) === canonicalPath(workspacePath))
    if (projects.length !== 1) return
    const project = projects[0]
    const candidates = [...root.querySelectorAll(rowSelector)].flatMap(row => {
      if (row.getAttribute('data-row-key') !== `workspace:${project.workspaceId}`) return []
      const spans = [...row.children]
      if (spans.length !== 4 || spans.some(child => child.tagName !== 'SPAN')) return []
      const label = spans[2]
      if (label.children.length !== 1 || label.firstElementChild.tagName !== 'SPAN') return []
      return [label]
    })
    if (candidates.length !== 1) return
    const label = candidates[0]
    labels.set(label, Object.fromEntries(['role', 'tabindex', 'title', 'data-knowhub-project'].map(name => [name, label.getAttribute(name)])))
    label.setAttribute('role', 'button')
    label.setAttribute('tabindex', '0')
    label.setAttribute('title', '打开 KnowHub 项目；左侧箭头展开或收起会话')
    label.setAttribute('data-knowhub-project', project.workspaceId)
  }
  function activate(event) {
    if (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) return
    if (event.type === 'click' && (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return
    const label = [...labels.keys()].find(item => item.contains(event.target))
    if (!label) return
    event.preventDefault()
    event.stopPropagation()
    open(label)
  }
  const observer = new MutationObserver(refresh)
  observer.observe(root, { subtree: true, childList: true, characterData: true })
  const unsubscribe = workspaces.subscribe(refresh)
  root.addEventListener('click', activate, true)
  root.addEventListener('keydown', activate, true)
  refresh()
  return () => {
    observer.disconnect(); unsubscribe(); clear()
    root.removeEventListener('click', activate, true)
    root.removeEventListener('keydown', activate, true)
  }
}
