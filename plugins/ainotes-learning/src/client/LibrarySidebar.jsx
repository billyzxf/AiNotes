import React, { useEffect, useMemo, useState } from 'react'
import { useWorkspaceStore } from './store.js'
import {
  BookMarkIcon, ChevronLeftIcon, EditIcon, FolderIcon, GlobeIcon, NoteIcon, PdfIcon, PlusIcon,
  RefreshIcon, SearchIcon, TrashIcon,
} from './icons.jsx'

const EXPANDED_PREFIX = 'ainotes-learning:tree:'

function baseName(value) {
  const clean = String(value || '').replace(/[\\/]+$/, '')
  const index = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
  return index >= 0 ? clean.slice(index + 1) : clean
}

function parentOf(relative) {
  const index = String(relative || '').lastIndexOf('/')
  return index >= 0 ? relative.slice(0, index) : ''
}

function buildTree(files, dirs) {
  const nodes = new Map()
  const root = { type: 'folder', path: '', name: '', children: [] }
  nodes.set('', root)
  const ensureDir = (relative) => {
    if (!relative) return root
    if (nodes.has(relative)) return nodes.get(relative)
    const parts = relative.split('/')
    const name = parts.pop()
    const parent = ensureDir(parts.join('/'))
    const node = { type: 'folder', path: relative, name, children: [] }
    nodes.set(relative, node)
    parent.children.push(node)
    return node
  }
  for (const dir of dirs || []) ensureDir(dir)
  for (const file of files || []) {
    const parent = ensureDir(file.dir || '')
    parent.children.push({ type: 'file', path: file.path, name: file.name, title: file.title, file })
  }
  const sort = node => {
    node.children.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-Hans-CN')
    })
    for (const child of node.children) if (child.type === 'folder') sort(child)
  }
  sort(root)
  return root
}

function loadExpanded(vault) {
  try {
    const raw = localStorage.getItem(`${EXPANDED_PREFIX}${vault}`)
    const parsed = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(parsed) ? parsed.filter(value => typeof value === 'string') : [])
  } catch { return new Set() }
}

function SidebarDialog({ dialog, onClose, store }) {
  const [value, setValue] = useState(dialog.initial || '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isDelete = dialog.type === 'delete'
  const title = dialog.type === 'note' ? '新建 Markdown 笔记'
    : dialog.type === 'folder' ? '新建文件夹'
      : dialog.type === 'rename' ? '重命名'
        : dialog.type === 'web' ? '读取网页文章'
          : '移到笔记库回收站'

  async function submit(event) {
    event?.preventDefault?.()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (dialog.type === 'note') await store.createNoteAt(value.trim())
      else if (dialog.type === 'folder') await store.createFolderAt(value.trim())
      else if (dialog.type === 'rename') await store.renamePathAt(dialog.target, value.trim())
      else if (dialog.type === 'web') await store.fetchWebAndOpen(value.trim())
      else if (dialog.type === 'delete') await store.deletePathAt(dialog.target)
      onClose()
    } catch (err) {
      setError(err?.message || String(err))
      setBusy(false)
    }
  }

  return React.createElement('div', {
    className: 'al-sidebar-dialog-backdrop',
    onMouseDown: event => { if (event.target === event.currentTarget && !busy) onClose() },
  },
    React.createElement('form', { className: 'al-sidebar-dialog', onSubmit: submit },
      React.createElement('div', { className: 'al-sidebar-dialog-title' }, title),
      isDelete
        ? React.createElement('div', { className: 'al-sidebar-dialog-copy' },
            `将「${dialog.target}」移到笔记库的回收站（.ainotes/learning/trash）？\n这不会永久删除文件，但会从当前文件树和搜索中消失。`)
        : React.createElement('input', {
            autoFocus: true, value, disabled: busy, 'aria-label': title,
            placeholder: dialog.type === 'folder' ? '例如：读书笔记'
              : dialog.type === 'web' ? 'https://example.com/article'
                : '例如：读书笔记/新笔记.md',
            onChange: event => setValue(event.target.value),
          }),
      error && React.createElement('div', { className: 'al-inline-error', role: 'alert' }, error),
      React.createElement('div', { className: 'al-form-actions' },
        React.createElement('button', { type: 'button', className: 'al-btn al-btn-small', disabled: busy, onClick: onClose }, '取消'),
        React.createElement('button', {
          type: 'submit', className: `al-btn al-btn-small ${isDelete ? 'al-btn-danger' : 'al-btn-primary'}`, disabled: busy,
        }, busy ? '处理中…' : isDelete ? '移到回收站' : '确定'),
      ),
    ),
  )
}

