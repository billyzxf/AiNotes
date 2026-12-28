import { StateField } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { scanMermaidBlocks } from '../lib/mermaidBlocks.mjs'
import { refineGanttAxis, renderMermaid } from '../lib/mermaidRender.js'

/* Mermaid 图表的所见即所得渲染（对齐 Typora）：
   - ```mermaid 围栏代码块在光标不进入时整块替换成渲染后的 SVG 图表；
   - 光标进入块内就露出源码（沿用普通代码块的样式），同时在源码下方挂一份
     随输入实时更新的预览（防抖 300ms），改完移出光标即可看到最终图表。
   - 主题切换（<html data-theme>）时已渲染的图表会跟着重绘。 */

const LIVE_DEBOUNCE = 300

function currentTheme() {
  try {
    return document.documentElement.getAttribute('data-theme') || 'default'
  } catch {
    return 'default'
  }
}

/* 监听 data-theme 变化，通知所有已挂载的图表重绘 */
const themeListeners = new Set()
let themeObserver = null

function subscribeTheme(fn) {
  themeListeners.add(fn)
  if (!themeObserver && typeof MutationObserver === 'function') {
    themeObserver = new MutationObserver(() => {
      for (const cb of themeListeners) {
        try {
          cb(currentTheme())
        } catch {
          /* 单个图表重绘失败不影响其它 */
        }
      }
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
  }
  return () => themeListeners.delete(fn)
}

function paintMermaid(container, code, theme, { live = false } = {}) {
  let disposed = false
  let timer = null
  let renderToken = 0
  let unsubscribeTheme = null
  let resizeObserver = null
  let lastWidth = 0

  const dispose = () => {
    disposed = true
    if (timer) clearTimeout(timer)
    if (unsubscribeTheme) {
      unsubscribeTheme()
      unsubscribeTheme = null
    }
    if (resizeObserver) {
      resizeObserver.disconnect()
      resizeObserver = null
    }
  }
  container.__mmdDispose = dispose

  /* 甘特图按容器实际宽度排版：宽度量化到 16px 一档，避免拖窗口时频繁重排 / 爆缓存 */
  const measureWidth = () => {
    const raw = container.clientWidth || container.parentElement?.clientWidth || 0
    if (!raw) return 0
    return Math.round(raw / 16) * 16
  }

  const run = async (source, key, width) => {
    const token = ++renderToken
    container.classList.add('is-loading')
    const res = await renderMermaid(source, key, width)
    if (disposed || token !== renderToken) return
    container.classList.remove('is-loading')
    container.textContent = ''
    if (res.ok) {
      container.classList.remove('is-error')
      container.innerHTML = res.svg
      const svg = container.querySelector('svg')
      if (svg) {
        svg.removeAttribute('height')
        svg.style.maxWidth = '100%'
        svg.style.height = 'auto'
        refineGanttAxis(svg)
      }
      return
    }
    container.classList.add('is-error')
    const err = document.createElement('div')
    err.className = 'cm-wys-mermaid-error'
    err.textContent = `Mermaid 图表暂未渲染：${res.error}`
    err.title = res.error
    container.appendChild(err)
    const pre = document.createElement('pre')
    pre.className = 'cm-wys-mermaid-src'
    pre.textContent = source
    container.appendChild(pre)
  }

  const schedule = (source, key, immediate = false) => {
    if (timer) clearTimeout(timer)
    if (immediate) {
      run(source, key, lastWidth)
      return
    }
    timer = setTimeout(() => {
      timer = null
      run(source, key, lastWidth)
    }, LIVE_DEBOUNCE)
  }

  lastWidth = measureWidth()
  // 占位提示（首次渲染期间避免闪空）
  if (!container.querySelector('svg')) {
    container.textContent = ''
    const hint = document.createElement('div')
    hint.className = 'cm-wys-mermaid-hint'
    hint.textContent = '正在渲染 Mermaid 图表…'
    container.appendChild(hint)
  }
  schedule(code, theme, true)

  // 主题切换时按新主题重绘（即使 StateField 没重建，图表也能跟着换肤）
  unsubscribeTheme = subscribeTheme((nextTheme) => {
    if (disposed || nextTheme === theme) return
    theme = nextTheme
    schedule(code, theme, true)
  })

  // 容器宽度变化（窗口缩放 / 侧栏开合）后按新宽度重排甘特图
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => {
      if (disposed) return
      const next = measureWidth()
      if (!next || next === lastWidth) return
      lastWidth = next
      schedule(code, theme, false)
    })
    resizeObserver.observe(container)
  }

  return {
    update(nextCode, nextTheme, { live: nextLive = live } = {}) {
      if (disposed) return
      if (nextCode === code && nextTheme === theme) return
      code = nextCode
      theme = nextTheme
      if (nextLive) schedule(code, theme, false)
      else schedule(code, theme, true)
    },
    dispose,
  }
}

/* 非编辑态：整块替换成图表的只读 widget，点击回到源码编辑 */
export class MermaidWidget extends WidgetType {
  constructor(code, from, theme) {
    super()
    this.code = code
    this.from = from
    this.theme = theme
  }

  eq(other) {
    return other.code === this.code && other.theme === this.theme
  }

