import { StateField } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import {
  hasOpenMathBlock,
  isInlineMathActive,
  scanMathBlocks,
  scanInlineMath,
} from '../lib/markdownMath.js'
import { renderMathHtml } from '../lib/mathRender.js'

/* 公式的所见即所得渲染（对齐 Typora）：
   - `$$ ... $$` 块级公式整块换成 KaTeX 排版；光标进入块内就露出源码，
     同时在源码下方挂一份随输入实时更新的预览。
   - `$ ... $` 行内公式：光标在公式内部时露出源码，其余（包括刚敲完闭合 $
     光标就在后面）立刻渲染成 KaTeX，不用等光标移出整行。
   - 代码块 / 行内代码里的 $ 不动。 */

const CODE_NODES = new Set(['FencedCode', 'CodeBlock', 'InlineCode', 'CodeText', 'Comment'])

export class MathWidget extends WidgetType {
  constructor(tex, display, from) {
    super()
    this.tex = tex
    this.display = display
    this.from = from
  }

  eq(other) {
    return other.tex === this.tex && other.display === this.display
  }

  toDOM(view) {
    const wrap = document.createElement(this.display ? 'div' : 'span')
    wrap.className = `cm-wys-math${this.display ? ' is-block' : ' is-inline'}`
    const res = renderMathHtml(this.tex, this.display)
    if (res.ok) {
      wrap.innerHTML = res.html
    } else {
      wrap.classList.add('is-error')
      wrap.textContent = this.display ? `$$${this.tex}$$` : `$${this.tex}$`
      wrap.title = `公式无法解析：${res.error}`
    }
    wrap.addEventListener('mousedown', (event) => {
      event.preventDefault()
      event.stopPropagation()
      view.dispatch({ selection: { anchor: this.from } })
      view.focus()
    })
    return wrap
  }

  ignoreEvent() {
    return true
  }
}

/* 块级公式编辑时的实时预览：挂在源码块正下方，每次输入都重新排版 */
export class MathPreviewWidget extends WidgetType {
  constructor(tex) {
    super()
    this.tex = tex
  }

  eq(other) {
    return other.tex === this.tex
  }

