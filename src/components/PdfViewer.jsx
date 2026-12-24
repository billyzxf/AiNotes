import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerSource from 'pdfjs-dist/build/pdf.worker.min.js?raw'
import EditorPane from './EditorPane.jsx'
import PdfAiPanel from './PdfAiPanel.jsx'
import { PDF_AI_MODES } from '../ai/pdf.js'
import {
  HIGHLIGHT_COLORS,
  buildExportMarkdown,
  buildPdfNoteTemplate,
  colorKeyOf,
  dedupeAnnotations,
  groupByPage,
  pdfNotePath,
  quadsFromTextContent,
  rectsToQuads,
} from '../pdf/notes.js'
import { embedPdfAnnotations } from '../pdf/embed.js'
import { kindOfPath } from '../../shared/fileTypes.mjs'

/* 内置 PDF 阅读器：多页连续滚动 + 文本层选择 + 划线（CSS Custom Highlight API）+ 侧边面板。
   侧边面板分三页：划线笔记 / 同目录 Markdown 笔记（复用 CodeMirror 编辑器，支持公式）/ AI 对话。
   批注除了存笔记库 .ainotes/pdf/<hash>.json 侧车，还会写入 PDF 文件本身（Highlight + Text 注解），
   这样用别的阅读器打开同一份 PDF 也能看到高亮和笔记。 */

let workerUrl = null
function ensurePdfWorker() {
  if (workerUrl) return
  workerUrl = URL.createObjectURL(new Blob([pdfWorkerSource], { type: 'text/javascript' }))
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl
}

function assetBaseUrl(name) {
  try {
    return new URL(`pdfjs/${name}/`, document.baseURI).href
  } catch {
    return ''
  }
}

function baseName(p) {
  return (p || '').split(/[\\/]/).pop() || p
}
function dirOf(p) {
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return idx > 0 ? p.slice(0, idx) : ''
}
function stripExt(name) {
  return name.replace(/\.[^.]+$/, '')
}
function joinPath(dir, name) {
  const sep = dir.includes('\\') ? '\\' : '/'
  return `${dir.replace(/[\\/]+$/, '')}${sep}${name}`
}
function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}
function formatTime(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
function cleanError(err) {
  const message = err?.message || String(err || '操作失败')
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
}
function annotationSnapshot(list) {
  return JSON.stringify(
    (list || []).map((item) => ({
      id: item.id,
      page: item.page,
      color: item.color,
      note: item.note,
      quote: item.quote,
      quads: item.quads,
    })),
  )
}

/* ------------------------------------------------------------------ */
/* 文本层 ↔ 字符偏移                                                    */
/* ------------------------------------------------------------------ */
function collectTextNodes(root) {
  const nodes = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) nodes.push(node)
  return nodes
}

function rangeToOffsets(textLayer, range) {
  const nodes = collectTextNodes(textLayer)
  let total = 0
  let start = -1
  let end = -1
  for (const node of nodes) {
    const len = node.nodeValue.length
    if (start === -1 && node === range.startContainer) {
      start = total + Math.min(range.startOffset, len)
    }
    if (node === range.endContainer) {
      end = total + Math.min(range.endOffset, len)
      break
    }
    total += len
  }
  if (start === -1 || end === -1 || end <= start) return null
  return { start, end }
}

function offsetsToRange(textLayer, start, end) {
  const nodes = collectTextNodes(textLayer)
  let total = 0
  let startNode = null
  let startOffset = 0
  let endNode = null
  let endOffset = 0
  for (const node of nodes) {
    const len = node.nodeValue.length
    if (!startNode && start < total + len) {
      startNode = node
      startOffset = start - total
    }
    if (startNode && end <= total + len) {
      endNode = node
      endOffset = Math.max(0, end - total)
      break
    }
    total += len
  }
  if (!startNode || !endNode) return null
  const range = document.createRange()
  range.setStart(startNode, Math.max(0, Math.min(startOffset, startNode.nodeValue.length)))
  range.setEnd(endNode, Math.max(0, Math.min(endOffset, endNode.nodeValue.length)))
  return range
}

/** PDF 文本项之间常常没有空格字符（靠坐标留白），取选区文字时在英文/数字边界补一个空格 */
function extractRangeText(textLayer, range) {
  const nodes = collectTextNodes(textLayer)
  const parts = []
  for (const node of nodes) {
    if (!range.intersectsNode(node)) continue
    let text = node.nodeValue
    let start = 0
    let end = text.length
    if (node === range.startContainer) start = range.startOffset
    if (node === range.endContainer) end = range.endOffset
    text = text.slice(start, end)
    if (!text) continue
    const prev = parts[parts.length - 1] || ''
    const last = prev.slice(-1)
    const first = text.slice(0, 1)
    if (prev && !/\s/.test(last) && !/\s/.test(first) && /[A-Za-z0-9.,;:)\]]/.test(last) && /[A-Za-z0-9(\[]/.test(first)) {
      parts.push(' ')
    }
    parts.push(text)
  }
  return parts.join('')
}

function offsetFromPoint(textLayer, x, y) {
  const caret = document.caretRangeFromPoint?.(x, y)
  if (!caret) return null
  const node = caret.startContainer
  if (node.nodeType !== 3 || !textLayer.contains(node)) return null
  let total = 0
  for (const textNode of collectTextNodes(textLayer)) {
    if (textNode === node) return total + Math.min(caret.startOffset, node.nodeValue.length)
    total += textNode.nodeValue.length
  }
  return null
}

function buildRangesForPage(textLayer, annotations) {
  const byColor = new Map()
  const byId = new Map()
  for (const item of annotations) {
    const range = offsetsToRange(textLayer, item.start, item.end)
    if (!range) continue
    const color = colorKeyOf(item.color)
    if (!byColor.has(color)) byColor.set(color, [])
    byColor.get(color).push(range)
    byId.set(item.id, range)
  }
  return { byColor, byId }
}

