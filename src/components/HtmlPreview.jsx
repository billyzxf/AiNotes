import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ZoomControls from './ZoomControls.jsx'
import { baseNameOfPath } from '../../shared/fileTypes.mjs'
import { fitWidthZoom, stepZoom, zoomPercent } from '../../shared/zoom.mjs'

const native = typeof window !== 'undefined' ? window.native : undefined

/** 把相对路径按段编码，拼成 ainotes://doc/... 供沙箱 iframe 加载（同目录 css/js/图片可按相对路径解析） */
function docUrlOf(relPath, tick) {
  const rel = String(relPath || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  return `ainotes://doc/${rel}?t=${tick}`
}

/* HTML 沙箱预览：
   - 缩放：把倍率发给页面内的 helper，由它设置 documentElement 的 CSS zoom —— iframe 本身始终
     铺满容器（宽高 100%），所以放大时不会把显示区域压矮，滚动条在页面内部，和 PDF 缩放体验一致。
   - 适合宽度：helper 量出内容自然宽度与可见宽度，按 可见宽 / 内容宽 缩放（可放大也可缩小），
     让页面内容宽度与中间显示区对齐。
   - 页面测量 / 选区：主进程在返回 HTML 时注入了一个很小的 helper 脚本（ainotes-doc），
     它用 postMessage 上报文档宽度与选中文字 —— 沙箱没有 allow-same-origin，
     父页面读不到 iframe.contentDocument，只能这样跨来源通信。 */
export default function HtmlPreview({
  filePath,
  relPath,
  zoom = 1,
  onZoomChange,
  onSelection,
  onNotify,
}) {
  const [tick, setTick] = useState(0)
  const stageRef = useRef(null)
  const iframeRef = useRef(null)
  const fitPending = useRef(false)
  const fitTimer = useRef(null)
  const fitFallback = useRef(null)
  const lastMetrics = useRef(null)
  const cbs = useRef({})
  cbs.current = { onZoomChange, onSelection, onNotify }

  const src = useMemo(() => docUrlOf(relPath, tick), [relPath, tick])
  const name = baseNameOfPath(filePath)
  const safeZoom = Math.max(0.1, Number(zoom) || 1)
  const zoomRef = useRef(safeZoom)
  zoomRef.current = safeZoom

  const postToFrame = useCallback((payload) => {
    const win = iframeRef.current?.contentWindow
    if (!win) return
    try {
      win.postMessage({ source: 'ainotes-parent', ...payload }, '*')
    } catch {}
  }, [])

  const openDefault = async () => {
    const res = await native?.openPath?.(filePath)
    if (res && !res.ok) cbs.current.onNotify?.(res.error || '无法用系统默认程序打开', 'error')
  }

  const finishFit = useCallback(() => {
    if (!fitPending.current) return
    fitPending.current = false
    clearTimeout(fitTimer.current)
    clearTimeout(fitFallback.current)
    const m = lastMetrics.current
    if (!m || !(m.contentWidth > 0) || !(m.clientWidth > 0)) {
      cbs.current.onNotify?.('无法测量页面宽度（页面可能限制了脚本），已恢复 100%', 'error')
      return
    }
    const next = fitWidthZoom(m.contentWidth, m.clientWidth)
    cbs.current.onZoomChange?.(next)
    if (Math.abs(next - 1) < 0.005) cbs.current.onNotify?.('当前页面已适合窗口宽度')
    else if (next > 1) cbs.current.onNotify?.(`已放大到 ${zoomPercent(next)} 以适合宽度`)
    else cbs.current.onNotify?.(`已缩放到 ${zoomPercent(next)} 以适合宽度`)
  }, [])

  const fitToWidth = useCallback(() => {
    const stage = stageRef.current
    const iframe = iframeRef.current
    if (!stage || !iframe) return
    fitPending.current = true
    lastMetrics.current = null
    clearTimeout(fitTimer.current)
    clearTimeout(fitFallback.current)
    // helper 在任意缩放倍率下都能算出内容自然宽度（内部会除以当前 zoom）
    fitTimer.current = setTimeout(() => postToFrame({ type: 'metrics' }), 60)
    fitFallback.current = setTimeout(finishFit, 1500)
  }, [finishFit, postToFrame])

  /* 倍率变化时同步给页面内的 helper */
  useEffect(() => {
    postToFrame({ type: 'zoom', zoom: safeZoom })
  }, [safeZoom, postToFrame])

  /* 接收沙箱页面通过 helper 上报的宽度与选区 */
  useEffect(() => {
    const onMessage = (event) => {
      const frame = iframeRef.current
      if (!frame || event.source !== frame.contentWindow) return
      const data = event.data || {}
      if (data.source !== 'ainotes-doc') return
      if (data.type === 'selection') {
        cbs.current.onSelection?.({ from: 0, to: 0, text: String(data.text || '') })
        return
      }
      if (data.type === 'metrics') {
        lastMetrics.current = {
          contentWidth: Number(data.contentWidth) || 0,
          clientWidth: Number(data.clientWidth) || 0,
          scrollWidth: Number(data.scrollWidth) || 0,
          scrollHeight: Number(data.scrollHeight) || 0,
          innerWidth: Number(data.innerWidth) || 0,
        }
        if (fitPending.current) finishFit()
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [finishFit])

  /* Ctrl + 滚轮缩放 */
  useEffect(() => {
    const node = stageRef.current
    if (!node) return undefined
    const onWheel = (event) => {
      if (!event.ctrlKey) return
      event.preventDefault()
      const dir = event.deltaY < 0 ? 1 : -1
      cbs.current.onZoomChange?.(stepZoom(zoom, dir))
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [zoom])

  useEffect(
    () => () => {
      clearTimeout(fitTimer.current)
      clearTimeout(fitFallback.current)
    },
    [],
  )

  return (
    <div className="html-view">
      <div className="html-toolbar">
        <div className="html-title">
          <span className="image-badge">HTML</span>
          <span className="html-name" title={name}>
            {name}
          </span>
          <span className="html-hint" title="脚本在隔离的沙箱里运行，无法访问应用数据或当前打开的笔记">
            沙箱预览
          </span>
        </div>
        <ZoomControls
          zoom={safeZoom}
          onStep={(dir) => onZoomChange?.(stepZoom(safeZoom, dir))}
          onFit={fitToWidth}
          fitTitle="适合宽度：把页面缩放到与中间显示区同宽（可放大也可缩小）"
          onReset={() => onZoomChange?.(1)}
        />
        <div className="image-actions">
          <button className="btn ghost" onClick={() => setTick((v) => v + 1)} title="重新加载预览">
            刷新
          </button>
          <button className="btn" onClick={openDefault} title="用系统默认程序（浏览器）打开">
            用系统默认程序打开
          </button>
          <button
            className="btn ghost"
            onClick={() => native?.revealEntry?.(filePath)}
            title="在文件管理器中显示"
          >
            在文件夹中显示
          </button>
        </div>
      </div>
      <div className="html-stage" ref={stageRef}>
        <iframe
          key={tick}
          ref={iframeRef}
          className="html-frame"
          src={src}
          title={`${name} 预览`}
          onLoad={() => {
            lastMetrics.current = null
            cbs.current.onSelection?.({ from: 0, to: 0, text: '' })
            // 刷新 / 首次加载后把当前倍率同步给页面内的 helper
            const win = iframeRef.current?.contentWindow
            try {
              win?.postMessage({ source: 'ainotes-parent', type: 'zoom', zoom: zoomRef.current }, '*')
            } catch {}
          }}
          /* 沙箱：允许脚本/表单/弹窗，但不给 allow-same-origin —— 页面拿不到应用页面与本地接口 */
          sandbox="allow-scripts allow-forms allow-modals"
        />
      </div>
    </div>
  )
}