  toDOM() {
    const wrap = document.createElement('div')
    wrap.className = 'cm-wys-math-live'
    wrap.setAttribute('aria-label', '公式实时预览')
    const res = renderMathHtml(this.tex, true)
    if (res.ok) {
      wrap.innerHTML = res.html
    } else {
      const err = document.createElement('div')
      err.className = 'cm-wys-math-live-error'
      err.textContent = '公式暂未解析，继续输入或检查语法'
      err.title = res.error || '公式语法有误'
      wrap.appendChild(err)
    }
    wrap.addEventListener('mousedown', (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    return wrap
  }

  ignoreEvent() {
    return true
  }
}

/* 在 `$$` 行尾回车时自动补出闭合行，让新公式块马上进入「源码 + 实时预览」状态 */
export function mathEnter(view) {
  const { state } = view
  const range = state.selection.main
  if (!range.empty) return false
  const line = state.doc.lineAt(range.head)
  if (range.head !== line.to || line.text.trim() !== '$$') return false
  // 前面已有没闭合的块：这一行是闭合行，回车走正常换行
  if (hasOpenMathBlock(state.doc.sliceString(0, line.from))) return false
  view.dispatch({
    changes: { from: range.head, insert: '\n\n$$' },
    selection: { anchor: range.head + 1 },
    scrollIntoView: true,
    userEvent: 'input',
  })
  return true
}

/* ------------------------------------------------------------------ */
/* 块级公式                                                            */
/* ------------------------------------------------------------------ */
function overlapsSelection(state, from, to) {
  return state.selection.ranges.some((range) => range.from <= to && range.to >= from)
}

function buildMathBlocks(state) {
  const blocks = scanMathBlocks(state.doc.toString())
  const decos = []
  for (const block of blocks) {
    const active = overlapsSelection(state, block.from, block.to)
    if (!active) {
      if (block.to > block.from) {
        decos.push(
          Decoration.replace({
            widget: new MathWidget(block.tex, true, block.from),
            block: true,
          }).range(block.from, block.to),
        )
      }
    } else {
      // 光标在这个块里：露出源码，给块内每行一个淡背景提示
      let pos = block.from
      let lastLine = state.doc.lineAt(block.from)
      for (;;) {
        const line = state.doc.lineAt(pos)
        lastLine = line
        decos.push(Decoration.line({ class: 'cm-wys-math-src' }).range(line.from))
        if (line.to >= block.to) break
        pos = line.to + 1
      }
      // 源码下方挂实时预览，位置放在块后第一行行首；文档到底就挂在最后一行行尾
      if (block.tex.trim()) {
        const anchor =
          lastLine.number < state.doc.lines
            ? state.doc.line(lastLine.number + 1).from
            : lastLine.to
        decos.push(
          Decoration.widget({
            widget: new MathPreviewWidget(block.tex),
            block: true,
            side: 1,
          }).range(anchor),
        )
      }
    }
  }
  return Decoration.set(decos, true)
}

export const mathBlocks = StateField.define({
  create: (state) => buildMathBlocks(state),
  update(value, tr) {
    if (tr.docChanged || tr.selection) return buildMathBlocks(tr.state)
    return value
  },
  provide: (field) => EditorView.decorations.from(field),
})

/* ------------------------------------------------------------------ */
/* 行内公式                                                            */
/* ------------------------------------------------------------------ */
function buildInlineMath(view) {
  const { state } = view
  const decos = []

  const blocks = scanMathBlocks(state.doc.toString())
  const ranges = state.selection.ranges.map((range) => ({ from: range.from, to: range.to }))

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

  for (const range of view.visibleRanges) {
    let line = state.doc.lineAt(range.from)
    const last = state.doc.lineAt(range.to)
    for (;;) {
      if (!inBlock(line)) {
        for (const match of scanInlineMath(line.text)) {
          const start = line.from + match.start
          const end = line.from + match.end
          if (inCode(start) || inCode(end - 1)) continue
          // 光标在公式内部：露出源码来改；刚敲完结尾 $（光标在 end）就直接渲染
          if (isInlineMathActive(ranges, start, end)) continue
          decos.push(
            Decoration.replace({
              widget: new MathWidget(match.tex, false, start),
            }).range(start, end),
          )
        }
      }
      if (line.number >= last.number) break
      line = state.doc.line(line.number + 1)
    }
  }
  return Decoration.set(decos, true)
}

export const mathInline = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildInlineMath(view)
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
        this.decorations = buildInlineMath(update.view)
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
)

export const mathTheme = EditorView.theme({
  '.cm-wys-math.is-block': {
    display: 'block',
    margin: '6px var(--editor-pad, 28px)',
    padding: '6px 0',
    textAlign: 'center',
    overflowX: 'auto',
    overflowY: 'hidden',
  },
  '.cm-wys-math.is-block .katex-display': { margin: '0' },
  '.cm-wys-math.is-inline': { padding: '0 1px' },
  '.cm-wys-math .katex': { fontSize: '1.06em' },
  '.cm-wys-math.is-error': {
    color: 'var(--danger)',
    fontFamily: 'var(--mono)',
    fontSize: '0.88em',
    textAlign: 'left',
    whiteSpace: 'pre-wrap',
  },
  '.cm-wys-math-src': { backgroundColor: 'rgba(58, 109, 240, 0.05)' },
  '.cm-wys-math-live': {
    margin: '2px var(--editor-pad, 28px) 10px',
    padding: '10px 14px',
    border: '1px dashed var(--border-strong)',
    borderRadius: '8px',
    backgroundColor: 'rgba(58, 109, 240, 0.03)',
    textAlign: 'center',
    overflowX: 'auto',
    overflowY: 'hidden',
    userSelect: 'none',
  },
  '.cm-wys-math-live .katex': { fontSize: '1.06em' },
  '.cm-wys-math-live .katex-display': { margin: '0' },
  '.cm-wys-math-live-error': {
    color: 'var(--text-dim)',
    fontFamily: 'var(--mono)',
    fontSize: '0.84em',
    textAlign: 'left',
    whiteSpace: 'pre-wrap',
  },
})
