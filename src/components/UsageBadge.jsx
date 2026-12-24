import { useEffect, useRef, useState } from 'react'
import { formatSeconds, formatTokens } from '../ai/usage.js'

/* Token 用量徽标：默认显示一行摘要（输入 / 输出 / 合计），点开是明细卡片（类似 Agent 工具的用量面板）。
   compact 用于面板顶部的「会话累计」，卡片向下展开；普通模式在消息底部，卡片向上展开。 */

function UsageRow({ label, value }) {
  return (
    <div className="usage-row">
      <span>{label}</span>
      <b>{value}</b>
    </div>
  )
}

const CARD_WIDTH = 262

export default function UsageBadge({ usage, label = '本次消耗', compact = false }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)
  const wrapRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const close = () => setOpen(false)
    const onDocDown = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) close()
    }
    const onKey = (event) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('mousedown', onDocDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  /* 面板和消息列表都有 overflow 裁剪，卡片用 fixed 定位并夹在窗口内，向上/向下自动选空间大的一侧 */
  const toggle = () => {
    if (open) {
      setOpen(false)
      return
    }
    const el = wrapRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const left = Math.min(
      Math.max(8, rect.right - CARD_WIDTH),
      Math.max(8, window.innerWidth - CARD_WIDTH - 8),
    )
    const above = rect.top > 300
    setPos({
      left,
      top: above ? null : rect.bottom + 6,
      bottom: above ? window.innerHeight - rect.top + 6 : null,
    })
    setOpen(true)
  }

  if (!usage || !(Number(usage.totalTokens) > 0)) return null
  const u = usage
  const hasCache = Number(u.cachedTokens) > 0
  const uncached = Math.max(0, (u.promptTokens || 0) - (u.cachedTokens || 0))

  return (
    <span className={`usage-wrap${open ? ' is-open' : ''}`} ref={wrapRef}>
      <button
        type="button"
        className={`usage-badge${compact ? ' is-compact' : ''}`}
        title="查看 token 消耗明细"
        onClick={toggle}
      >
        {compact
          ? `Σ ${formatTokens(u.totalTokens)} tokens`
          : `输入 ${formatTokens(u.promptTokens)} · 输出 ${formatTokens(u.completionTokens)} · 共 ${formatTokens(u.totalTokens)} tokens`}
      </button>
      {open ? (
        <div
          className="usage-card"
          role="dialog"
          aria-label="token 用量"
          style={{
            left: pos?.left ?? 8,
            top: pos?.top ?? 'auto',
            bottom: pos?.bottom ?? 'auto',
          }}
        >
          <div className="usage-card-head">
            <span>{label}</span>
            <button
              type="button"
              className="usage-card-close"
              aria-label="关闭"
              onClick={() => setOpen(false)}
            >
              ✕
            </button>
          </div>
          <div className="usage-total">
            <span>总 token 用量</span>
            <b>{formatTokens(u.totalTokens)}</b>
          </div>
          <div className="usage-rows">
            <UsageRow label="输入 token" value={formatTokens(u.promptTokens)} />
            {hasCache ? <UsageRow label="未缓存输入" value={formatTokens(uncached)} /> : null}
            {hasCache ? <UsageRow label="缓存读取" value={formatTokens(u.cachedTokens)} /> : null}
            {Number(u.cacheWriteTokens) > 0 ? (
              <UsageRow label="缓存写入" value={formatTokens(u.cacheWriteTokens)} />
            ) : null}
            <UsageRow label="输出 token" value={formatTokens(u.completionTokens)} />
            {Number(u.reasoningTokens) > 0 ? (
              <UsageRow label="推理 token" value={formatTokens(u.reasoningTokens)} />
            ) : null}
            {Number(u.promptTokens) > 0 ? (
              <UsageRow label="缓存命中率" value={`${Number(u.cacheHitRate || 0).toFixed(1)}%`} />
            ) : null}
            {Number(u.durationMs) > 0 ? (
              <UsageRow label="模型用时" value={formatSeconds(u.durationMs)} />
            ) : null}
            {Number(u.ttftMs) > 0 ? (
              <UsageRow label="首字延迟 TTFT" value={formatSeconds(u.ttftMs)} />
            ) : null}
            {Number(u.tps) > 0 ? (
              <UsageRow label="生成速度 TPS" value={`${Number(u.tps).toFixed(1)} tok/s`} />
            ) : null}
          </div>
        </div>
      ) : null}
    </span>
  )
}
