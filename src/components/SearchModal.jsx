import { useEffect, useMemo, useRef, useState } from 'react'
import { SearchIcon } from './Icons.jsx'

function Highlight({ text, index, length }) {
  if (index < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + length)}</mark>
      {text.slice(index + length)}
    </>
  )
}

export default function SearchModal({ onPick, onClose }) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState([])
  const [active, setActive] = useState(0)
  const [busy, setBusy] = useState(false)
  const listRef = useRef(null)

  useEffect(() => {
    if (!query.trim()) {
      setHits([])
      return
    }
    setBusy(true)
    const timer = setTimeout(async () => {
      try {
        const res = await window.native?.searchWorkspace(query.trim())
        setHits(res || [])
        setActive(0)
      } finally {
        setBusy(false)
      }
    }, 240)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    const el = listRef.current?.querySelector('.search-hit.is-selected')
    el?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const rows = useMemo(() => {
    const out = []
    let lastPath = null
    hits.forEach((hit, index) => {
      if (hit.path !== lastPath) {
        out.push({ type: 'group', key: `g-${hit.path}`, name: hit.name, rel: hit.rel })
        lastPath = hit.path
      }
      out.push({ type: 'hit', key: `h-${hit.path}-${hit.line}`, hit, index })
    })
    return out
  }, [hits])

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(i + 1, hits.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (hits[active]) onPick(hits[active])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-input-row">
          <SearchIcon size={15} />
          <input
            autoFocus
            value={query}
            placeholder="在整个笔记库中搜索…"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {busy ? <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>搜索中…</span> : null}
        </div>
        <div className="modal-list" ref={listRef}>
          {!query.trim() ? (
            <div className="modal-empty">输入关键词，搜索笔记库中所有 Markdown 文件</div>
          ) : rows.length ? (
            rows.map((row) =>
              row.type === 'group' ? (
                <div className="search-group-title" key={row.key}>
                  <span>{row.name.replace(/\.(md|markdown|mdx|txt)$/i, '')}</span>
                  <span style={{ fontWeight: 400, opacity: 0.7 }}>{row.rel}</span>
                </div>
              ) : (
                <div
                  key={row.key}
                  className={`search-hit${row.index === active ? ' is-selected' : ''}`}
                  onMouseEnter={() => setActive(row.index)}
                  onClick={() => onPick(row.hit)}
                >
                  <span className="ln">{row.hit.line}</span>
                  <span className="txt">
                    <Highlight text={row.hit.text} index={row.hit.index} length={query.trim().length} />
                  </span>
                </div>
              ),
            )
          ) : (
            <div className="modal-empty">{busy ? '搜索中…' : '没有找到匹配内容'}</div>
          )}
        </div>
        <div className="modal-foot">
          <span>共 {hits.length} 处结果</span>
          <span>↑↓ 选择</span>
          <span>↵ 跳转</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    </div>
  )
}
