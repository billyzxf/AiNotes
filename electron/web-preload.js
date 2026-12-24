/* 网页内注入的 preload（运行在隔离世界，不影响页面脚本）：
   1. 监听选区，在选中文字上方浮出「问 AI / 解释 / 翻译」小工具条（Shadow DOM，样式隔离）；
   2. 把选区文字同步给主窗口的右侧 AI 面板；
   3. 拦截 Ctrl+滚轮，发给主进程做网页缩放。 */

const { ipcRenderer } = require('electron')

if (window.top === window) {
  let lastText = ''
  let mouseDown = false
  let toolbarHost = null
  let shadow = null
  let toolbar = null
  let hideTimer = null
  let reportTimer = null

  function ensureToolbar() {
    if (toolbarHost && document.documentElement.contains(toolbarHost)) return
    toolbarHost = document.createElement('div')
    toolbarHost.id = 'ainotes-web-toolbar-host'
    toolbarHost.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;'
    shadow = toolbarHost.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = `
      .bar { position: fixed; display: none; align-items: center; gap: 2px; padding: 4px;
        border-radius: 10px; background: #1f2937; color: #fff; font: 12px/1.4 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
        box-shadow: 0 6px 20px rgba(0,0,0,.24); pointer-events: auto; user-select: none; white-space: nowrap; }
      .bar button { appearance: none; border: 0; background: transparent; color: #e5e7eb; font: inherit;
        padding: 4px 8px; border-radius: 6px; cursor: pointer; }
      .bar button:hover { background: rgba(255,255,255,.14); color: #fff; }
      .bar button.primary { background: #4f7cff; color: #fff; font-weight: 600; }
      .bar button.primary:hover { background: #3f6cf0; }
      .bar .sep { width: 1px; height: 14px; background: rgba(255,255,255,.2); margin: 0 2px; }
    `
    toolbar = document.createElement('div')
    toolbar.className = 'bar'
    const makeBtn = (label, action, primary) => {
      const btn = document.createElement('button')
      btn.textContent = label
      if (primary) btn.className = 'primary'
      btn.addEventListener('mousedown', (event) => event.preventDefault())
      btn.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        const text = currentSelectionText()
        if (!text) return
        ipcRenderer.send('web:page-action', { action, text })
        hideToolbar()
      })
      return btn
    }
    toolbar.appendChild(makeBtn('问 AI', 'ask', true))
    toolbar.appendChild(makeBtn('解释', 'explain'))
    toolbar.appendChild(makeBtn('翻译', 'translate'))
    shadow.appendChild(style)
    shadow.appendChild(toolbar)
    document.documentElement.appendChild(toolbarHost)
  }

  function currentSelectionText() {
    try {
      return String(window.getSelection ? window.getSelection().toString() : '').trim()
    } catch {
      return ''
    }
  }

  function selectionRect() {
    try {
      const sel = window.getSelection()
      if (!sel || sel.rangeCount === 0) return null
      const range = sel.getRangeAt(0)
      const rects = range.getClientRects()
      const rect = rects && rects.length ? rects[rects.length - 1] : range.getBoundingClientRect()
      if (!rect || (!rect.width && !rect.height)) return null
      return rect
    } catch {
      return null
    }
  }

  function hideToolbar() {
    if (toolbar) toolbar.style.display = 'none'
  }

  function showToolbar() {
    if (mouseDown) return
    const text = currentSelectionText()
    if (!text || text.length > 4000) {
      hideToolbar()
      return
    }
    const rect = selectionRect()
    if (!rect) {
      hideToolbar()
      return
    }
    ensureToolbar()
    toolbar.style.display = 'flex'
    toolbar.style.visibility = 'hidden'
    const barRect = toolbar.getBoundingClientRect()
    const width = barRect.width || 170
    const height = barRect.height || 32
    let left = rect.left + rect.width / 2 - width / 2
    left = Math.max(8, Math.min(window.innerWidth - width - 8, left))
    let top = rect.top - height - 8
    if (top < 8) top = Math.min(window.innerHeight - height - 8, rect.bottom + 8)
    toolbar.style.left = `${Math.round(left)}px`
    toolbar.style.top = `${Math.round(top)}px`
    toolbar.style.visibility = 'visible'
  }

  function scheduleToolbar() {
    if (hideTimer) clearTimeout(hideTimer)
    hideTimer = setTimeout(showToolbar, 80)
  }

  function reportSelection(immediate) {
    const text = currentSelectionText()
    if (reportTimer) clearTimeout(reportTimer)
    const run = () => {
      if (text === lastText) return
      lastText = text
      ipcRenderer.send('web:page-selection', { text: text.slice(0, 8000) })
    }
    if (immediate) run()
    else reportTimer = setTimeout(run, 160)
  }

  window.addEventListener('mousedown', () => {
    mouseDown = true
    hideToolbar()
  }, true)
  window.addEventListener('mouseup', () => {
    mouseDown = false
    scheduleToolbar()
    reportSelection(false)
  }, true)
  window.addEventListener('keyup', (event) => {
    if (event.key === 'Escape') {
      hideToolbar()
      return
    }
    scheduleToolbar()
    reportSelection(false)
  }, true)
  window.addEventListener('scroll', () => {
    hideToolbar()
    scheduleToolbar()
  }, true)
  window.addEventListener('resize', hideToolbar, true)
  document.addEventListener('selectionchange', () => {
    if (!mouseDown) scheduleToolbar()
    reportSelection(false)
  })
  window.addEventListener('wheel', (event) => {
    if (!event.ctrlKey) return
    event.preventDefault()
    ipcRenderer.send('web:page-zoom', { delta: event.deltaY < 0 ? 1 : -1 })
  }, { passive: false, capture: true })
  window.addEventListener('blur', hideToolbar)
}