function TreeRow({ node, depth, expanded, toggle, openFile, store, openDialog, activePath }) {
  if (node.type === 'file') {
    const Icon = node.file.kind === 'pdf' ? PdfIcon : NoteIcon
    const active = activePath === node.path
    return React.createElement('div', {
      className: `al-tree-file-row${active ? ' is-active' : ''}`,
      style: { paddingLeft: `${8 + depth * 14}px` },
      role: 'treeitem', 'aria-selected': active, title: node.path,
    },
      React.createElement('button', {
        type: 'button', className: 'al-tree-file-main', onClick: () => openFile(node.file),
      },
        React.createElement(Icon, { size: 14 }),
        React.createElement('span', { className: 'al-tree-file-name' }, node.name),
      ),
      React.createElement('div', { className: 'al-tree-row-actions' },
        React.createElement('button', {
          type: 'button', title: '重命名', 'aria-label': `重命名 ${node.name}`,
          onClick: event => { event.stopPropagation(); openDialog({ type: 'rename', target: node.path, initial: node.path }) },
        }, React.createElement(EditIcon, { size: 12 })),
        React.createElement('button', {
          type: 'button', title: '移到回收站', 'aria-label': `删除 ${node.name}`,
          onClick: event => { event.stopPropagation(); openDialog({ type: 'delete', target: node.path }) },
        }, React.createElement(TrashIcon, { size: 12 })),
      ),
    )
  }

  const open = expanded.has(node.path)
  return React.createElement(React.Fragment, null,
    React.createElement('div', {
      className: 'al-tree-folder-row', style: { paddingLeft: `${4 + depth * 14}px` }, role: 'treeitem',
      'aria-expanded': open,
    },
      React.createElement('button', {
        type: 'button', className: 'al-tree-folder-main', onClick: () => toggle(node.path),
      },
        React.createElement('span', { className: `al-tree-chevron${open ? ' is-open' : ''}` }, React.createElement(ChevronLeftIcon, { size: 12 })),
        React.createElement(FolderIcon, { size: 14 }),
        React.createElement('span', { className: 'al-tree-folder-name' }, node.name),
      ),
      React.createElement('div', { className: 'al-tree-row-actions' },
        React.createElement('button', {
          type: 'button', title: '在此新建笔记', 'aria-label': `在 ${node.path} 新建笔记`,
          onClick: event => {
            event.stopPropagation()
            openDialog({ type: 'note', parent: node.path, initial: `${node.path}/新笔记.md` })
          },
        }, React.createElement(PlusIcon, { size: 12 })),
        React.createElement('button', {
          type: 'button', title: '重命名文件夹', 'aria-label': `重命名 ${node.path}`,
          onClick: event => { event.stopPropagation(); openDialog({ type: 'rename', target: node.path, initial: node.path }) },
        }, React.createElement(EditIcon, { size: 12 })),
        React.createElement('button', {
          type: 'button', title: '移到回收站', 'aria-label': `删除 ${node.path}`,
          onClick: event => { event.stopPropagation(); openDialog({ type: 'delete', target: node.path }) },
        }, React.createElement(TrashIcon, { size: 12 })),
      ),
    ),
    open && React.createElement('div', { role: 'group' },
      node.children.map(child => React.createElement(TreeRow, {
        key: `${child.type}:${child.path}`, node: child, depth: depth + 1, expanded, toggle,
        openFile, store, openDialog, activePath,
      })),
    ),
  )
}