/* ------------------------------------------------------------------ */
/* 单页渲染                                                             */
/* ------------------------------------------------------------------ */
function PdfPage({
  doc,
  pageNumber,
  scale,
  width,
  height,
  shouldRender,
  annotations,
  onRanges,
  onQuads,
  onSelect,
  onHighlightClick,
}) {
  const canvasRef = useRef(null)
  const textRef = useRef(null)
  const [rendered, setRendered] = useState(false)

  useEffect(() => {
    if (!shouldRender || !doc) return undefined
    let cancelled = false
    let renderTask = null
    let textTask = null
    ;(async () => {
      const page = await doc.getPage(pageNumber)
      if (cancelled) return
      const viewport = page.getViewport({ scale })
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const canvas = canvasRef.current
      if (!canvas) return
      canvas.width = Math.max(1, Math.floor(viewport.width * dpr))
      canvas.height = Math.max(1, Math.floor(viewport.height * dpr))
      canvas.style.width = `${Math.floor(viewport.width)}px`
      canvas.style.height = `${Math.floor(viewport.height)}px`
      const ctx = canvas.getContext('2d')
      renderTask = page.render({
        canvasContext: ctx,
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
      })
      await renderTask.promise
      if (cancelled) return

      const textDiv = textRef.current
      if (textDiv) {
        textDiv.innerHTML = ''
        textDiv.style.width = `${Math.floor(viewport.width)}px`
        textDiv.style.height = `${Math.floor(viewport.height)}px`
        textDiv.style.setProperty('--scale-factor', String(scale))
        const content = await page.getTextContent()
        if (cancelled) return
        textTask = pdfjsLib.renderTextLayer({
          textContentSource: content,
          container: textDiv,
          viewport,
          textDivs: [],
        })
        await textTask.promise
      }
      if (!cancelled) setRendered(true)
    })().catch((err) => {
      if (!cancelled && err?.name !== 'RenderingCancelledException') {
        console.warn('[pdf] 页面渲染失败', pageNumber, err)
      }
    })
    return () => {
      cancelled = true
      try {
        renderTask?.cancel()
      } catch {}
      try {
        textTask?.cancel()
      } catch {}
    }
  }, [doc, pageNumber, scale, shouldRender])

  // 滚出视野附近后释放 canvas，长文档不会越读越占内存
  useEffect(() => {
    if (shouldRender) return
    setRendered(false)
    const canvas = canvasRef.current
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
    if (textRef.current) textRef.current.innerHTML = ''
    onRanges?.(pageNumber, null)
  }, [shouldRender, pageNumber, onRanges])

  // 文本层就绪或批注变化 → 把偏移区间映射成 DOM Range 交给父组件注册高亮
  useEffect(() => {
    if (!rendered) return
    const textDiv = textRef.current
    if (!textDiv) return
    const data = buildRangesForPage(textDiv, annotations)
    onRanges?.(pageNumber, data)

    // 老版本批注没存 quads：页面渲染出来时用 DOM Range 的实际矩形补上（写 PDF 要用）
    const missing = annotations.filter((item) => !item.quads?.length)
    if (missing.length && onQuads) {
      const pageEl = textDiv.closest('.pdf-page')
      const pageRect = pageEl?.getBoundingClientRect()
      const found = []
      for (const item of missing) {
        const range = data.byId.get(item.id)
        if (!range) continue
        const quads = rectsToQuads(Array.from(range.getClientRects()), pageRect)
        if (quads.length) found.push([item.id, quads])
      }
      if (found.length) onQuads(pageNumber, found)
    }
  }, [rendered, annotations, pageNumber, onRanges, onQuads])

  useEffect(() => () => onRanges?.(pageNumber, null), [pageNumber, onRanges])

  return (
    <div className="pdf-page" data-page={pageNumber} style={{ width, height }}>
      <canvas ref={canvasRef} />
      <div
        ref={textRef}
        className="pdf-text-layer"
        onMouseUp={(event) => onSelect?.(pageNumber, event)}
        onClick={(event) => onHighlightClick?.(pageNumber, event)}
      />
      {!rendered ? <div className="pdf-page-ph">{pageNumber}</div> : null}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 阅读器                                                               */
/* ------------------------------------------------------------------ */
export default function PdfViewer({
  filePath,
  relPath,
  files = [],
  session,
  sessionKey,
  onEnsureSession,
  onUpdateSession,
  onNewSession,
  onNotify,
  onOpenNote,
  aiSettings,
  onOpenAiSettings,
  onOpenLink,
  resolveLink,
  onOpenTag,
  onEditorMenu,
  onOpenImageSettings,
  onNoteCreated,
  panelOpen: panelOpenProp,
  onPanelOpenChange,
}) {
  const api = typeof window !== 'undefined' ? window.native : undefined

  const rootRef = useRef(null)
  const scrollRef = useRef(null)
  const popupRef = useRef(null)
  const pageRangesRef = useRef(new Map())
  const annotationsRef = useRef([])
  const flashTimer = useRef(null)
  const scrollRaf = useRef(0)
  const embedQueueRef = useRef(Promise.resolve())
  const lastEmbeddedRef = useRef('')
  const embedErrorRef = useRef('')
  const quadsTriedRef = useRef(new Set())
  const pageTextCacheRef = useRef(new Map())
  const aiRef = useRef(null)
  const noteRef = useRef({ path: '', content: '', saved: '', exists: false })

  const [doc, setDoc] = useState(null)
  const [numPages, setNumPages] = useState(0)
  const [pageSize, setPageSize] = useState({ width: 595, height: 842 })
  const [zoom, setZoom] = useState(1.2)
  const [fitWidth, setFitWidth] = useState(true)
  const [containerWidth, setContainerWidth] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [visible, setVisible] = useState(() => new Set())
  const [annotations, setAnnotations] = useState([])
  const [annotationsReady, setAnnotationsReady] = useState(false)
  const [pending, setPending] = useState(null)
  const [editing, setEditing] = useState(null)
  const [panelOpenState, setPanelOpenState] = useState(true)
  // 右侧面板开关可由外层（标题栏的面板图标）控制；不传时自己管
  const panelOpen = panelOpenProp === undefined ? panelOpenState : panelOpenProp
  const setPanelOpen = useCallback(
    (next) => {
      if (panelOpenProp === undefined) setPanelOpenState(next)
      if (onPanelOpenChange) onPanelOpenChange(next)
    },
    [panelOpenProp, onPanelOpenChange],
  )
  const [panelWidth, setPanelWidth] = useState(340)
  const [sideTab, setSideTab] = useState(session ? 'ai' : 'marks')
  const [lastSelection, setLastSelection] = useState(null)
  const [aiRequest, setAiRequest] = useState(null)
  const [embedState, setEmbedState] = useState({ status: 'idle', message: '' })
  const [currentPage, setCurrentPage] = useState(1)
  const [pageInput, setPageInput] = useState('1')

  /* 从会话历史打开 / 切换到某个 PDF 会话时，右侧面板直接停在 AI 页签 */
  const sessionId = session?.id || ''
  const prevSessionIdRef = useRef('')
  useEffect(() => {
    if (sessionId && sessionId !== prevSessionIdRef.current) {
      prevSessionIdRef.current = sessionId
      setSideTab('ai')
    }
  }, [sessionId])

  /* 同目录 Markdown 笔记：默认是 PDF 同名的 .md，也可以临时打开库里的其他 .md */
  const defaultNotePath = useMemo(() => pdfNotePath(filePath), [filePath])
  const [pickedNotePath, setPickedNotePath] = useState('')
  const notePath = pickedNotePath || defaultNotePath
  const isDefaultNote = !pickedNotePath || pickedNotePath === defaultNotePath
  const [noteLoading, setNoteLoading] = useState(true)
  const [noteExists, setNoteExists] = useState(false)
  const [noteContent, setNoteContent] = useState('')
  const [noteSaved, setNoteSaved] = useState('')
  const [noteSaveState, setNoteSaveState] = useState('saved')
  const [notePickerOpen, setNotePickerOpen] = useState(false)
  const [noteQuery, setNoteQuery] = useState('')
  const [noteActive, setNoteActive] = useState(0)

  const mdFiles = useMemo(
    () =>
      (files || [])
        .filter((file) => kindOfPath(file.path) === 'md')
        .map((file) => ({
          path: file.path,
          name: file.name || baseName(file.path),
          rel: file.rel || baseName(file.path),
        }))
        .sort((a, b) => a.rel.localeCompare(b.rel, 'zh-Hans-CN')),
    [files],
  )
  const pickerResults = useMemo(() => {
    const q = noteQuery.trim().toLowerCase()
    const list = q
      ? mdFiles.filter((file) => file.rel.toLowerCase().includes(q) || file.name.toLowerCase().includes(q))
      : mdFiles
    return list.slice(0, 200)
  }, [mdFiles, noteQuery])

  useEffect(() => {
    annotationsRef.current = annotations
  }, [annotations])

  noteRef.current = { path: notePath, content: noteContent, saved: noteSaved, exists: noteExists }

  /* 把当前笔记还没落盘的内容立刻写掉（切换笔记 / 关闭 PDF / 卸载时用） */
  const flushNote = useCallback(() => {
    const cur = noteRef.current
    if (!api || !cur.exists || !cur.path || cur.content === cur.saved) return
    cur.saved = cur.content
    api.writeFile(cur.path, cur.content).catch(() => {})
  }, [api])

  /* ---------------- 打开文件 ---------------- */
  useEffect(() => {
    let alive = true
    let loadingTask = null
    setLoading(true)
    setError(null)
    setDoc(null)
    setNumPages(0)
    setAnnotations([])
    setAnnotationsReady(false)
    setPending(null)
    setEditing(null)
    setLastSelection(null)
    setSideTab('marks')
    setPickedNotePath('')
    setNotePickerOpen(false)
    setNoteQuery('')
    setEmbedState({ status: 'idle', message: '' })
    setVisible(new Set())
    pageRangesRef.current.clear()
    pageTextCacheRef.current.clear()
    quadsTriedRef.current.clear()
    lastEmbeddedRef.current = ''
    embedErrorRef.current = ''

    ;(async () => {
      if (!api) throw new Error('当前环境不支持打开 PDF')
      ensurePdfWorker()
      const bytes = await api.pdf.readFile(filePath)
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
      loadingTask = pdfjsLib.getDocument({
        data,
        cMapUrl: assetBaseUrl('cmaps'),
        cMapPacked: true,
        standardFontDataUrl: assetBaseUrl('standard_fonts'),
      })
      const pdf = await loadingTask.promise
      if (!alive) {
        pdf.destroy()
        return
      }
      const first = await pdf.getPage(1)
      const vp = first.getViewport({ scale: 1 })
      setPageSize({ width: vp.width, height: vp.height })
      setDoc(pdf)
      setNumPages(pdf.numPages)
      setLoading(false)
      try {
        const list = dedupeAnnotations(await api.pdf.getAnnotations(filePath))
        if (alive) {
          // 打开时磁盘上的 PDF 已经带着上次写入的批注，不需要立刻重写
          lastEmbeddedRef.current = annotationSnapshot(list)
          setAnnotations(list)
          setAnnotationsReady(true)
        }
      } catch {
        if (alive) {
          lastEmbeddedRef.current = annotationSnapshot([])
          setAnnotationsReady(true)
        }
      }
      if (alive) scrollRef.current?.scrollTo({ top: 0 })
    })().catch((err) => {
      if (!alive) return
      const message = err?.message || String(err)
      setError(/password/i.test(message) ? '这个 PDF 有密码保护，暂时打不开' : message)
      setLoading(false)
    })

    return () => {
      alive = false
      try {
        loadingTask?.destroy()
      } catch {}
    }
  }, [api, filePath])

  /* ---------------- 同目录笔记：读取 / 自动保存 ---------------- */
  useEffect(() => {
    let alive = true
    setNoteLoading(true)
    setNoteExists(false)
    setNoteContent('')
    setNoteSaved('')
    setNoteSaveState('saved')
    if (!api || !notePath) {
      setNoteLoading(false)
      return undefined
    }
    ;(async () => {
      try {
        const res = await api.readFile(notePath)
        if (!alive) return
        setNoteContent(res.content)
        setNoteSaved(res.content)
        setNoteExists(true)
      } catch {
        if (alive) setNoteExists(false)
      } finally {
        if (alive) setNoteLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [api, notePath])

  useEffect(() => {
    if (!api || !noteExists || !notePath) return undefined
    if (noteContent === noteSaved) return undefined
    setNoteSaveState('pending')
    const snapshot = noteContent
    const timer = setTimeout(async () => {
      try {
        setNoteSaveState('saving')
        await api.writeFile(notePath, snapshot)
        setNoteSaved(snapshot)
        setNoteSaveState('saved')
      } catch (err) {
        setNoteSaveState('error')
        onNotify?.(`笔记保存失败：${cleanError(err)}`, 'error')
      }
    }, 800)
    return () => clearTimeout(timer)
  }, [noteContent, noteSaved, noteExists, notePath, api, onNotify])

  /* 切换文件 / 关闭窗口时把还没落盘的笔记写掉 */
  useEffect(() => {
    window.addEventListener('beforeunload', flushNote)
    return () => {
      window.removeEventListener('beforeunload', flushNote)
      flushNote()
    }
  }, [flushNote])

  /* 创建同名笔记；同名笔记已存在时直接打开它 */
  const createNote = useCallback(async () => {
    if (!api || !defaultNotePath) return
    try {
      let md = ''
      let created = false
      try {
        md = (await api.readFile(defaultNotePath)).content
      } catch {
        md = buildPdfNoteTemplate({ title: stripExt(baseName(filePath)), pdfName: baseName(filePath) })
        await api.writeFile(defaultNotePath, md)
        created = true
      }
      flushNote()
      setPickedNotePath('')
      setNoteContent(md)
      setNoteSaved(md)
      setNoteExists(true)
      setNoteLoading(false)
      setNoteSaveState('saved')
      setSideTab('notes')
      if (created) {
        onNotify?.(`已创建笔记「${baseName(defaultNotePath)}」`)
        onNoteCreated?.(defaultNotePath)
      }
    } catch (err) {
      onNotify?.(`创建笔记失败：${cleanError(err)}`, 'error')
    }
  }, [api, defaultNotePath, filePath, flushNote, onNotify, onNoteCreated])

  /* 在面板里切换要打开的 Markdown 笔记（同名笔记 / 库里任意其他 md） */
  const pickNote = useCallback(
    (targetPath) => {
      setNotePickerOpen(false)
      setNoteQuery('')
      if (!targetPath || targetPath === notePath) return
      flushNote()
      setPickedNotePath(targetPath === defaultNotePath ? '' : targetPath)
    },
    [notePath, defaultNotePath, flushNote],
  )

  /* 把当前打开的其他笔记追加到同名笔记末尾（没有同名笔记时先创建） */
  const mergeIntoDefault = useCallback(async () => {
    if (!api || !defaultNotePath || isDefaultNote) return
    try {
      flushNote()
      const source = String(noteRef.current.content ?? noteContent ?? '').trim()
      if (!source) {
        onNotify?.('当前笔记是空的，没有可合并的内容', 'error')
        return
      }
      const srcName = baseName(notePath)
      let base = ''
      try {
        base = (await api.readFile(defaultNotePath)).content
      } catch {
        base = buildPdfNoteTemplate({ title: stripExt(baseName(filePath)), pdfName: baseName(filePath) })
      }
      const head = base.replace(/\s+$/, '')
      const next = `${head}\n\n---\n\n> 合并自 ${srcName}\n\n${source}\n`
      await api.writeFile(defaultNotePath, next)
      setPickedNotePath('')
      setNoteContent(next)
      setNoteSaved(next)
      setNoteExists(true)
      setNoteLoading(false)
      setNoteSaveState('saved')
      setSideTab('notes')
      onNotify?.(`已把「${srcName}」合并到「${baseName(defaultNotePath)}」`)
      onNoteCreated?.(defaultNotePath)
    } catch (err) {
      onNotify?.(`合并失败：${cleanError(err)}`, 'error')
    }
  }, [api, defaultNotePath, isDefaultNote, flushNote, noteContent, notePath, filePath, onNotify, onNoteCreated])

  const openNotePicker = useCallback(() => {
    setNoteQuery('')
    setNoteActive(0)
    setNotePickerOpen(true)
  }, [])

  const onPickerKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setNoteActive((i) => Math.min(i + 1, Math.max(0, pickerResults.length - 1)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setNoteActive((i) => Math.max(i - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const target = pickerResults[noteActive]
      if (target) pickNote(target.path)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setNotePickerOpen(false)
    }
  }

  /* 右侧面板宽度：记住上次拖到的位置 */
  useEffect(() => {
    if (!api?.getConfig) return
    api
      .getConfig()
      .then((cfg) => {
        if (typeof cfg.pdfPanelWidth === 'number') {
          setPanelWidth(Math.min(760, Math.max(280, Math.round(cfg.pdfPanelWidth))))
        }
      })
      .catch(() => {})
  }, [api])

  const startPanelResize = useCallback(
    (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      const startX = event.clientX
      const startW = panelWidth
      document.body.classList.add('is-resizing')
      let finalW = startW
      const onMove = (ev) => {
        finalW = Math.min(760, Math.max(280, Math.round(startW - (ev.clientX - startX))))
        setPanelWidth(finalW)
      }
      const onUp = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        document.body.classList.remove('is-resizing')
        api?.setConfig({ pdfPanelWidth: finalW })
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    },
    [panelWidth, api],
  )

  /* ---------------- 缩放与布局 ---------------- */
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return undefined
    const update = () => setContainerWidth(el.clientWidth)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fitScale = useMemo(() => {
    if (!containerWidth || !pageSize.width) return zoom
    return Math.min(3, Math.max(0.4, (containerWidth - 56) / pageSize.width))
  }, [containerWidth, pageSize.width, zoom])

  const displayScale = fitWidth ? fitScale : zoom
  const pageWidth = Math.floor(pageSize.width * displayScale)
  const pageHeight = Math.floor(pageSize.height * displayScale)

  const zoomBy = useCallback(
    (delta) => {
      setFitWidth(false)
      setZoom((prev) => {
        const base = fitWidth ? fitScale : prev
        return Math.min(3, Math.max(0.4, Math.round((base + delta) * 100) / 100))
      })
    },
    [fitWidth, fitScale],
  )

  /* ---------------- 懒渲染（IntersectionObserver） ---------------- */
  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll || !doc) return undefined
    const io = new IntersectionObserver(
      (entries) => {
        setVisible((prev) => {
          const next = new Set(prev)
          let changed = false
          for (const entry of entries) {
            const n = Number(entry.target.getAttribute('data-page'))
            if (entry.isIntersecting) {
              if (!next.has(n)) {
                next.add(n)
                changed = true
              }
            } else if (next.has(n)) {
              next.delete(n)
              changed = true
            }
          }
          return changed ? next : prev
        })
      },
      { root: scroll, rootMargin: '900px 0px' },
    )
    scroll.querySelectorAll('.pdf-page').forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [doc, numPages])

  /* ---------------- 高亮注册（CSS Custom Highlight API） ---------------- */
  const rebuildHighlights = useCallback(() => {
    if (typeof CSS === 'undefined' || !CSS.highlights) return
    for (const color of HIGHLIGHT_COLORS) {
      const name = `pdf-hl-${color.key}`
      const ranges = []
      for (const data of pageRangesRef.current.values()) {
        const list = data.byColor.get(color.key)
        if (list && list.length) ranges.push(...list)
      }
      if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges))
      else CSS.highlights.delete(name)
    }
  }, [])

  const handleRanges = useCallback(
    (page, data) => {
      if (data) pageRangesRef.current.set(page, data)
      else pageRangesRef.current.delete(page)
      rebuildHighlights()
    },
    [rebuildHighlights],
  )

  useEffect(
    () => () => {
      if (typeof CSS === 'undefined' || !CSS.highlights) return
      for (const color of HIGHLIGHT_COLORS) CSS.highlights.delete(`pdf-hl-${color.key}`)
      CSS.highlights.delete('pdf-hl-flash')
    },
    [],
  )

  /* ---------------- 批注坐标回填（老数据 / 未渲染页面） ---------------- */
  const handleQuads = useCallback((_page, list) => {
    const map = new Map(list)
    setAnnotations((prev) => {
      let changed = false
      const next = prev.map((item) => {
        if (item.quads?.length) return item
        const quads = map.get(item.id)
        if (!quads || !quads.length) return item
        changed = true
        return { ...item, quads }
      })
      return changed ? next : prev
    })
  }, [])

  useEffect(() => {
    if (!doc || !annotationsReady) return undefined
    const missing = annotations.filter((item) => !item.quads?.length && !quadsTriedRef.current.has(item.id))
    if (!missing.length) return undefined
    for (const item of missing) quadsTriedRef.current.add(item.id)
    let alive = true
    ;(async () => {
      const found = []
      const byPage = new Map()
      for (const item of missing) {
        if (!byPage.has(item.page)) byPage.set(item.page, [])
        byPage.get(item.page).push(item)
      }
      for (const [page, items] of byPage) {
        try {
          const pdfPage = await doc.getPage(page)
          const viewport = pdfPage.getViewport({ scale: 1 })
          const content = await pdfPage.getTextContent()
          for (const item of items) {
            const quads = quadsFromTextContent(
              content,
              { width: viewport.width, height: viewport.height },
              item,
            )
            if (quads.length) found.push([item.id, quads])
          }
        } catch {
          /* 这一页取不到文字就算了，等页面渲染后 DOM 兜底 */
        }
      }
      if (alive && found.length) handleQuads(0, found)
    })()
    return () => {
      alive = false
    }
  }, [doc, annotations, annotationsReady, handleQuads])

  /* ---------------- 批注持久化（侧车 + 写入 PDF） ---------------- */
  useEffect(() => {
    if (!doc || !annotationsReady) return undefined
    const timer = setTimeout(() => {
      api?.pdf
        .setAnnotations(filePath, annotations)
        .catch((err) => console.warn('[pdf] 保存批注失败', err))
    }, 250)
    return () => clearTimeout(timer)
  }, [annotations, doc, annotationsReady, filePath, api])

  const performEmbed = useCallback(
    async (snapshot) => {
      if (!api?.pdf?.writeFile) return
      const list = annotationsRef.current
      setEmbedState({ status: 'saving', message: '' })
      try {
        const raw = await api.pdf.readFile(filePath)
        const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw)
        const res = await embedPdfAnnotations(bytes, list)
        if (res.changed) await api.pdf.writeFile(filePath, res.bytes)
        lastEmbeddedRef.current = snapshot
        embedErrorRef.current = ''
        const message = res.skipped ? `${res.skipped} 条批注缺少位置，未写入 PDF` : ''
        setEmbedState({ status: 'saved', message })
      } catch (err) {
        const message = cleanError(err)
        setEmbedState({ status: 'error', message })
        if (embedErrorRef.current !== message) {
          embedErrorRef.current = message
          onNotify?.(`写入 PDF 失败：${message}`, 'error')
        }
      }
    },
    [api, filePath, onNotify],
  )

  const embedSnapshot = useMemo(() => annotationSnapshot(annotations), [annotations])

  useEffect(() => {
    if (!doc || !annotationsReady) return undefined
    if (embedSnapshot === lastEmbeddedRef.current) return undefined
    const timer = setTimeout(() => {
      const snapshot = embedSnapshot
      embedQueueRef.current = embedQueueRef.current
        .then(async () => {
          if (snapshot === lastEmbeddedRef.current) return
          await performEmbed(snapshot)
        })
        .catch(() => {})
    }, 900)
    return () => clearTimeout(timer)
  }, [embedSnapshot, doc, annotationsReady, performEmbed])

  const updateAnnotation = useCallback((id, patch) => {
    setAnnotations((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }, [])

  const removeAnnotation = useCallback((id) => {
    setAnnotations((prev) => prev.filter((item) => item.id !== id))
    setEditing((cur) => (cur?.id === id ? null : cur))
  }, [])

  /* ---------------- 选区划线与点击高亮 ---------------- */
  const handleSelect = useCallback((page, event) => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      setPending(null)
      return
    }
    const range = sel.getRangeAt(0)
    const textDiv = event.currentTarget
    if (!textDiv.contains(range.commonAncestorContainer)) {
      setPending(null)
      return
    }
    const offsets = rangeToOffsets(textDiv, range)
    const quote = extractRangeText(textDiv, range).replace(/\s+/g, ' ').trim()
    if (!offsets || offsets.end - offsets.start < 1 || !quote) {
      setPending(null)
      return
    }
    const rect = range.getBoundingClientRect()
    const pageEl = textDiv.closest('.pdf-page')
    const pageRect = pageEl?.getBoundingClientRect()
    const quads = rectsToQuads(Array.from(range.getClientRects()), pageRect)
    setPending({
      page,
      start: offsets.start,
      end: offsets.end,
      quote,
      quads,
      x: rect.left + rect.width / 2,
      y: rect.top,
    })
    setLastSelection({ text: quote, page })
    setEditing(null)
  }, [])

  const handleHighlightClick = useCallback((page, event) => {
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed) return
    const textDiv = event.currentTarget
    const offset = offsetFromPoint(textDiv, event.clientX, event.clientY)
    if (offset == null) {
      setEditing(null)
      return
    }
    const hit = annotationsRef.current.find(
      (item) => item.page === page && offset >= item.start && offset < item.end,
    )
    if (hit) {
      setEditing({ id: hit.id, x: event.clientX, y: event.clientY })
      setLastSelection({ text: hit.quote, page: hit.page })
    } else {
      setEditing(null)
    }
  }, [])

  const addAnnotation = useCallback(
    (color) => {
      if (!pending) return
      const item = {
        id: uid('ann'),
        page: pending.page,
        start: pending.start,
        end: pending.end,
        quote: pending.quote,
        color,
        note: '',
        createdAt: Date.now(),
        quads: pending.quads || [],
      }
      setAnnotations((prev) => dedupeAnnotations([...prev, item]))
      window.getSelection()?.removeAllRanges()
      setPending(null)
      setPanelOpen(true)
      setSideTab('marks')
    },
    [pending],
  )

  const cancelPending = useCallback(() => {
    window.getSelection()?.removeAllRanges()
    setPending(null)
  }, [])

  const askAiFromSelection = useCallback(
    (mode) => {
      if (!pending) return
      const selection = { text: pending.quote, page: pending.page }
      setLastSelection(selection)
      setPanelOpen(true)
      setSideTab('ai')
      setPending(null)
      window.getSelection()?.removeAllRanges()
      // 面板可能刚被打开才挂载，交给 PdfAiPanel 的 request 属性触发，避免 ref 还没就绪
      setAiRequest({ mode, selection, seq: Date.now() + Math.random() })
    },
    [pending],
  )

  /* ---------------- 关闭弹层的几种方式 ---------------- */
  useEffect(() => {
    if (!editing && !pending) return undefined
    const onDown = (event) => {
      if (editing && popupRef.current && !popupRef.current.contains(event.target)) setEditing(null)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setEditing(null)
        setPending(null)
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [editing, pending])

  /* ---------------- 翻页与跳转 ---------------- */
  const numPagesRef = useRef(0)
  useEffect(() => {
    numPagesRef.current = numPages
  }, [numPages])

  useEffect(() => {
    setPageInput(String(currentPage))
  }, [currentPage])

  const goToPage = useCallback((n) => {
    const target = Math.min(Math.max(1, Math.floor(n) || 1), numPagesRef.current || 1)
    const el = scrollRef.current?.querySelector(`.pdf-page[data-page="${target}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'start', behavior: 'smooth' })
    setCurrentPage(target)
  }, [])

  const onScroll = useCallback(() => {
    if (scrollRaf.current) return
    scrollRaf.current = requestAnimationFrame(() => {
      scrollRaf.current = 0
      const scroll = scrollRef.current
      if (!scroll) return
      const probe = scroll.getBoundingClientRect().top + 140
      const pages = scroll.querySelectorAll('.pdf-page')
      let current = 1
      for (const el of pages) {
        if (el.getBoundingClientRect().top <= probe) current = Number(el.getAttribute('data-page'))
        else break
      }
      setCurrentPage((prev) => (prev === current ? prev : current))
    })
  }, [])

  const flashAnnotation = useCallback((item) => {
    if (typeof CSS === 'undefined' || !CSS.highlights) return
    const data = pageRangesRef.current.get(item.page)
    const range = data?.byId?.get(item.id)
    if (!range) return
    CSS.highlights.set('pdf-hl-flash', new Highlight(range))
    if (flashTimer.current) clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => {
      CSS.highlights.delete('pdf-hl-flash')
    }, 1400)
  }, [])

  const jumpToAnnotation = useCallback(
    (item) => {
      goToPage(item.page)
      setTimeout(() => flashAnnotation(item), 450)
      setTimeout(() => flashAnnotation(item), 1300)
    },
    [goToPage, flashAnnotation],
  )

  /* ---------------- AI 读取当前页文字 ---------------- */
  const getPageText = useCallback(
    async (pageNumber) => {
      const n = Math.max(1, Math.floor(Number(pageNumber) || 1))
      const cache = pageTextCacheRef.current
      if (cache.has(n)) return cache.get(n)
      if (!doc) return ''
      try {
        const page = await doc.getPage(n)
        const content = await page.getTextContent()
        const text = content.items
          .map((item) => item.str || '')
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
        cache.set(n, text)
        return text
      } catch {
        return ''
      }
    },
    [doc],
  )

  /* ---------------- 导出为 Markdown 笔记 ---------------- */
  const exportNotes = useCallback(async () => {
    if (!api || !annotations.length) return
    try {
      const stem = stripExt(baseName(filePath))
      const md = buildExportMarkdown({
        title: stem,
        relPath: relPath || baseName(filePath),
        annotations,
        exportedAt: Date.now(),
      })
      const dir = dirOf(filePath)
      let target = ''
      for (let i = 0; i < 50; i++) {
        const name = i === 0 ? `${stem}.读书笔记.md` : `${stem}.读书笔记 (${i + 1}).md`
        const full = joinPath(dir, name)
        let exists = false
        try {
          await api.readFile(full)
          exists = true
        } catch {
          exists = false
        }
        if (!exists) {
          target = full
          break
        }
      }
      if (!target) throw new Error('同名的读书笔记太多了')
      await api.writeFile(target, md)
      const name = baseName(target)
      onNotify?.(`已导出到「${name}」`)
      onOpenNote?.(target)
    } catch (err) {
      onNotify?.(`导出失败：${err.message}`, 'error')
    }
  }, [api, annotations, filePath, relPath, onNotify, onOpenNote])

  const editingAnn = useMemo(
    () => (editing ? annotations.find((item) => item.id === editing.id) || null : null),
    [editing, annotations],
  )

  // 按页分组，避免每次父组件渲染都给每页传一个新数组、触发无谓的 Range 重算
  const annotationsByPage = useMemo(() => {
    const map = new Map()
    for (const item of annotations) {
      if (!map.has(item.page)) map.set(item.page, [])
      map.get(item.page).push(item)
    }
    return map
  }, [annotations])
  const emptyList = useMemo(() => [], [])

  const clampX = (x, halfWidth) => {
    const width = typeof window !== 'undefined' ? window.innerWidth : 1200
    return Math.min(Math.max(halfWidth + 8, x), width - halfWidth - 8)
  }

  return (
    <div className="pdf-view" ref={rootRef}>
      <div className="pdf-toolbar">
        <div className="pdf-tb-group">
          <button className="btn ghost tiny" title="上一页" onClick={() => goToPage(currentPage - 1)}>
            ‹
          </button>
          <input
            className="pdf-page-input"
            value={pageInput}
            onChange={(event) => setPageInput(event.target.value.replace(/[^\d]/g, ''))}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                goToPage(Number(pageInput))
                event.currentTarget.blur()
              }
            }}
            onBlur={() => setPageInput(String(currentPage))}
            aria-label="页码"
          />
          <span className="pdf-page-total">/ {numPages || '—'}</span>
          <button className="btn ghost tiny" title="下一页" onClick={() => goToPage(currentPage + 1)}>
            ›
          </button>
        </div>
        <div className="pdf-tb-title" title={filePath}>
          {baseName(filePath)}
        </div>
        <div className="pdf-tb-group">
          {embedState.status !== 'idle' ? (
            <span
              className={`pdf-embed-state is-${embedState.status}`}
              title={
                embedState.message ||
                (embedState.status === 'saving'
                  ? '正在把划线写入 PDF 文件…'
                  : '划线已写入 PDF 文件，用其他阅读器也能看到')
              }
            >
              {embedState.status === 'saving'
                ? '写入 PDF…'
                : embedState.status === 'saved'
                  ? embedState.message || '已写入 PDF'
                  : 'PDF 写入失败'}
            </span>
          ) : null}
          <button className="btn ghost tiny" title="缩小" onClick={() => zoomBy(-0.1)}>
            −
          </button>
          <span className="pdf-zoom">{Math.round(displayScale * 100)}%</span>
          <button className="btn ghost tiny" title="放大" onClick={() => zoomBy(0.1)}>
            ＋
          </button>
          <button
            className={`btn ghost tiny${fitWidth ? ' is-on' : ''}`}
            title="页面宽度适应窗口"
            onClick={() => setFitWidth(true)}
          >
            适合宽度
          </button>
          <button
            className={`btn ghost tiny${panelOpen ? ' is-on' : ''}`}
            title="显示 / 隐藏右侧面板（划线 · 笔记 · AI）"
            onClick={() => setPanelOpen(!panelOpen)}
          >
            面板 {annotations.length}
          </button>
        </div>
      </div>

      <div className="pdf-body">
        <div className="pdf-scroll" ref={scrollRef} onScroll={onScroll}>
          {doc
            ? Array.from({ length: numPages }, (_, index) => {
                const pageNumber = index + 1
                return (
                  <PdfPage
                    key={pageNumber}
                    doc={doc}
                    pageNumber={pageNumber}
                    scale={displayScale}
                    width={pageWidth}
                    height={pageHeight}
                    shouldRender={visible.has(pageNumber)}
                    annotations={annotationsByPage.get(pageNumber) || emptyList}
                    onRanges={handleRanges}
                    onQuads={handleQuads}
                    onSelect={handleSelect}
                    onHighlightClick={handleHighlightClick}
                  />
                )
              })
            : null}
          {loading ? <div className="pdf-overlay">正在打开 PDF…</div> : null}
          {error ? (
            <div className="pdf-overlay is-error">
              <div>打不开这个 PDF</div>
              <div className="pdf-error-text">{error}</div>
            </div>
          ) : null}
        </div>

        {panelOpen ? (
          <>
            <div
              className="pdf-resizer"
              role="separator"
              aria-orientation="vertical"
              title="拖动调整右侧面板宽度"
              onMouseDown={startPanelResize}
            />
            <aside className="pdf-notes" style={{ width: panelWidth, minWidth: panelWidth }}>
              <div className="pdf-side-tabs">
                <button
                  className={`pdf-side-tab${sideTab === 'marks' ? ' active' : ''}`}
                  onClick={() => setSideTab('marks')}
                >
                  划线 <b>{annotations.length}</b>
                </button>
                <button
                  className={`pdf-side-tab${sideTab === 'notes' ? ' active' : ''}`}
                  onClick={() => setSideTab('notes')}
                >
                  笔记
                </button>
                <button
                  className={`pdf-side-tab${sideTab === 'ai' ? ' active' : ''}`}
                  onClick={() => setSideTab('ai')}
                >
                  AI
                </button>
                <span style={{ flex: 1 }} />
                <button className="btn icon tiny" title="收起面板" onClick={() => setPanelOpen(false)}>
                  ✕
                </button>
              </div>

              <div className="pdf-side-body">
                {/* ---------------- 划线笔记 ---------------- */}
                <div className="pdf-pane" style={{ display: sideTab === 'marks' ? 'flex' : 'none' }}>
                  <div className="pdf-notes-head">
                    <span>
                      划线笔记 <b>{annotations.length}</b>
                    </span>
                    <div className="pdf-notes-head-actions">
                      <button
                        className="btn ghost tiny"
                        disabled={!annotations.length}
                        onClick={exportNotes}
                        title="把当前所有划线生成一篇 Markdown 笔记"
                      >
                        导出为笔记
                      </button>
                    </div>
                  </div>
                  <div className="pdf-notes-list">
                    {annotations.length === 0 ? (
                      <div className="pdf-notes-empty">
                        在页面上选中文字，点弹出的颜色即可划线；
                        <br />
                        点划过的文字可以写笔记、改颜色或删除。
                        <br />
                        划线会自动写进 PDF 文件，换阅读器也能看到。
                      </div>
                    ) : (
                      groupByPage(annotations).map(([page, items]) => (
                        <div key={page} className="pdf-notes-group">
                          <div className="pdf-notes-page">第 {page} 页</div>
                          {items.map((item) => (
                            <div
                              key={item.id}
                              className={`pdf-note-item${editing?.id === item.id ? ' is-active' : ''}`}
                              onClick={() => jumpToAnnotation(item)}
                            >
                              <div className={`pdf-note-quote pdf-bar-${item.color}`}>{item.quote}</div>
                              <textarea
                                className="pdf-note-input"
                                placeholder="点这里写笔记…"
                                value={item.note}
                                rows={item.note ? Math.min(6, Math.max(2, Math.ceil(item.note.length / 26))) : 1}
                                onClick={(event) => event.stopPropagation()}
                                onChange={(event) => updateAnnotation(item.id, { note: event.target.value })}
                              />
                              <div className="pdf-note-foot">
                                <span>{formatTime(item.createdAt)}</span>
                                <button
                                  className="btn ghost tiny"
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    removeAnnotation(item.id)
                                  }}
                                >
                                  删除
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* ---------------- 同目录 Markdown 笔记 ---------------- */}
                <div className="pdf-pane" style={{ display: sideTab === 'notes' ? 'flex' : 'none' }}>
                  {sideTab !== 'notes' ? null : noteLoading ? (
                    <div className="pdf-notes-empty">正在检查笔记…</div>
                  ) : !noteExists ? (
                    isDefaultNote ? (
                      <div className="pdf-note-empty">
                        <div className="pdf-note-empty-title">还没有这篇 PDF 的笔记</div>
                        <p>
                          在同目录创建 <code>{baseName(defaultNotePath)}</code>
                          ，一边看 PDF 一边记录要点、公式和推导。
                        </p>
                        <button className="btn primary" onClick={createNote}>
                          创建笔记
                        </button>
                        <button className="btn ghost" onClick={openNotePicker}>
                          打开其他 Markdown 笔记
                        </button>
                        <div className="pdf-note-empty-path" title={defaultNotePath}>
                          {defaultNotePath}
                        </div>
                      </div>
                    ) : (
                      <div className="pdf-note-empty">
                        <div className="pdf-note-empty-title">打不开这篇笔记</div>
                        <p>
                          <code>{baseName(notePath)}</code> 可能已被移动或删除。
                        </p>
                        <button className="btn primary" onClick={() => pickNote(defaultNotePath)}>
                          回到同名笔记
                        </button>
                        <button className="btn ghost" onClick={openNotePicker}>
                          打开其他笔记
                        </button>
                      </div>
                    )
                  ) : (
                    <div className="pdf-note-editor">
                      <div className="pdf-note-editor-head">
                        <span className="pdf-note-file" title={notePath}>
                          {baseName(notePath)}
                        </span>
                        {!isDefaultNote ? (
                          <span className="pdf-note-tag" title="当前打开的不是这篇 PDF 的同名笔记">
                            其他笔记
                          </span>
                        ) : null}
                        <span
                          className={`pdf-note-state${noteSaveState === 'error' ? ' error' : ''}`}
                        >
                          {noteSaveState === 'saving'
                            ? '保存中…'
                            : noteSaveState === 'pending'
                              ? '待保存'
                              : noteSaveState === 'error'
                                ? '保存失败'
                                : '已保存'}
                        </span>
                        <span style={{ flex: 1 }} />
                        <button
                          className="btn ghost tiny"
                          onClick={openNotePicker}
                          title="打开笔记库里的其他 Markdown 笔记"
                        >
                          切换笔记
                        </button>
                        <button
                          className="btn ghost tiny"
                          onClick={() => onOpenNote?.(notePath)}
                          title="在主编辑器里打开这篇笔记"
                        >
                          主编辑器打开
                        </button>
                      </div>
                      {!isDefaultNote ? (
                        <div className="pdf-note-subbar">
                          <span className="pdf-note-subbar-text" title={defaultNotePath}>
                            同名笔记：{baseName(defaultNotePath)}
                          </span>
                          <span style={{ flex: 1 }} />
                          <button
                            className="btn ghost tiny"
                            onClick={() => pickNote(defaultNotePath)}
                            title="切回这篇 PDF 的同名笔记"
                          >
                            回到同名笔记
                          </button>
                          <button
                            className="btn ghost tiny"
                            onClick={mergeIntoDefault}
                            title={`把当前笔记的内容追加到「${baseName(defaultNotePath)}」`}
                          >
                            合并到同名笔记
                          </button>
                        </div>
                      ) : null}
                      <div className="pdf-note-editor-host">
                        <EditorPane
                          key={notePath}
                          filePath={notePath}
                          content={noteContent}
                          mode="wysiwyg"
                          fontSize={15}
                          onChange={setNoteContent}
                          onOutline={() => {}}
                          onSelection={() => {}}
                          onOpenLink={onOpenLink}
                          onOpenTag={onOpenTag}
                          onOpenExternal={(url) => api?.openExternal(url)}
                          resolveLink={resolveLink}
                          onMenu={onEditorMenu}
                          onNotify={onNotify}
                          onOpenImageSettings={onOpenImageSettings}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* ---------------- AI 对话 ---------------- */}
                <div className="pdf-pane" style={{ display: sideTab === 'ai' ? 'flex' : 'none' }}>
                  <PdfAiPanel
                    key={sessionKey || 'ai'}
                    ref={aiRef}
                    session={session}
                    onEnsureSession={onEnsureSession}
                    onUpdateSession={onUpdateSession}
                    onNewSession={onNewSession}
                    settings={aiSettings}
                    selection={lastSelection}
                    currentPage={currentPage}
                    totalPages={numPages}
                    fileName={baseName(filePath)}
                    getPageText={getPageText}
                    request={aiRequest}
                    onRequestConsumed={() => setAiRequest(null)}
                    onOpenSettings={onOpenAiSettings}
                    onOpenExternal={(url) => api?.openExternal(url)}
                    onNotify={onNotify}
                  />
                </div>
              </div>
            </aside>
          </>
        ) : null}
      </div>

      {pending ? (
        <div
          className="pdf-selbar"
          style={{ left: clampX(pending.x, 200), top: Math.max(8, pending.y - 16) }}
          onMouseDown={(event) => event.preventDefault()}
        >
          <span>划线</span>
          {HIGHLIGHT_COLORS.map((color) => (
            <button
              key={color.key}
              className={`pdf-color pdf-color-${color.key}`}
              title={`${color.label}色`}
              onClick={() => addAnnotation(color.key)}
            />
          ))}
          <span className="pdf-selbar-sep" />
          {['explain', 'translate', 'guide'].map((mode) => (
            <button
              key={mode}
              className={`pdf-selbar-act${mode === 'guide' ? ' is-guide' : ''}`}
              title={PDF_AI_MODES[mode].hint}
              onClick={() => askAiFromSelection(mode)}
            >
              {PDF_AI_MODES[mode].label}
            </button>
          ))}
          <button className="btn ghost tiny" onClick={cancelPending}>
            取消
          </button>
        </div>
      ) : null}

      {editingAnn ? (
        <div
          className="pdf-popup"
          ref={popupRef}
          style={{
            left: Math.min(Math.max(160, editing.x), (window.innerWidth || 1200) - 160),
            top: Math.min(Math.max(180, editing.y + 14), (window.innerHeight || 800) - 60),
          }}
        >
          <div className="pdf-popup-quote">“{editingAnn.quote}”</div>
          <div className="pdf-popup-colors">
            {HIGHLIGHT_COLORS.map((color) => (
              <button
                key={color.key}
                className={`pdf-color pdf-color-${color.key}${editingAnn.color === color.key ? ' is-active' : ''}`}
                title={`改为${color.label}色`}
                onClick={() => updateAnnotation(editingAnn.id, { color: color.key })}
              />
            ))}
            <span style={{ flex: 1 }} />
            <button className="btn ghost tiny" onClick={() => removeAnnotation(editingAnn.id)}>
              删除划线
            </button>
          </div>
          <textarea
            autoFocus
            className="pdf-popup-note"
            placeholder="写点笔记…（自动保存）"
            value={editingAnn.note}
            onChange={(event) => updateAnnotation(editingAnn.id, { note: event.target.value })}
          />
        </div>
      ) : null}

      {notePickerOpen ? (
        <div className="overlay" onMouseDown={() => setNotePickerOpen(false)}>
          <div className="modal pdf-note-picker" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-input-row">
              <input
                autoFocus
                value={noteQuery}
                placeholder="搜索并打开笔记库里的 Markdown 笔记…"
                onChange={(event) => {
                  setNoteQuery(event.target.value)
                  setNoteActive(0)
                }}
                onKeyDown={onPickerKeyDown}
              />
            </div>
            <div className="modal-list">
              {pickerResults.length ? (
                pickerResults.map((file, index) => (
                  <div
                    key={file.path}
                    className={`modal-item${index === noteActive ? ' is-selected' : ''}`}
                    onMouseEnter={() => setNoteActive(index)}
                    onClick={() => pickNote(file.path)}
                  >
                    <span className="pdf-note-picker-name">{file.name}</span>
                    {file.path === notePath ? <span className="pdf-note-picker-cur">当前</span> : null}
                    <span className="rel">{file.rel}</span>
                  </div>
                ))
              ) : (
                <div className="modal-empty">
                  {mdFiles.length ? '没有匹配的笔记' : '笔记库里还没有 Markdown 笔记'}
                </div>
              )}
            </div>
            <div className="modal-foot">
              <span>↑↓ 选择</span>
              <span>↵ 打开</span>
              <span>Esc 关闭</span>
              {mdFiles.length > 200 && !noteQuery.trim() ? (
                <span>仅显示前 200 篇，输入关键词缩小范围</span>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
