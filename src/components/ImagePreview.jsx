import { useCallback, useEffect, useRef, useState } from 'react'
import { extOfPath, baseNameOfPath } from '../../shared/fileTypes.mjs'

const native = typeof window !== 'undefined' ? window.native : undefined

function formatBytes(n) {
  if (!n && n !== 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}

function cleanError(err) {
  return (err?.message || String(err || '加载失败')).replace(
    /^Error invoking remote method '[^']+':\s*(Error:\s*)?/,
    '',
  )
}

const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8]

export default function ImagePreview({ filePath, onNotify }) {
  const [state, setState] = useState({ status: 'loading', dataUrl: '', size: 0, error: '' })
  const [natural, setNatural] = useState(null)
  const [zoom, setZoom] = useState(null) // null = 适应窗口
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const stageRef = useRef(null)

  const load = useCallback(async () => {
    if (!native?.readImage) {
      setState({ status: 'error', dataUrl: '', size: 0, error: '当前环境不支持图片预览' })
      return
    }
    setState({ status: 'loading', dataUrl: '', size: 0, error: '' })
    setNatural(null)
    setZoom(null)
    try {
      const res = await native.readImage(filePath)
      setState({ status: 'ready', dataUrl: res.dataUrl, size: res.size, error: '' })
    } catch (err) {
      setState({ status: 'error', dataUrl: '', size: 0, error: cleanError(err) })
    }
  }, [filePath])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    const node = stageRef.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => {
      setStage({ w: Math.round(node.clientWidth), h: Math.round(node.clientHeight) })
    })
    ro.observe(node)
    setStage({ w: Math.round(node.clientWidth), h: Math.round(node.clientHeight) })
    return () => ro.disconnect()
  }, [state.status])

  const fitScale =
    natural && stage.w > 0 && stage.h > 0
      ? Math.min(1, Math.max(0.05, (stage.w - 48) / natural.w), Math.max(0.05, (stage.h - 48) / natural.h))
      : 1

  const effective = zoom === null ? fitScale : zoom

  const zoomBy = (dir) => {
    setZoom(() => {
      const current = effective
      if (dir > 0) {
        const next = ZOOM_STEPS.find((z) => z > current + 0.001)
        return next ?? current * 1.5
      }
      const lower = [...ZOOM_STEPS].reverse().find((z) => z < current - 0.001)
      return lower ?? current / 1.5
    })
  }

  /* Ctrl + 滚轮缩放图片（与代码页、HTML 预览同一手势） */
  useEffect(() => {
    const node = stageRef.current
    if (!node) return undefined
    const onWheel = (event) => {
      if (!event.ctrlKey || state.status !== 'ready') return
      event.preventDefault()
      zoomBy(event.deltaY < 0 ? 1 : -1)
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  })

  const openDefault = async () => {
    const res = await native?.openPath?.(filePath)
    if (res && !res.ok) onNotify?.(res.error || '无法用系统默认程序打开', 'error')
  }

  const reveal = () => {
    native?.revealEntry?.(filePath)
  }

  const ext = extOfPath(filePath)
  const formatLabel = ext ? ext.slice(1).toUpperCase() : 'IMG'
  const name = baseNameOfPath(filePath)

  return (
    <div className="image-view">
      <div className="image-toolbar">
        <div className="image-tools">
          <button className="btn ghost" onClick={() => zoomBy(-1)} disabled={state.status !== 'ready'} title="缩小">
            −
          </button>
          <span className="image-scale" title="当前显示比例">
            {zoom === null ? '适应' : `${Math.round(effective * 100)}%`}
          </span>
          <button className="btn ghost" onClick={() => zoomBy(1)} disabled={state.status !== 'ready'} title="放大">
            +
          </button>
          <button className="btn ghost" onClick={() => setZoom(null)} disabled={zoom === null} title="适应窗口">
            适应窗口
          </button>
          <button className="btn ghost" onClick={() => setZoom(1)} disabled={zoom === 1} title="原始大小">
            100%
          </button>
        </div>
        <div className="image-meta" title={name}>
          <span className="image-badge">{formatLabel}</span>
          {natural ? (
            <span>
              {natural.w} × {natural.h}
            </span>
          ) : null}
          {state.size ? <span>{formatBytes(state.size)}</span> : null}
        </div>
        <div className="image-actions">
          <button className="btn" onClick={openDefault} title="用系统默认程序打开">
            用系统默认程序打开
          </button>
          <button className="btn ghost" onClick={reveal} title="在文件管理器中显示">
            在文件夹中显示
          </button>
        </div>
      </div>

      <div className="image-stage" ref={stageRef}>
        {state.status === 'loading' ? <div className="image-tip">正在加载图片…</div> : null}
        {state.status === 'error' ? (
          <div className="image-error">
            <div className="unsupported-badge">{formatLabel}</div>
            <div className="big">图片无法预览</div>
            <div className="unsupported-name">{name}</div>
            <div className="unsupported-hint">{state.error}</div>
            <div className="unsupported-actions">
              <button className="btn" onClick={load}>
                重试
              </button>
              <button className="btn primary" onClick={openDefault}>
                用系统默认程序打开
              </button>
            </div>
          </div>
        ) : null}
        {state.status === 'ready' ? (
          zoom === null ? (
            <img
              className="image-fit"
              src={state.dataUrl}
              alt={name}
              draggable={false}
              onLoad={(e) =>
                setNatural({
                  w: e.currentTarget.naturalWidth || 0,
                  h: e.currentTarget.naturalHeight || 0,
                })
              }
              onDoubleClick={() => setZoom(1)}
            />
          ) : (
            <div
              className="image-canvas"
              style={natural ? { width: Math.max(1, natural.w * zoom), height: Math.max(1, natural.h * zoom) } : undefined}
            >
              <img
                src={state.dataUrl}
                alt={name}
                draggable={false}
                onLoad={(e) =>
                  setNatural({
                    w: e.currentTarget.naturalWidth || 0,
                    h: e.currentTarget.naturalHeight || 0,
                  })
                }
                onDoubleClick={() => setZoom(null)}
              />
            </div>
          )
        ) : null}
      </div>
    </div>
  )
}