export function LibrarySidebar({ store, wide, expandSidebar }) {
  const state = useWorkspaceStore(store)
  const [expanded, setExpanded] = useState(() => loadExpanded(state.vault))
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState(null)
  const data = state.data
  const tree = useMemo(() => buildTree(data?.files || [], data?.dirs || []), [data])

  useEffect(() => {
    setExpanded(loadExpanded(state.vault))
    setQuery('')
  }, [state.vault])

  useEffect(() => {
    if (!state.active?.path) return
    const parts = state.active.path.split('/')
    parts.pop()
    if (!parts.length) return
    setExpanded(previous => {
      const next = new Set(previous)
      let prefix = ''
      let changed = false
      for (const part of parts) {
        prefix = prefix ? `${prefix}/${part}` : part
        if (!next.has(prefix)) { next.add(prefix); changed = true }
      }
      return changed ? next : previous
    })
  }, [state.active?.path])

  useEffect(() => {
    try { localStorage.setItem(`${EXPANDED_PREFIX}${state.vault}`, JSON.stringify([...expanded])) } catch {}
  }, [expanded, state.vault])

  function toggle(path) {
    setExpanded(previous => {
      const next = new Set(previous)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  function openDialog(next) { setDialog(next) }

  if (!wide) {
    return React.createElement('div', { className: 'al-tree-root al-tree-rail' },
      React.createElement('button', {
        type: 'button', className: 'al-tree-rail-btn', title: '展开笔记库文件树', 'aria-label': '展开笔记库文件树',
        onClick: () => expandSidebar?.(),
      }, React.createElement(BookMarkIcon, { size: 18 })),
    )
  }

  const normalizedQuery = query.trim().toLowerCase()
  const searchFiles = normalizedQuery
    ? (data?.files || []).filter(file =>
        file.path.toLowerCase().includes(normalizedQuery) || file.title.toLowerCase().includes(normalizedQuery))
    : []

  return React.createElement('div', { className: 'al-tree-root' },
    React.createElement('div', { className: 'al-tree-head' },
      React.createElement('div', { className: 'al-tree-head-row' },
        React.createElement('button', {
          type: 'button', className: 'al-tree-vault', title: state.vault ? `当前笔记库：${state.vault}\n点击切换目录` : '选择笔记库',
          onClick: () => store.switchVault(),
        },
          React.createElement(FolderIcon, { size: 15 }),
          React.createElement('span', { className: 'al-tree-vault-name' }, baseName(state.vault) || '选择笔记库'),
          React.createElement('span', { className: 'al-tree-vault-hint' }, '切换'),
        ),
        React.createElement('button', {
          type: 'button', className: 'al-iconbtn', title: '刷新笔记库', 'aria-label': '刷新笔记库',
          onClick: () => store.refresh(),
        }, React.createElement(RefreshIcon, { size: 14 })),
      ),
      React.createElement('div', { className: 'al-tree-tools' },
        React.createElement('button', {
          type: 'button', className: 'al-tree-tool',
          onClick: () => openDialog({ type: 'note', initial: '新笔记.md' }),
        }, React.createElement(PlusIcon, { size: 13 }), '新笔记'),
        React.createElement('button', {
          type: 'button', className: 'al-tree-tool',
          onClick: () => openDialog({ type: 'folder', initial: '新文件夹' }),
        }, React.createElement(FolderIcon, { size: 13 }), '新文件夹'),
        React.createElement('button', {
          type: 'button', className: 'al-tree-tool',
          title: '读取一个公开网页的正文',
          onClick: () => openDialog({ type: 'web', initial: '' }),
        }, React.createElement(GlobeIcon, { size: 13 }), '网页'),
      ),
      React.createElement('label', { className: 'al-tree-search' },
        React.createElement(SearchIcon, { size: 13 }),
        React.createElement('input', {
          value: query, type: 'search', placeholder: '搜索文件名…', 'aria-label': '搜索笔记库文件名',
          onChange: event => setQuery(event.target.value),
        }),
      ),
    ),

    state.loadError && React.createElement('div', { className: 'al-tree-message al-tree-error', role: 'alert' }, state.loadError),
    state.loading && !data
      ? React.createElement('div', { className: 'al-tree-message' }, '正在打开笔记库…')
      : !data
        ? React.createElement('div', { className: 'al-tree-message' },
            React.createElement('button', { type: 'button', className: 'al-btn al-btn-small', onClick: () => store.switchVault() }, '选择笔记库目录'),
          )
        : normalizedQuery
          ? React.createElement('div', { className: 'al-tree-list', role: 'tree', 'aria-label': '搜索结果' },
              searchFiles.length === 0
                ? React.createElement('div', { className: 'al-tree-message' }, `没有找到包含「${query}」的文件。`)
                : searchFiles.map(file => React.createElement(TreeRow, {
                    key: file.path,
                    node: { type: 'file', path: file.path, name: file.path, title: file.title, file },
                    depth: 0, expanded, toggle, openFile: store.openFile, store, openDialog,
                    activePath: state.active?.path || '',
                  })),
            )
          : React.createElement('div', { className: 'al-tree-list', role: 'tree', 'aria-label': '笔记库文件树' },
              tree.children.length === 0
                ? React.createElement('div', { className: 'al-tree-message' }, '笔记库里还没有 Markdown 或 PDF。用上面的按钮新建一个。')
                : tree.children.map(node => React.createElement(TreeRow, {
                    key: `${node.type}:${node.path}`, node, depth: 0, expanded, toggle,
                    openFile: store.openFile, store, openDialog, activePath: state.active?.path || '',
                  })),
            ),

    dialog && React.createElement(SidebarDialog, { dialog, store, onClose: () => setDialog(null) }),
  )
}
