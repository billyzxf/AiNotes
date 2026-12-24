import { useEffect, useMemo, useRef, useState } from 'react'
import { DocIcon, SearchIcon } from './Icons.jsx'

function fuzzyScore(text, query) {
  if (!query) return 1
  const t = text.toLowerCase()
  const q = query.toLowerCase()
  let score = 0
  let ti = 0
  let streak = 0
  for (let qi = 0; qi < q.length; qi++) {
    const idx = t.indexOf(q[qi], ti)
    if (idx === -1) return 0
    streak = idx === ti ? streak + 1 : 1
    score += 10 + streak * 4 - Math.min(idx - ti, 6)
    ti = idx + 1
  }
  if (t.includes(q)) score += 80
  return score
}

export default function QuickOpen({ files, onPick, onClose }) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const listRef = useRef(null)

  const results = useMemo(() => {
    const scored = files
      .map((file) => ({ file, score: fuzzyScore(`${file.rel}`, query) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
    return scored.slice(0, 60).map((item) => item.file)
  }, [files, query])

  useEffect(() => setActive(0), [query])

  useEffect(() => {
    const el = listRef.current?.querySelector('.modal-item.is-selected')
    el?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(i + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (results[active]) onPick(results[active])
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
            placeholder="快速打开文件…"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
        </div>
        <div className="modal-list" ref={listRef}>
          {results.length ? (
            results.map((file, index) => (
              <div
                key={file.path}
                className={`modal-item${index === active ? ' is-selected' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => onPick(file)}
              >
                <DocIcon />
                <span>{file.name}</span>
                <span className="rel">{file.rel}</span>
              </div>
            ))
          ) : (
            <div className="modal-empty">没有匹配的文件</div>
          )}
        </div>
        <div className="modal-foot">
          <span>↑↓ 选择</span>
          <span>↵ 打开</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    </div>
  )
}
