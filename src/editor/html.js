import { StateField } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { scanProtectedLines, splitLines } from '../lib/markdownMath.js'
import { bindHtmlLinks, renderHtml } from '../lib/htmlRender.js'

/* Markdown 里的内联 HTML（参考 Typora）：
   - 块级：以块级标签开头的 HTML 块（<img>、<details>、<center>、<div align=…>、<table> 等），
     光标不在块里时整块渲染成真实 HTML；点一下块会露出源码。
   - 行内：<br>、<img …>、<u>…</u>、<mark>…</mark>、<sub>、<sup>、<kbd>、<font>、<a href> 等，
     非当前行时直接渲染。
   渲染前统一过 htmlRender.js 的白名单清洗。 */

const CODE_NODES = new Set(['FencedCode', 'CodeBlock', 'InlineCode', 'CodeText', 'Comment'])

const BLOCK_TAGS = new Set([
  'div', 'center', 'p', 'details', 'figure', 'figcaption', 'table', 'thead', 'tbody', 'tfoot', 'tr',
  'td', 'th', 'img', 'video', 'audio', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article',
  'aside', 'header', 'footer', 'blockquote', 'pre', 'ul', 'ol', 'dl', 'dt', 'dd', 'address', 'nav',
  'main', 'fieldset', 'form',
])

const INLINE_PAIRED = [
  'u', 'mark', 'sub', 'sup', 'kbd', 's', 'del', 'ins', 'b', 'strong', 'i', 'em', 'small', 'big',
  'font', 'span', 'a', 'abbr', 'q', 'cite', 'var', 'samp', 'code', 'strike',
]

let externalOpener = null
export function setHtmlLinkHandler(fn) {
  externalOpener = typeof fn === 'function' ? fn : null
}

/* ------------------------------------------------------------------ */
/* Widgets                                                             */
/* ------------------------------------------------------------------ */
function attachReveal(dom, view, from) {
  dom.addEventListener('mousedown', (event) => {
    // 右键留给自定义菜单（图片菜单 / 编辑菜单），不在这里换选区
    if (event.button !== 0) return
    // 交互元素（链接、<details> 的 summary、音视频控件）交给浏览器自己处理，不打断
    if (event.target instanceof Element && event.target.closest('a[href], summary, video, audio')) return
    event.preventDefault()
    event.stopPropagation()
    view.dispatch({ selection: { anchor: from } })
    view.focus()
  })
}

export class HtmlBlockWidget extends WidgetType {
  constructor(raw, from) {
    super()
    this.raw = raw
    this.from = from
  }

  eq(other) {
    return other.raw === this.raw
  }

  toDOM(view) {
    const wrap = document.createElement('div')
    wrap.className = 'cm-wys-html-block'
    wrap.appendChild(renderHtml(this.raw))
    bindHtmlLinks(wrap, (url) => externalOpener?.(url))
    attachReveal(wrap, view, this.from)
    return wrap
  }

  ignoreEvent() {
    return true
  }
}

export class HtmlInlineWidget extends WidgetType {
  constructor(raw, from) {
    super()
    this.raw = raw
    this.from = from
  }

  eq(other) {
    return other.raw === this.raw
  }

  toDOM(view) {
    const wrap = document.createElement('span')
    wrap.className = 'cm-wys-html-inline'
    wrap.appendChild(renderHtml(this.raw))
    bindHtmlLinks(wrap, (url) => externalOpener?.(url))
    attachReveal(wrap, view, this.from)
    return wrap
  }

  ignoreEvent() {
    return true
  }
}

class BreakWidget extends WidgetType {
  eq() {
    return true
  }

  toDOM() {
    const span = document.createElement('span')
    span.className = 'cm-wys-br'
    span.appendChild(document.createElement('br'))
    return span
  }

  ignoreEvent() {
    return true
  }
}

/* ------------------------------------------------------------------ */
/* 块级 HTML 扫描                                                      */
/* ------------------------------------------------------------------ */
const VOID_BLOCK_TAGS = new Set(['img', 'hr'])

/** 从第 start 行起按同名标签配平，找到闭合标签所在的行；找不到返回 -1 */
function findClosingLine(lines, start, tag) {
  const tokenRe = new RegExp(`<${tag}(?=[\\s/>])|<\\/${tag}\\s*>`, 'gi')
  let depth = 0
  for (let j = start; j < lines.length; j++) {
    tokenRe.lastIndex = 0
    let match
    while ((match = tokenRe.exec(lines[j].text))) {
      if (match[0].startsWith('</')) depth -= 1
      else depth += 1
    }
    if (depth <= 0) return j
  }
  return -1
}

function scanHtmlBlocks(text) {
  const lines = splitLines(String(text || ''))
  const protectedRows = scanProtectedLines(lines)
  const blocks = []
  let i = 0
  while (i < lines.length) {
    if (protectedRows.has(i)) {
      i++
      continue
    }
    const trimmed = lines[i].text.trim()
    const m = /^<([a-zA-Z][\w-]*)(?:\s|\/?>|$)/.exec(trimmed)
    const tag = m ? m[1].toLowerCase() : ''
    if (!m || !BLOCK_TAGS.has(tag)) {
      i++
      continue
    }

    let last
    if (VOID_BLOCK_TAGS.has(tag) || trimmed.endsWith('/>')) {
      // <img …> / <hr> 这种单行块：只占这一行，不会吞掉后面的 Markdown
      last = i
    } else {
      // 跨行容器（<details>、<div>、<table>、<center>…）一直找到配平的闭合标签，
      // 中间允许有空行（Markdown 里 <details> 里面放几段文字很常见）
      const close = findClosingLine(lines, i, tag)
      if (close !== -1) {
        last = close
      } else {
        // 没写闭合标签：退回 CommonMark 的「到空行为止」规则
        last = i
        let j = i + 1
        while (j < lines.length && lines[j].text.trim() !== '' && !protectedRows.has(j)) {
          last = j
          j++
        }
      }
    }

    blocks.push({
      from: lines[i].from,
      to: lines[last].to,
      raw: lines
        .slice(i, last + 1)
        .map((line) => line.text)
        .join('\n'),
    })
    i = last + 1
  }
  return blocks
}

