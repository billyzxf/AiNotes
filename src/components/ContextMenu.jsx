import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronRightIcon } from './MenuIcons.jsx'

/* 通用右键菜单：
   items 支持几种写法（老调用方只用 label / danger / divider / onClick）：
   - { label, shortcut, icon, danger, disabled, onClick }
   - { label, children: [...] }                → 悬停/点击展开子菜单
   - { type: 'row', items: [{ title, icon, onClick, disabled }] } → 一排图标按钮
   - { divider: true }
   所有面板都用 position: fixed 挂在视口上，自动避开右/下边缘；子菜单放不下时翻到左侧。 */

const SUB_CLOSE_DELAY = 160

function MenuPanel({ items, x, y, anchor, onClose, level = 0 }) {
  const ref = useRef(null)
  const [pos, setPos] = useState({ x, y })
  const [sub, setSub] = useState(null)
  const timer = useRef(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    let nx = x
    if (anchor && x + rect.width > window.innerWidth - 8) {
      nx = anchor.left - rect.width - 2
    }
    nx = Math.min(nx, window.innerWidth - rect.width - 8)
    nx = Math.max(8, nx)
    let ny = y
    if (ny + rect.height > window.innerHeight - 8) {
      ny = window.innerHeight - rect.height - 8
    }
    ny = Math.max(8, ny)
    setPos((prev) => (prev.x === nx && prev.y === ny ? prev : { x: nx, y: ny }))
  }, [x, y, anchor, items])

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  const clearSubTimer = () => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }

  const openSub = (key, children, button) => {
    clearSubTimer()
    const rect = button.getBoundingClientRect()
    setSub((prev) =>
      prev && prev.key === key ? prev : { key, items: children, x: rect.right + 2, y: rect.top - 5, anchor: rect },
    )
  }

  const scheduleSubClose = () => {
    clearSubTimer()
    timer.current = setTimeout(() => setSub(null), SUB_CLOSE_DELAY)
  }

  const runItem = (item) => {
    if (!item || item.disabled) return
    onClose()
    try {
      const result = item.onClick?.()
      if (result && typeof result.catch === 'function') result.catch(() => {})
    } catch {
      /* 菜单动作里的错误由各自 notify 处理，这里不再抛出 */
    }
  }

  const renderRow = (row, index) => (
    <div className="menu-row" key={`r${index}`} style={{ gridTemplateColumns: `repeat(${Math.max(1, row.items.length)}, 1fr)` }}>
      {row.items.map((btn, i) => (
        <button
          key={btn.id || btn.title || i}
          type="button"
          className={`menu-tool${btn.active ? ' is-active' : ''}${btn.danger ? ' danger' : ''}`}
          title={btn.title || btn.label || ''}
          aria-label={btn.title || btn.label || ''}
          disabled={Boolean(btn.disabled)}
          onClick={() => runItem(btn)}
        >
          {btn.icon || btn.label || ''}
        </button>
      ))}
    </div>
  )

  const renderEntry = (item, index) => {
    const key = item.key || item.label || `e${index}`
    const hasChildren = Array.isArray(item.children) && item.children.length > 0
    const open = Boolean(sub && sub.key === key)
    return (
      <div
        key={key}
        className={`menu-entry${open ? ' is-open' : ''}`}
        onMouseEnter={(event) => {
          if (hasChildren) openSub(key, item.children, event.currentTarget.firstElementChild || event.currentTarget)
          else {
            clearSubTimer()
            setSub(null)
          }
        }}
        onMouseLeave={() => {
          if (hasChildren) scheduleSubClose()
        }}
      >
        <button
          type="button"
          className={item.danger ? 'danger' : ''}
          disabled={Boolean(item.disabled)}
          onClick={(event) => {
            if (hasChildren) openSub(key, item.children, event.currentTarget)
            else runItem(item)
          }}
        >
          <span className="menu-label">
            {item.icon || null}
            <span className="menu-text">{item.label}</span>
          </span>
          {item.shortcut ? <span className="shortcut">{item.shortcut}</span> : null}
          {hasChildren ? (
            <span className="menu-chevron">
              <ChevronRightIcon />
            </span>
          ) : null}
        </button>
      </div>
    )
  }

  return (
    <>
      <div className="context-menu" ref={ref} style={{ left: pos.x, top: pos.y }}>
        {items.map((item, index) => {
          if (!item) return null
          if (item.divider) return <div className="divider" key={`d${index}`} />
          if (item.type === 'row') return renderRow(item, index)
          return renderEntry(item, index)
        })}
      </div>
      {sub ? (
        <div
          className="context-submenu"
          onMouseEnter={clearSubTimer}
          onMouseLeave={scheduleSubClose}
        >
          <MenuPanel
            items={sub.items}
            x={sub.x}
            y={sub.y}
            anchor={sub.anchor}
            onClose={onClose}
            level={level + 1}
          />
        </div>
      ) : null}
    </>
  )
}

export default function ContextMenu({ x, y, items, onClose }) {
  const rootRef = useRef(null)

  useEffect(() => {
    const onDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) onClose()
    }
    const onKey = (event) => {
      if (event.key === 'Escape') onClose()
    }
    const onDismiss = () => onClose()
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', onDismiss)
    window.addEventListener('resize', onDismiss)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', onDismiss)
      window.removeEventListener('resize', onDismiss)
    }
  }, [onClose])

  return (
    <div className="context-menu-root" ref={rootRef}>
      <MenuPanel items={items} x={x} y={y} onClose={onClose} />
    </div>
  )
}
