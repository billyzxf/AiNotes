import { useEffect, useRef, useState } from 'react'
import { ChevronIcon, FileIcon, FolderIcon } from './Icons.jsx'

const SEP = /[\\/]/

function ancestorsOf(filePath) {
  const parts = filePath.split(SEP)
  const out = []
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join(filePath.includes('\\') ? '\\' : '/'))
  return out
}

function RenameInput({ defaultValue, isNew, onCommit, onCancel }) {
  const ref = useRef(null)
  const done = useRef(false)

  useEffect(() => {
    const input = ref.current
    if (!input) return
    input.focus()
    const dot = defaultValue.lastIndexOf('.')
    input.setSelectionRange(0, dot > 0 ? dot : defaultValue.length)
  }, [defaultValue])

  const commit = () => {
    if (done.current) return
    done.current = true
    const value = (ref.current?.value || '').trim()
    if (!value) onCancel()
    else onCommit(value)
  }

  return (
    <input
      ref={ref}
      className="tree-input"
      defaultValue={isNew ? '未命名.md' : defaultValue}
      onClick={(e) => e.stopPropagation()}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') {
          done.current = true
          onCancel()
        }
      }}
    />
  )
}

export default function FileTree({ nodes, activePath, onOpen, onMenu, renamePath, renameIsNew, onRename, onCancelRename }) {
  /* 默认全部折叠（不自动展开一级目录）；只有当前打开文件所在的目录会自动展开以便定位 */
  const [expanded, setExpanded] = useState(() => new Set())

  useEffect(() => {
    if (!activePath) return
    const wanted = ancestorsOf(activePath)
    setExpanded((prev) => {
      let changed = false
      const next = new Set(prev)
      for (const dir of wanted) {
        if (!next.has(dir)) {
          next.add(dir)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [activePath])

  const toggle = (path) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const renderRow = (node, level) => {
    const isDir = node.type === 'dir'
    const isPdf = !isDir && /\.pdf$/i.test(node.name)
    const isOpen = expanded.has(node.path)
    const isActive = node.path === activePath
    const renaming = renamePath === node.path

    return (
      <div key={node.path}>
        <div
          className={`tree-row${isActive ? ' is-active' : ''}`}
          style={{ paddingLeft: 6 + level * 13 }}
          title={node.name}
          onClick={() => (isDir ? toggle(node.path) : onOpen(node.path))}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onMenu(node, e)
          }}
        >
          <span className={`tree-caret${isDir && isOpen ? ' open' : ''}`}>
            {isDir ? <ChevronIcon /> : null}
          </span>
          <span className="tree-icon">{isDir ? <FolderIcon open={isOpen} /> : <FileIcon />}</span>
          {renaming ? (
            <RenameInput
              defaultValue={node.name}
              isNew={!!renameIsNew}
              onCommit={(value) => onRename(node, value)}
              onCancel={onCancelRename}
            />
          ) : (
            <span className={`tree-label${isPdf ? ' is-pdf' : ''}`}>
              {node.name}
              {isPdf ? <span className="tree-ext">PDF</span> : null}
            </span>
          )}
        </div>
        {isDir && isOpen && (node.children || []).map((child) => renderRow(child, level + 1))}
      </div>
    )
  }

  if (!nodes.length) {
    return (
      <div className="tree-empty">
        笔记库还是空的
        <br />
        点上方「新建」开始写第一条
      </div>
    )
  }

  return <>{nodes.map((node) => renderRow(node, 0))}</>
}