function overlapsSelection(state, from, to) {
  return state.selection.ranges.some((range) => range.from <= to && range.to >= from)
}

function buildHtmlBlocks(state) {
  const decos = []
  for (const block of scanHtmlBlocks(state.doc.toString())) {
    if (block.to <= block.from) continue
    if (overlapsSelection(state, block.from, block.to)) continue
    decos.push(
      Decoration.replace({
        widget: new HtmlBlockWidget(block.raw, block.from),
        block: true,
      }).range(block.from, block.to),
    )
  }
  return Decoration.set(decos, true)
}

export const htmlBlocks = StateField.define({
  create: (state) => buildHtmlBlocks(state),
  update(value, tr) {
    if (tr.docChanged || tr.selection) return buildHtmlBlocks(tr.state)
    return value
  },
  provide: (field) => EditorView.decorations.from(field),
})

/* ------------------------------------------------------------------ */
/* 行内 HTML                                                           */
/* ------------------------------------------------------------------ */
const INLINE_PAIRED_RE = new RegExp(
  `<(${INLINE_PAIRED.join('|')})(\\s[^<>]*)?>([^<>\\n]*)<\\/\\1\\s*>`,
  'gi',
)
const INLINE_IMG_RE = /<img\b[^>]*\/?>/gi
const INLINE_BR_RE = /<br\s*\/?>/gi

function buildInlineHtml(view) {
  const { state } = view
  const decos = []
  const blocks = scanHtmlBlocks(state.doc.toString())

  const activeLines = new Set()
  for (const range of state.selection.ranges) {
    const a = state.doc.lineAt(range.from).number
    const b = state.doc.lineAt(range.to).number
    for (let n = a; n <= b; n++) activeLines.add(n)
  }

  const lastRange = view.visibleRanges[view.visibleRanges.length - 1]
  const parseUpto = Math.min(state.doc.length, (lastRange ? lastRange.to : 0) + 1)
  const tree = ensureSyntaxTree(state, parseUpto, 300) || syntaxTree(state)
  const codeRanges = []
  tree.iterate({
    from: 0,
    to: parseUpto,
    enter: (node) => {
      if (CODE_NODES.has(node.name)) codeRanges.push([node.from, node.to])
    },
  })
  const inCode = (pos) => codeRanges.some(([a, b]) => pos >= a && pos < b)
  const inBlock = (line) => blocks.some((b) => line.from <= b.to && line.to >= b.from)

  const addMatches = (line, regex, makeWidget) => {
    regex.lastIndex = 0
    let match
    while ((match = regex.exec(line.text))) {
      const start = line.from + match.index
      const end = start + match[0].length
      if (line.text[match.index - 1] === '\\') continue
      if (inCode(start) || inCode(end - 1)) continue
      decos.push(Decoration.replace({ widget: makeWidget(match[0], start) }).range(start, end))
    }
  }

  for (const range of view.visibleRanges) {
    let line = state.doc.lineAt(range.from)
    const last = state.doc.lineAt(range.to)
    for (;;) {
      if (!activeLines.has(line.number) && !inBlock(line)) {
        addMatches(line, new RegExp(INLINE_BR_RE.source, 'gi'), () => new BreakWidget())
        addMatches(line, new RegExp(INLINE_IMG_RE.source, 'gi'), (raw, start) => new HtmlInlineWidget(raw, start))
        addMatches(
          line,
          new RegExp(INLINE_PAIRED_RE.source, 'gi'),
          (raw, start) => new HtmlInlineWidget(raw, start),
        )
      }
      if (line.number >= last.number) break
      line = state.doc.line(line.number + 1)
    }
  }
  return Decoration.set(decos, true)
}

export const htmlInline = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildInlineHtml(view)
    }

    update(update) {
      const treeChanged = syntaxTree(update.state) !== syntaxTree(update.startState)
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.focusChanged ||
        treeChanged
      ) {
        this.decorations = buildInlineHtml(update.view)
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
)

export const htmlTheme = EditorView.theme({
  '.cm-wys-html-block': {
    padding: '4px var(--editor-pad, 28px)',
    margin: '2px 0',
  },
  '.cm-wys-html-block img, .cm-wys-html-inline img': {
    maxWidth: '100%',
    borderRadius: '6px',
    verticalAlign: 'middle',
  },
  '.cm-wys-html-inline': {
    display: 'inline',
  },
  '.cm-wys-html-block details': {
    border: '1px solid var(--border)',
    borderRadius: '8px',
    padding: '6px 12px',
    background: 'var(--code-block-bg)',
    margin: '6px 0',
  },
  '.cm-wys-html-block summary': {
    cursor: 'pointer',
    fontWeight: '600',
    color: 'var(--text-strong)',
  },
  '.cm-wys-html-block video, .cm-wys-html-inline video': {
    maxWidth: '100%',
    borderRadius: '6px',
  },
  '.cm-wys-html-block table': {
    borderCollapse: 'collapse',
    fontSize: '0.94em',
  },
  '.cm-wys-html-block td, .cm-wys-html-block th': {
    border: '1px solid var(--border)',
    padding: '5px 10px',
  },
  '.cm-wys-br': {
    display: 'inline',
  },
})

export { scanHtmlBlocks }
