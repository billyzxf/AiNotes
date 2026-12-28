import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { EditorView } from '@codemirror/view'
import {
  codeWrapCompartment,
  codeWrapExtensions,
  createCodeState,
  createState,
  extractOutline,
  fontCompartment,
  modeCompartment,
  modeExtensions,
} from '../editor/cm.js'
import { setAssetBase } from '../editor/widgets.js'
import { readAnchors, setAnchorsEffect } from '../editor/anchors.js'
import { setLinkHandlers, setLinkResolver, refreshLinksEffect } from '../editor/links.js'
import { setHtmlLinkHandler } from '../editor/html.js'
import { deactivateActiveTableCell } from '../editor/widgets.js'
import { cmdImage, contextSelectionSpec } from '../editor/commands.js'
import { buildCodeMenu, buildEditorMenu, buildImageMenu, buildTableMenu, pickImageFromEditor } from '../editor/contextMenus.jsx'
import { pickClipboardImage, clipboardImagePayload } from '../lib/imagePaste.js'
import { hashText } from '../ai/proposals.js'

const nativeApi = typeof window !== 'undefined' ? window.native : undefined

function cleanError(err) {
  const message = err?.message || String(err || '操作失败')
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
}

function dirname(p) {
  if (!p) return ''
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return idx > 0 ? p.slice(0, idx) : ''
}

/** 取图片在 Markdown 里的原始地址（相对路径 / 绝对路径 / URL），优先用渲染时记下的 data-src */
function rawImageSrc(img) {
  const saved = img.dataset?.src
  if (saved) return saved
  const current = img.getAttribute('src') || ''
  if (/^ainotes:\/\//i.test(current)) {
    try {
      return new URL(current).searchParams.get('p') || current
    } catch {
      return current
    }
  }
  return current
}