  toDOM(view) {
    const wrap = document.createElement('div')
    wrap.className = 'cm-wys-mermaid'
    wrap.title = '点击查看 / 编辑 Mermaid 源码'

    const box = document.createElement('div')
    box.className = 'cm-wys-mermaid-canvas'
    wrap.appendChild(box)

    const painter = paintMermaid(box, this.code, this.theme)
    wrap.__painter = painter

    wrap.addEventListener('mousedown', (event) => {
      event.preventDefault()
      event.stopPropagation()
      view.dispatch({ selection: { anchor: this.from } })
      view.focus()
    })
    return wrap
  }

  updateDOM(dom, view) {
    // 源码变化（例如外部同步）时重绘，不重建 DOM；主题取当前值，避免覆盖订阅回调里的新主题
    dom.__painter?.update(this.code, currentTheme(), { live: false })
    void view
    return true
  }

  destroy(dom) {
    dom.__painter?.dispose()
    dom.__painter = null
  }

  ignoreEvent() {
    return true
  }
}

/* 编辑态：源码下方挂的实时预览 */
export class MermaidLiveWidget extends WidgetType {
  constructor(code, theme) {
    super()
    this.code = code
    this.theme = theme
  }

  eq(other) {
    return other.code === this.code && other.theme === this.theme
  }

  toDOM() {
    const wrap = document.createElement('div')
    wrap.className = 'cm-wys-mermaid cm-wys-mermaid-live'
    wrap.setAttribute('aria-label', 'Mermaid 图表实时预览')

    const box = document.createElement('div')
    box.className = 'cm-wys-mermaid-canvas'
    wrap.appendChild(box)

    const painter = paintMermaid(box, this.code, this.theme, { live: true })
    wrap.__painter = painter
    wrap.addEventListener('mousedown', (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    return wrap
  }

  updateDOM(dom) {
    dom.__painter?.update(this.code, currentTheme(), { live: true })
    return true
  }

  destroy(dom) {
    dom.__painter?.dispose()
    dom.__painter = null
  }

  ignoreEvent() {
    return true
  }
}

function overlapsSelection(state, from, to) {
  return state.selection.ranges.some((range) => range.from <= to && range.to >= from)
}

function buildMermaidBlocks(state) {
  const blocks = scanMermaidBlocks(state.doc.toString())
  const decos = []
  const theme = currentTheme()
  for (const block of blocks) {
    const active = overlapsSelection(state, block.from, block.to)
    if (!active) {
      if (block.to > block.from) {
        decos.push(
          Decoration.replace({
            widget: new MermaidWidget(block.code, block.from, theme),
            block: true,
          }).range(block.from, block.to),
        )
      }
      continue
    }
    if (!block.code.trim()) continue
    const lastLine = state.doc.line(block.endLine)
    const anchor = lastLine.number < state.doc.lines ? state.doc.line(lastLine.number + 1).from : lastLine.to
    decos.push(
      Decoration.widget({
        widget: new MermaidLiveWidget(block.code, theme),
        block: true,
        side: 1,
      }).range(anchor),
    )
  }
  return Decoration.set(decos, true)
}

export const mermaidBlocks = StateField.define({
  create: (state) => buildMermaidBlocks(state),
  update(value, tr) {
    if (tr.docChanged || tr.selection) return buildMermaidBlocks(tr.state)
    return value
  },
  provide: (field) => EditorView.decorations.from(field),
})

export const mermaidTheme = EditorView.theme({
  '.cm-wys-mermaid': {
    margin: '10px var(--editor-pad, 28px)',
    padding: '14px 16px',
    border: '1px solid var(--border)',
    borderRadius: '8px',
    backgroundColor: 'var(--bg, #fff)',
    overflowX: 'auto',
    cursor: 'pointer',
  },
  '.cm-wys-mermaid-canvas': {
    display: 'flex',
    justifyContent: 'center',
    minHeight: '24px',
  },
  '.cm-wys-mermaid-canvas svg': {
    maxWidth: '100%',
    height: 'auto',
  },
  '.cm-wys-mermaid-hint': {
    color: 'var(--text-faint)',
    fontSize: '0.86em',
    padding: '6px 0',
  },
  '.cm-wys-mermaid-live': {
    marginTop: '2px',
    borderStyle: 'dashed',
    backgroundColor: 'var(--panel-soft, #fcfcfb)',
    cursor: 'default',
  },
  '.cm-wys-mermaid-error': {
    color: 'var(--danger, #d64545)',
    fontSize: '0.86em',
    fontFamily: 'var(--mono)',
    whiteSpace: 'pre-wrap',
    textAlign: 'left',
    width: '100%',
  },
  '.cm-wys-mermaid-src': {
    margin: '6px 0 0',
    padding: '8px 10px',
    background: 'var(--code-block-bg, #f7f8fa)',
    borderRadius: '6px',
    fontFamily: 'var(--mono)',
    fontSize: '0.82em',
    whiteSpace: 'pre-wrap',
    color: 'var(--text-dim)',
    width: '100%',
    textAlign: 'left',
  },
})

/* 供 MessageContent 等 React 侧共用的主题订阅（可选） */
export { subscribeTheme, currentTheme, paintMermaid }
