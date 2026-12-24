import { useMemo, useRef, useState } from 'react'
import { FileIcon, GlobeIcon, SearchIcon } from './Icons.jsx'
import { displayUrl } from '../ai/web.js'

/* 左侧「会话历史」面板：按更新时间倒序列出所有 AI 会话（Agent / PDF 共用）。
   点击某条会话会打开它对应的文件并继续对话；悬停可重命名 / 删除。 */

function baseName(p) {
  return (p || '').split(/[\\/]/).pop() || p
}

function startOfDay(ts) {
  const d = new Date(ts || 0)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function dayDiff(ts) {
  return Math.round((startOfDay(Date.now()) - startOfDay(ts)) / 86400000)
}

function groupLabel(ts) {
  const diff = dayDiff(ts)
  if (diff <= 0) return '今天'
  if (diff === 1) return '昨天'
  if (diff < 7) return '近 7 天'
  if (diff < 30) return '近 30 天'
  return '更早'
}

function formatTime(ts) {
  const d = new Date(ts || 0)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const diff = dayDiff(ts)
  if (diff <= 0) return hm
  if (diff === 1) return `昨天 ${hm}`
  if (d.getFullYear() === new Date().getFullYear()) return `${d.getMonth() + 1}/${d.getDate()} ${hm}`
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

const PencilIcon = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
    <path d="M10.9 2.6 13.4 5.1 5.6 12.9l-3.2.7.7-3.2 7.8-7.8Z" strokeLinejoin="round" />
  </svg>
)

const TrashIcon = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
    <path d="M2.8 4.4h10.4M6.2 4.4V2.9h3.6v1.5M4.2 4.4l.6 8.7h6.4l.6-8.7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export default function SessionHistory({
  sessions,
  activeId,
  workspaceRoot,
  onOpen,
  onRename,
  onDelete,
}) {
  const [query, setQuery] = useState('')
  const [renamingId, setRenamingId] = useState(null)
  const [renameDraft, setRenameDraft] = useState('')
  const cancelRenameRef = useRef(false)

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = (sessions || [])
      .filter((item) => Array.isArray(item.messages) && item.messages.length)
      .filter((item) => {
        if (!q) return true
        const hay = `${item.title || ''} ${item.relPath || ''} ${item.url || ''} ${item.pageTitle || ''} ${baseName(item.filePath)} ${baseName(item.workspaceRoot)}`.toLowerCase()
        return hay.includes(q)
      })
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    const out = []
    for (const item of list) {
      const label = groupLabel(item.updatedAt)
      const last = out[out.length - 1]
      if (last && last.label === label) last.items.push(item)
      else out.push({ label, items: [item] })
    }
    return out
  }, [sessions, query])

  const startRename = (session) => {
    cancelRenameRef.current = false
    setRenamingId(session.id)
    setRenameDraft(session.title || '')
  }

  const commitRename = (session) => {
    if (cancelRenameRef.current) {
      cancelRenameRef.current = false
      return
    }
    const next = renameDraft.trim()
    if (next && next !== session.title) onRename?.(session.id, next)
    setRenamingId(null)
    setRenameDraft('')
  }

  const askDelete = (session) => {
    if (window.confirm(`删除会话「${session.title || (session.kind === 'web' ? displayUrl(session.url || session.filePath) : baseName(session.filePath))}」？此操作不可恢复。`)) {
      onDelete?.(session.id)
    }
  }

  const rootNorm = String(workspaceRoot || '').toLowerCase()

  return (
    <div className="session-panel">
      <div className="session-panel-head">
        <div className="session-search">
          <SearchIcon size={13} />
          <input
            value={query}
            placeholder="搜索会话标题或文件…"
            onChange={(event) => setQuery(event.target.value)}
            aria-label="搜索会话"
          />
          {query ? (
            <button className="session-search-clear" title="清空搜索" onClick={() => setQuery('')}>
              ×
            </button>
          ) : null}
        </div>
      </div>
      <div className="session-scroll">
        {groups.length ? (
          groups.map((group) => (
            <div key={group.label} className="session-group">
              <div className="session-group-label">{group.label}</div>
              {group.items.map((session) => {
                const active = session.id === activeId
                const otherLib =
                  session.workspaceRoot && String(session.workspaceRoot).toLowerCase() !== rootNorm
                return (
                  <div
                    key={session.id}
                    className={`session-item${active ? ' is-active' : ''}`}
                    role="button"
                    tabIndex={0}
                    title={`${session.kind === 'web' ? session.url || session.filePath : session.relPath || session.filePath}\n${session.kind === 'web' ? '点击打开网页并继续这个会话' : '点击打开文件并继续这个会话'}`}
                    onClick={() => {
                      if (renamingId !== session.id) onOpen?.(session)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && renamingId !== session.id) onOpen?.(session)
                    }}
                  >
                    <div className="session-item-top">
                      {renamingId === session.id ? (
                        <input
                          className="session-rename"
                          value={renameDraft}
                          autoFocus
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) => setRenameDraft(event.target.value)}
                          onBlur={() => commitRename(session)}
                          onKeyDown={(event) => {
                            event.stopPropagation()
                            if (event.key === 'Enter') {
                              event.currentTarget.blur()
                            } else if (event.key === 'Escape') {
                              cancelRenameRef.current = true
                              event.currentTarget.blur()
                            }
                          }}
                        />
                      ) : (
                        <>
                          <span className="session-item-title">{session.title || (session.kind === 'web' ? displayUrl(session.url || session.filePath) : baseName(session.filePath))}</span>
                          <span className="session-item-time">{formatTime(session.updatedAt)}</span>
                        </>
                      )}
                    </div>
                    <div className="session-item-meta">
                      {session.kind === 'web' ? <GlobeIcon size={12} /> : <FileIcon />}
                      <span className="session-item-file">
                        {session.kind === 'web' ? displayUrl(session.url || session.filePath) : baseName(session.filePath)}
                      </span>
                      {session.kind === 'pdf' ? <span className="session-item-kind">PDF</span> : null}
                      {session.kind === 'web' ? <span className="session-item-kind">网页</span> : null}
                      {otherLib ? (
                        <span className="session-item-lib" title={session.workspaceRoot}>
                          {baseName(session.workspaceRoot)}
                        </span>
                      ) : null}
                    </div>
                    <div className="session-item-actions">
                      <button
                        className="session-act"
                        title="重命名会话"
                        onClick={(event) => {
                          event.stopPropagation()
                          startRename(session)
                        }}
                      >
                        <PencilIcon />
                      </button>
                      <button
                        className="session-act danger"
                        title="删除会话"
                        onClick={(event) => {
                          event.stopPropagation()
                          askDelete(session)
                        }}
                      >
                        <TrashIcon />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          ))
        ) : (
          <div className="session-empty">
            {query.trim()
              ? '没有匹配的会话。'
              : '还没有会话历史。\n在右侧 AI 面板里提问后，会话会自动保存在这里。'}
          </div>
        )}
      </div>
    </div>
  )
}
