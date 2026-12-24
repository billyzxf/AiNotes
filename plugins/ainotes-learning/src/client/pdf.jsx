import React, { useEffect, useMemo, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerSource from 'pdfjs-dist/build/pdf.worker.min.js?raw'
import { fetchPdfBytes } from './api.js'

let workerReady = false

function ensurePdfWorker() {
  if (workerReady) return
  try {
    const blob = new Blob([pdfWorkerSource], { type: 'text/javascript' })
    pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob)
    workerReady = true
  } catch (error) {
    console.warn('[ainotes-learning] could not start PDF worker', error)
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function PdfPage({ doc, pageNumber, scale, baseWidth, baseHeight, annotations, scrollRef, selectedId }) {
  const pageRef = useRef(null)
  const canvasRef = useRef(null)
  const textLayerRef = useRef(null)
  const [near, setNear] = useState(false)
  const [rendered, setRendered] = useState(false)
  const [pageError, setPageError] = useState('')
  const [retryTick, setRetryTick] = useState(0)
  const [size, setSize] = useState({
    width: Math.max(1, Math.floor(baseWidth * scale)),
    height: Math.max(1, Math.floor(baseHeight * scale)),
  })

  useEffect(() => {
    if (rendered) return
    setSize({
      width: Math.max(1, Math.floor(baseWidth * scale)),
      height: Math.max(1, Math.floor(baseHeight * scale)),
    })
  }, [rendered, baseWidth, baseHeight, scale])

  useEffect(() => {
    const element = pageRef.current
    if (!element) return undefined
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return undefined
    }
    let observerFired = false
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.target === element) {
          observerFired = true
          setNear(entry.isIntersecting)
        }
      }
    }, { root: scrollRef.current || null, rootMargin: '900px 0px', threshold: 0.01 })
    observer.observe(element)
    // Chromium pauses IntersectionObserver callbacks while the Desktop window is
    // hidden/minimized. A one-shot geometry check still starts nearby pages so
    // the reader is ready as soon as the window becomes visible again.
    const fallbackTimer = window.setTimeout(() => {
      if (observerFired) return
      const rect = element.getBoundingClientRect()
      const rootRect = scrollRef.current?.getBoundingClientRect()
      const rootTop = rootRect?.top ?? 0
      const rootBottom = rootRect?.bottom ?? window.innerHeight
      if (rect.bottom >= rootTop - 900 && rect.top <= rootBottom + 900) setNear(true)
    }, 1200)
    return () => {
      observer.disconnect()
      window.clearTimeout(fallbackTimer)
    }
  }, [scrollRef, doc, pageNumber])

  useEffect(() => {
    const canvas = canvasRef.current
    const textLayer = textLayerRef.current
    if (!doc || !near) {
      if (canvas) { canvas.width = 0; canvas.height = 0 }
      if (textLayer) textLayer.innerHTML = ''
      setRendered(false)
      setPageError('')
      return undefined
    }
    setPageError('')
    let cancelled = false
    let renderTask = null
    let textTask = null
    ;(async () => {
      try {
        const page = await doc.getPage(pageNumber)
        if (cancelled) return
        const viewport = page.getViewport({ scale })
        setSize({ width: Math.max(1, Math.floor(viewport.width)), height: Math.max(1, Math.floor(viewport.height)) })
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        const currentCanvas = canvasRef.current
        if (!currentCanvas) return
        currentCanvas.width = Math.max(1, Math.floor(viewport.width * dpr))
        currentCanvas.height = Math.max(1, Math.floor(viewport.height * dpr))
        currentCanvas.style.width = `${Math.floor(viewport.width)}px`
        currentCanvas.style.height = `${Math.floor(viewport.height)}px`
        renderTask = page.render({
          canvasContext: currentCanvas.getContext('2d'),
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
        })
        await renderTask.promise
        if (cancelled) return
        const layer = textLayerRef.current
        if (layer) {
          layer.innerHTML = ''
          layer.style.width = `${Math.floor(viewport.width)}px`
          layer.style.height = `${Math.floor(viewport.height)}px`
          layer.style.setProperty('--scale-factor', String(scale))
          const content = await page.getTextContent()
          if (cancelled) return
          textTask = pdfjsLib.renderTextLayer({
            textContentSource: content,
            container: layer,
            viewport,
            textDivs: [],
          })
          await textTask.promise
        }
        if (!cancelled) setRendered(true)
      } catch (error) {
        if (!cancelled && error?.name !== 'RenderingCancelledException') {
          console.warn('[ainotes-learning] PDF page render failed', pageNumber, error)
          setRendered(false)
          setPageError(error?.message || String(error) || '未知渲染错误')
        }
      }
    })()
    return () => {
      cancelled = true
      try { renderTask?.cancel() } catch {}
      try { textTask?.cancel() } catch {}
    }
  }, [doc, pageNumber, scale, near, retryTick])

  return React.createElement('div', {
    ref: pageRef,
    className: `al-pdf-page${rendered ? ' is-rendered' : ''}`,
    'data-pdf-page': pageNumber,
    'aria-label': `第 ${pageNumber} 页`,
    style: { width: `${size.width}px`, height: `${size.height}px` },
  },
    React.createElement('canvas', { ref: canvasRef }),
    React.createElement('div', { ref: textLayerRef, className: 'al-pdf-text-layer' }),
    React.createElement('div', { className: 'al-pdf-highlights', 'aria-hidden': true },
      (annotations || []).flatMap(annotation =>
        (annotation.rects || []).map((rect, index) =>
          React.createElement('div', {
            key: `${annotation.id}:${index}`,
            className: `al-pdf-highlight al-pdf-highlight-${annotation.color || 'yellow'}${selectedId === annotation.id ? ' is-selected' : ''}`,
            style: {
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.w * 100}%`,
              height: `${rect.h * 100}%`,
            },
          }))),
    ),
    !rendered && pageError && React.createElement('div', { className: 'al-pdf-page-error', role: 'alert' },
      React.createElement('strong', null, `第 ${pageNumber} 页渲染失败`),
      React.createElement('span', { className: 'al-pdf-page-error-text' }, pageError),
      React.createElement('button', {
        type: 'button', className: 'al-btn al-btn-small',
        onClick: () => { setPageError(''); setRetryTick(value => value + 1) },
      }, '重试这一页'),
    ),
    !rendered && !pageError && React.createElement('div', { className: 'al-pdf-placeholder' }, `第 ${pageNumber} 页`),
  )
}

/**
 * A compact local PDF.js reader. Text selection is handled by the surrounding Workspace,
 * which turns the browser selection into annotations and learning-assistant context.
 */
export function PdfReader({ vault, path, annotations, jumpPage, selectedId }) {
  const scrollRef = useRef(null)
  const loadingTaskRef = useRef(null)
  const pageNumberRef = useRef(1)
  const [doc, setDoc] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [numPages, setNumPages] = useState(0)
  const [baseSize, setBaseSize] = useState(null)
  const [containerWidth, setContainerWidth] = useState(0)
  const [fitMode, setFitMode] = useState(true)
  const [manualScale, setManualScale] = useState(1)
  const [currentPage, setCurrentPage] = useState(1)
  const [pageInput, setPageInput] = useState('1')
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setDoc(null)
    setNumPages(0)
    setBaseSize(null)
    setFitMode(true)
    setManualScale(1)
    setCurrentPage(1)
    setPageInput('1')
    pageNumberRef.current = 1
    ensurePdfWorker()
    ;(async () => {
      try {
        const bytes = await fetchPdfBytes(vault, path, controller.signal)
        if (cancelled) return
        const task = pdfjsLib.getDocument({ data: bytes })
        loadingTaskRef.current = task
        const loaded = await task.promise
        if (cancelled) {
          try { await loaded.destroy() } catch {}
          return
        }
        const first = await loaded.getPage(1)
        const viewport = first.getViewport({ scale: 1 })
        if (cancelled) return
        setBaseSize({ width: viewport.width, height: viewport.height })
        setNumPages(loaded.numPages)
        setDoc(loaded)
        setLoading(false)
      } catch (err) {
        if (cancelled || err?.name === 'AbortError') return
        setLoading(false)
        setError(err?.message || String(err))
      }
    })()
    return () => {
      cancelled = true
      controller.abort()
      try { loadingTaskRef.current?.destroy() } catch {}
      loadingTaskRef.current = null
    }
  }, [vault, path, reloadTick])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return undefined
    const update = () => setContainerWidth(element.clientWidth)
    update()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [loading, error, doc])

  const fitScale = baseSize
    ? clamp((Math.max(240, containerWidth) - 28) / baseSize.width, 0.5, 3)
    : 1
  const scale = fitMode ? fitScale : manualScale

  const goToPage = (candidate) => {
    if (!doc) return
    const target = clamp(Math.round(Number(candidate) || 1), 1, numPages)
    setCurrentPage(target)
    setPageInput(String(target))
    pageNumberRef.current = target
    const scroller = scrollRef.current
    const pageElement = scroller?.querySelector(`[data-pdf-page="${target}"]`)
    if (pageElement) {
      const top = scroller.getBoundingClientRect().top
      const pageTop = pageElement.getBoundingClientRect().top
      scroller.scrollTop += pageTop - top - 12
    }
  }

  useEffect(() => {
    if (!doc || !jumpPage) return
    const requestedPage = typeof jumpPage === 'object' ? jumpPage.page : jumpPage
    const target = clamp(Math.round(Number(requestedPage) || 1), 1, numPages)
    const timer = window.setTimeout(() => goToPage(target), 20)
    return () => window.clearTimeout(timer)
  }, [doc, numPages, jumpPage])

  const handleScroll = () => {
    const scroller = scrollRef.current
    if (!scroller) return
    const top = scroller.getBoundingClientRect().top
    let active = 1
    for (const element of scroller.querySelectorAll('[data-pdf-page]')) {
      if (element.getBoundingClientRect().top <= top + 120) active = Number(element.dataset.pdfPage)
      else break
    }
    if (active !== pageNumberRef.current) {
      pageNumberRef.current = active
      setCurrentPage(active)
      setPageInput(String(active))
    }
  }

  const zoomBy = (delta) => {
    const next = clamp(Math.round((scale + delta) * 100) / 100, 0.5, 3)
    setManualScale(next)
    setFitMode(false)
  }

  const annotationGroups = useMemo(() => {
    const result = new Map()
    for (const annotation of annotations || []) {
      if (!result.has(annotation.page)) result.set(annotation.page, [])
      result.get(annotation.page).push(annotation)
    }
    return result
  }, [annotations])

  if (loading) {
    return React.createElement('div', { className: 'al-pdf-state', role: 'status' }, '正在加载 PDF…')
  }
  if (error) {
    return React.createElement('div', { className: 'al-pdf-state al-error-state' },
      React.createElement('div', null, error),
      React.createElement('button', {
        type: 'button', className: 'al-btn', onClick: () => setReloadTick(value => value + 1),
      }, '重试'))
  }
  if (!doc) return null

  return React.createElement('div', { className: 'al-pdf-reader' },
    React.createElement('div', { className: 'al-pdf-toolbar', role: 'toolbar', 'aria-label': 'PDF 阅读工具' },
      React.createElement('button', {
        type: 'button', className: 'al-iconbtn', title: '上一页', disabled: currentPage <= 1,
        onClick: () => goToPage(currentPage - 1),
      }, '‹'),
      React.createElement('input', {
        className: 'al-page-input', value: pageInput, inputMode: 'numeric', 'aria-label': '页码',
        onChange: event => setPageInput(event.target.value.replace(/[^\d]/g, '')),
        onKeyDown: event => {
          if (event.key === 'Enter') { event.preventDefault(); goToPage(pageInput) }
        },
        onBlur: () => { if (pageInput !== String(currentPage)) setPageInput(String(currentPage)) },
      }),
      React.createElement('span', { className: 'al-page-total' }, `/ ${numPages}`),
      React.createElement('button', {
        type: 'button', className: 'al-iconbtn', title: '下一页', disabled: currentPage >= numPages,
        onClick: () => goToPage(currentPage + 1),
      }, '›'),
      React.createElement('span', { className: 'al-toolbar-grow' }),
      React.createElement('button', {
        type: 'button', className: 'al-iconbtn', title: '缩小', 'aria-label': '缩小', onClick: () => zoomBy(-0.1),
      }, '−'),
      React.createElement('span', { className: 'al-zoom-value', title: 'PDF 缩放' }, `${Math.round(scale * 100)}%`),
      React.createElement('button', {
        type: 'button', className: 'al-iconbtn', title: '放大', 'aria-label': '放大', onClick: () => zoomBy(0.1),
      }, '+'),
      React.createElement('button', {
        type: 'button', className: `al-btn al-btn-small${fitMode ? ' is-active' : ''}`, title: '适合当前阅读栏宽度',
        onClick: () => setFitMode(true),
      }, '适合宽度'),
    ),
    React.createElement('div', {
      className: 'al-pdf-scroll', ref: scrollRef, onScroll: handleScroll, tabIndex: -1,
    },
      React.createElement('div', { className: 'al-pdf-pages' },
        Array.from({ length: numPages }, (_, index) => {
          const page = index + 1
          return React.createElement(PdfPage, {
            key: page,
            doc,
            pageNumber: page,
            scale,
            baseWidth: baseSize?.width || 595,
            baseHeight: baseSize?.height || 842,
            annotations: annotationGroups.get(page) || [],
            scrollRef,
            selectedId,
          })
        }),
      ),
    ),
  )
}