const EditorPane = forwardRef(function EditorPane(
  {
    filePath,
    content,
    mode,
    variant = 'markdown',
    lang = '',
    fontSize,
    wrap = false,
    onChange,
    onCursor,
    onOutline,
    onSelection,
    onOpenLink,
    onOpenTag,
    onOpenMdLink,
    onOpenExternal,
    resolveLink,
    onMenu,
    onNotify,
    onOpenImageSettings,
    onZoomWheel,
  },
  ref,
) {
  const hostRef = useRef(null)
  const viewRef = useRef(null)
  const cbs = useRef({})
  cbs.current = {
    onChange,
    onCursor,
    onOutline,
    onSelection,
    onOpenLink,
    onOpenTag,
    onOpenMdLink,
    onOpenExternal,
    resolveLink,
    onMenu,
    onNotify,
    onOpenImageSettings,
    onZoomWheel,
  }

  const notify = (message, type) => cbs.current.onNotify?.(message, type)

  const handlers = () => ({
    onChange: (text) => cbs.current.onChange?.(text),
    onCursor: (pos) => cbs.current.onCursor?.(pos),
    onOutline: (items) => cbs.current.onOutline?.(items),
    onSelection: (sel) => cbs.current.onSelection?.(sel),
    onPickImage: () => pickImageFromEditor(viewRef.current, filePath, notify),
  })

  useEffect(() => {
    const isCode = variant === 'code'
    if (!isCode) {
      setAssetBase(dirname(filePath))
      setLinkHandlers({
        onOpenLink: (target) => cbs.current.onOpenLink?.(target),
        onOpenTag: (tag) => cbs.current.onOpenTag?.(tag),
        onOpenMdLink: (href) => cbs.current.onOpenMdLink?.(href),
      })
      setLinkResolver((target) => cbs.current.resolveLink?.(target) || null)
      setHtmlLinkHandler((url) => {
        if (cbs.current.onOpenMdLink) cbs.current.onOpenMdLink(url)
        else cbs.current.onOpenExternal?.(url)
      })
    }

    const view = new EditorView({
      state: isCode
        ? createCodeState(content ?? '', {
            lang,
            fontSize,
            wrap,
            onChange: (text) => cbs.current.onChange?.(text),
            onCursor: (pos) => cbs.current.onCursor?.(pos),
            onSelection: (sel) => cbs.current.onSelection?.(sel),
          })
        : createState(content ?? '', {
            mode,
            fontSize,
            ...handlers(),
          }),
      parent: hostRef.current,
    })
    viewRef.current = view
    if (!isCode) cbs.current.onOutline?.(extractOutline(view.state.doc))
    view.focus()

    /* 正文与图片的右键菜单：直接监听 contentDOM，这样渲染成 widget 的图片/HTML 块也能收到 */
    const onContextMenu = (event) => {
      const target = event.target instanceof Element ? event.target : null
      const dom = view.contentDOM

      if (variant === 'code') {
        event.preventDefault()
        event.stopPropagation()
        view.focus()
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (typeof pos === 'number') {
          const spec = contextSelectionSpec(view.state, pos)
          if (spec?.selection) view.dispatch({ selection: spec.selection })
        }
        const items = buildCodeMenu(view, { notify })
        cbs.current.onMenu?.({ x: event.clientX, y: event.clientY, items })
        return
      }

      const img = target?.closest('img')
      if (img && dom.contains(img)) {
        const src = rawImageSrc(img)
        if (src) {
          event.preventDefault()
          event.stopPropagation()
          const items = buildImageMenu({
            src,
            alt: img.dataset.alt || img.getAttribute('alt') || '',
            notePath: filePath,
            notify,
          })
          cbs.current.onMenu?.({ x: event.clientX, y: event.clientY, items })
          return
        }
      }

      const tableCell = target?.closest('.cm-wys-table td, .cm-wys-table th')
      if (tableCell && dom.contains(tableCell)) {
        event.preventDefault()
        event.stopPropagation()
        const wrap = tableCell.closest('.cm-wys-table')
        deactivateActiveTableCell(wrap)
        wrap.querySelectorAll('.is-context').forEach((el) => el.classList.remove('is-context'))
        tableCell.classList.add('is-context')
        setTimeout(() => tableCell.classList.remove('is-context'), 4000)
        const rowIndex = Number(tableCell.dataset.row || 0)
        const colIndex = Number(tableCell.dataset.col || 0)
        const items = buildTableMenu(view, { wrap, rowIndex, colIndex, notify })
        cbs.current.onMenu?.({ x: event.clientX, y: event.clientY, items })
        return
      }

      event.preventDefault()
      event.stopPropagation()
      view.focus()
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
      if (typeof pos === 'number') {
        const spec = contextSelectionSpec(view.state, pos)
        if (spec?.selection) view.dispatch({ selection: spec.selection })
      }
      const items = buildEditorMenu(view, {
        filePath,
        notify,
        onOpenImageSettings: () => cbs.current.onOpenImageSettings?.(),
      })
      cbs.current.onMenu?.({ x: event.clientX, y: event.clientY, items })
    }
    view.contentDOM.addEventListener('contextmenu', onContextMenu)

    /* 粘贴图片（Ctrl+V）：剪贴板里有图片就存进配置的目录并在光标处插入 Markdown。
       挂在 host（contentDOM 的父节点）的捕获阶段，先于 CodeMirror 自己的 paste 处理，
       避免截图同时带文件名文本时被当成文本插进来。 */
    const host = hostRef.current
    const onPaste = (event) => {
      const picked = pickClipboardImage(event.clipboardData)
      if (!picked) return
      // file.arrayBuffer() 必须在事件回调同步阶段启动，事件结束后 clipboardData 会失效
      const bufferPromise =
        picked.kind === 'file' && typeof picked.file?.arrayBuffer === 'function'
          ? picked.file.arrayBuffer()
          : null
      event.preventDefault()
      event.stopPropagation()
      ;(async () => {
        try {
          const payload = await clipboardImagePayload(picked, bufferPromise)
          if (!payload) throw new Error('剪贴板里的图片无法读取')
          if (!nativeApi?.image?.savePasted) throw new Error('当前环境不支持保存图片')
          const saved = await nativeApi.image.savePasted({
            notePath: filePath,
            bytes: payload.bytes,
            mime: payload.mime,
            name: payload.name,
          })
          if (!saved?.rel) throw new Error('图片保存失败')
          cmdImage(view, { alt: saved.name || '图片', rel: saved.rel })
          notify(`已粘贴图片 ${saved.rel}`)
        } catch (err) {
          notify(cleanError(err), 'error')
        }
      })()
    }
    if (!isCode) host?.addEventListener('paste', onPaste, true)

    /* 代码页：Ctrl + 鼠标滚轮缩放字号（向上放大、向下缩小）。
       用 passive:false 才能 preventDefault 掉浏览器/应用的默认页面缩放。 */
    const onWheel = (event) => {
      if (variant !== 'code' || !event.ctrlKey) return
      event.preventDefault()
      const dir = event.deltaY < 0 ? 1 : -1
      cbs.current.onZoomWheel?.(dir)
    }
    host?.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      view.contentDOM.removeEventListener('contextmenu', onContextMenu)
      host?.removeEventListener('paste', onPaste, true)
      host?.removeEventListener('wheel', onWheel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (variant === 'code') return
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: modeCompartment.reconfigure(modeExtensions(mode, handlers())) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, variant])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: fontCompartment.reconfigure(EditorView.theme({ '&': { fontSize: `${fontSize}px` } })),
    })
  }, [fontSize])

  /* 代码页「适合宽度」：开/关自动换行 */
  useEffect(() => {
    if (variant !== 'code') return
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: codeWrapCompartment.reconfigure(codeWrapExtensions(wrap)) })
  }, [wrap, variant])

  /* 解析器换了（库索引扫完了 / 新建了笔记）就重算一次双链装饰，
     否则「已存在 / 未创建」的样式会一直停在首次渲染时的状态。 */
  useEffect(() => {
    if (variant === 'code') return
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: refreshLinksEffect.of(null) })
  }, [resolveLink, variant])

  useImperativeHandle(
    ref,
    () => ({
      goTo(pos) {
        const view = viewRef.current
        if (!view) return
        const target = Math.max(0, Math.min(pos, view.state.doc.length))
        view.dispatch({
          selection: { anchor: target },
          effects: EditorView.scrollIntoView(target, { y: 'center' }),
        })
        view.focus()
      },
      goToLine(lineNumber) {
        const view = viewRef.current
        if (!view) return
        const total = view.state.doc.lines
        const line = view.state.doc.line(Math.min(Math.max(1, lineNumber), total))
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
        })
        view.focus()
      },
      insertAtCursor(text) {
        const view = viewRef.current
        if (!view) return
        const { from, to } = view.state.selection.main
        view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } })
        view.focus()
      },
      replaceRange(from, to, text) {
        const view = viewRef.current
        if (!view) return
        const max = view.state.doc.length
        const start = Math.max(0, Math.min(from, max))
        const end = Math.max(start, Math.min(to, max))
        view.dispatch({ changes: { from: start, to: end, insert: text } })
      },
      focus() {
        viewRef.current?.focus()
      },
      getDoc() {
        return viewRef.current?.state.doc.toString() ?? ''
      },

      /* ---------------- AI 伴读用 ---------------- */
      getSelection() {
        const view = viewRef.current
        if (!view) return { from: 0, to: 0, text: '' }
        const { from, to } = view.state.selection.main
        return { from, to, text: view.state.doc.sliceString(from, to) }
      },
      getCursor() {
        const view = viewRef.current
        return view ? view.state.selection.main.head : 0
      },

      /* ---------------- 提案锚点 ---------------- */
      setAnchors(list) {
        const view = viewRef.current
        if (!view) return
        view.dispatch({ effects: setAnchorsEffect.of(list.map((item) => ({ ...item }))) })
      },
      getAnchors() {
        const view = viewRef.current
        return view ? readAnchors(view.state) : []
      },
      /**
       * 接受一条提案：先把锚点区间里的当前文字和提案记录的原文哈希比一次，
       * 不一致就拒绝并返回 conflict —— 用户在这期间改过这段文字。
       */
      applyProposal(id, { originalHash, newText }) {
        const view = viewRef.current
        if (!view) return { ok: false, reason: 'no-editor' }
        const anchors = readAnchors(view.state)
        const anchor = anchors.find((item) => item.id === id)
        if (!anchor) return { ok: false, reason: 'anchor-missing' }
        const current = view.state.doc.sliceString(anchor.from, anchor.to)
        if (hashText(current) !== originalHash) {
          return { ok: false, reason: 'conflict', current }
        }
        view.dispatch({
          changes: { from: anchor.from, to: anchor.to, insert: newText },
          effects: setAnchorsEffect.of(anchors.filter((item) => item.id !== id)),
        })
        return { ok: true }
      },
      dropAnchor(id) {
        const view = viewRef.current
        if (!view) return
        const anchors = readAnchors(view.state)
        view.dispatch({ effects: setAnchorsEffect.of(anchors.filter((item) => item.id !== id)) })
      },
      revealAnchor(id) {
        const view = viewRef.current
        if (!view) return false
        const anchor = readAnchors(view.state).find((item) => item.id === id)
        if (!anchor) return false
        view.dispatch({
          selection: { anchor: anchor.from, head: anchor.to },
          effects: EditorView.scrollIntoView(anchor.from, { y: 'center' }),
        })
        view.focus()
        return true
      },
    }),
    [],
  )

  return <div id="editor-host" ref={hostRef} />
})

export default EditorPane
