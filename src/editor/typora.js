import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { StateField } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import { BulletWidget, ImageWidget, RuleWidget, TableWidget, TaskWidget, bulletLevel } from './widgets.js'
import { resolveLang, tokenizeCode } from '../lib/codeHighlight.js'
import { splitFrontmatter } from '../../shared/semantics.mjs'
import { isTableDelimiter, isTableRowLine } from '../lib/tableModel.mjs'

const HEADING_RE = /^(?:ATXHeading|SetextHeading)(\d)$/
const FENCE_LINE_RE = /^\s{0,3}(`{3,}|~{3,})\s*$/

/**
 * 代码块语法高亮：给 FencedCode / CodeBlock 的正文行按 highlight.js 的切分打 mark。
 * 代码块在编辑器里仍是可编辑的原文（围栏行不参与染色），所以高亮只是纯装饰。
 */
function addCodeHighlight(state, node, decos) {
  const fenced = node.name === 'FencedCode'
  let info = ''
  if (fenced) {
    for (let c = node.node.firstChild; c; c = c.nextSibling) {
      if (c.name === 'CodeInfo') {
        info = state.doc.sliceString(c.from, c.to)
        break
      }
    }
  } else if (node.name !== 'CodeBlock') {
    return
  }
  const lang = resolveLang(info)
  if (!lang) return

  const firstLine = state.doc.lineAt(node.from)
  const lastLine = state.doc.lineAt(Math.max(node.from, node.to - 1))
  let startNo = fenced ? firstLine.number + 1 : firstLine.number
  let endNo = lastLine.number
  // 有闭合围栏时，最后一行是围栏本身，不算正文
  if (fenced && lastLine.number > firstLine.number && FENCE_LINE_RE.test(lastLine.text)) {
    endNo = lastLine.number - 1
  }
  if (endNo < startNo) return

  const startLine = state.doc.line(startNo)
  const endLine = state.doc.line(endNo)
  const code = state.doc.sliceString(startLine.from, endLine.to)
  if (!code.trim()) return

  for (const span of tokenizeCode(code, lang)) {
    let from = startLine.from + span.from
    const to = startLine.from + span.to
    const cls = `cm-hl cm-hl-${span.bucket}`
    while (from < to) {
      const line = state.doc.lineAt(from)
      const segEnd = Math.min(to, line.to)
      if (segEnd > from) decos.push(Decoration.mark({ class: cls }).range(from, segEnd))
      from = segEnd + 1
    }
  }
}

/* 列表层级：沿语法树往上数包着这个 ListMark 的 BulletList / OrderedList。
   一级列表 depth=1，二级=2……四级及以上循环回 1/2/3（符号与颜色都按循环后的层级走）。 */
function nestedListDepth(node) {
  let depth = 0
  for (let cur = node?.node?.parent; cur; cur = cur.parent) {
    if (cur.name === 'BulletList' || cur.name === 'OrderedList') depth++
  }
  return Math.max(1, depth)
}

function listLevelOf(node) {
  return bulletLevel(nestedListDepth(node))
}

/**
 * Typora 风格的「所见即所得」装饰层：
 * 规则很简单 —— 光标不在的那一行，把 Markdown 记号（# ** ` [ ]( ) 等）藏起来，
 * 只留下带样式的正文；光标进入该行，记号重新露出来方便修改。
 * 文档本身始终是纯 Markdown 文本，未被改动。
 */
function buildDecorations(view) {
  const { state } = view
  const decos = []
  const lineSeen = new Set()

  /* 光标 / 选区覆盖到的行：保留原始记号 */
  const activeLines = new Set()
  for (const range of state.selection.ranges) {
    const a = state.doc.lineAt(range.from).number
    const b = state.doc.lineAt(range.to).number
    for (let n = a; n <= b; n++) activeLines.add(n)
  }
  const touchesActive = (from, to) => {
    const a = state.doc.lineAt(from).number
    const b = state.doc.lineAt(Math.max(from, to - 1)).number
    for (let n = a; n <= b; n++) if (activeLines.has(n)) return true
    return false
  }

  const canReplace = (from, to) => to > from && !state.doc.sliceString(from, to).includes('\n')

  const hide = (from, to) => {
    if (!canReplace(from, to)) return
    decos.push(Decoration.replace({}).range(from, to))
  }

  const mark = (from, to, cls) => {
    if (to <= from) return
    decos.push(Decoration.mark({ class: cls }).range(from, to))
  }

  const lineDeco = (pos, cls) => {
    const line = state.doc.lineAt(pos)
    const key = `${line.from}:${cls}`
    if (lineSeen.has(key)) return
    lineSeen.add(key)
    decos.push(Decoration.line({ class: cls }).range(line.from))
  }

  const eachLine = (from, to, fn) => {
    let line = state.doc.lineAt(from)
    const last = state.doc.lineAt(Math.max(from, to - 1))
    for (;;) {
      fn(line, line.number === last.number)
      if (line.number >= last.number) break
      line = state.doc.line(line.number + 1)
    }
  }

  const onNode = (node) => {
    const name = node.name
    const headingMatch = HEADING_RE.exec(name)
    if (headingMatch) {
      lineDeco(node.from, `cm-wys-h${headingMatch[1]}`)
      return undefined
    }

    switch (name) {
      case 'HeaderMark':
        if (!touchesActive(node.from, node.to)) hide(node.from, node.to)
        else mark(node.from, node.to, 'cm-wys-hmark')
        return undefined

      case 'StrongEmphasis':
        mark(node.from, node.to, 'cm-wys-strong')
        return undefined

      case 'Emphasis':
        mark(node.from, node.to, 'cm-wys-em')
        return undefined

      case 'Strikethrough':
        mark(node.from, node.to, 'cm-wys-strike')
        return undefined

      case 'EmphasisMark':
      case 'StrikethroughMark':
        if (!touchesActive(node.from, node.to)) hide(node.from, node.to)
        return undefined

      case 'InlineCode': {
        mark(node.from, node.to, 'cm-wys-code')
        if (!touchesActive(node.from, node.to)) {
          for (let child = node.node.firstChild; child; child = child.nextSibling) {
            if (child.name === 'CodeMark') hide(child.from, child.to)
          }
        }
        return false
      }

      case 'Link': {
        if (!touchesActive(node.from, node.to)) {
          const marks = []
          let href = ''
          for (let child = node.node.firstChild; child; child = child.nextSibling) {
            if (child.name === 'LinkMark') marks.push(child)
            else if (child.name === 'URL') {
              href = state.doc.sliceString(child.from, child.to).trim()
              if (href.startsWith('<') && href.endsWith('>')) href = href.slice(1, -1)
              hide(child.from, child.to)
            } else if (child.name === 'LinkTitle') hide(child.from, child.to)
          }
          for (const m of marks) hide(m.from, m.to)
          if (marks.length >= 2) {
            const labelFrom = marks[0].to
            const labelTo = marks[1].from
            if (labelTo > labelFrom) {
              decos.push(
                Decoration.mark({
                  class: 'cm-wys-link',
                  attributes: {
                    'data-md-href': href,
                    title: href ? `${href}（点击打开，Ctrl+点击同效）` : '链接',
                  },
                }).range(labelFrom, labelTo),
              )
            }
          }
        }
        return false
      }

      case 'Image': {
        if (!touchesActive(node.from, node.to) && canReplace(node.from, node.to)) {
          const raw = state.doc.sliceString(node.from, node.to)
          decos.push(
            Decoration.replace({ widget: new ImageWidget(raw) }).range(node.from, node.to),
          )
        }
        return false
      }

      case 'TaskMarker': {
        if (!touchesActive(node.from, node.to) && canReplace(node.from, node.to)) {
          const raw = state.doc.sliceString(node.from, node.to)
          decos.push(
            Decoration.replace({ widget: new TaskWidget(/\[x\]/i.test(raw), node.from) }).range(
              node.from,
              node.to,
            ),
          )
        }
        return undefined
      }

      case 'ListMark': {
        if (touchesActive(node.from, node.to)) return undefined
        const raw = state.doc.sliceString(node.from, node.to)
        const level = listLevelOf(node)
        // 任务列表里的小圆点会和复选框重复，交给复选框
        if (/^[-*+]$/.test(raw)) {
          const peek = state.doc.sliceString(node.to, Math.min(node.to + 6, state.doc.length))
          if (/^\s*\[[ xX]\]/.test(peek)) hide(node.from, node.to)
          else {
            decos.push(
              Decoration.replace({ widget: new BulletWidget(level) }).range(node.from, node.to),
            )
          }
        } else {
          mark(node.from, node.to, `cm-wys-ordermark cm-wys-ordermark-${bulletLevel(level)}`)
        }
        return undefined
      }

      case 'Blockquote': {
        eachLine(node.from, node.to, (line) => lineDeco(line.from, 'cm-wys-quote'))
        return undefined
      }

      case 'QuoteMark':
        if (!touchesActive(node.from, node.to)) hide(node.from, node.to)
        return undefined

      case 'FencedCode':
      case 'CodeBlock': {
        const first = state.doc.lineAt(node.from).from
        eachLine(node.from, node.to, (line, isLast) => {
          lineDeco(line.from, 'cm-wys-codeblock')
          if (line.from === first) lineDeco(line.from, 'cm-wys-codeblock-start')
          if (isLast) lineDeco(line.from, 'cm-wys-codeblock-end')
        })
        addCodeHighlight(state, node, decos)
        return undefined
      }

      case 'CodeMark':
        if (!touchesActive(node.from, node.to)) mark(node.from, node.to, 'cm-wys-fence')
        return undefined

      case 'CodeInfo':
        mark(node.from, node.to, 'cm-wys-codeinfo')
        return undefined

      case 'HorizontalRule': {
        if (!touchesActive(node.from, node.to) && canReplace(node.from, node.to)) {
          decos.push(
            Decoration.replace({ widget: new RuleWidget() }).range(node.from, node.to),
          )
        }
        return false
      }

      case 'Table':
        return false

      case 'TableHeader':
      case 'TableRow':
        lineDeco(node.from, 'cm-wys-tablerow')
        return undefined

      case 'TableDelimiter':
        mark(node.from, node.to, 'cm-wys-pipe')
        return undefined

      case 'HTMLBlock':
      case 'HTMLTag':
        // 非当前行时 HTML 由 html.js 渲染成真实元素，这里只在光标进入时把源码染淡
        if (touchesActive(node.from, node.to)) mark(node.from, node.to, 'cm-wys-html')
        return undefined

      default:
        return undefined
    }
  }

  const lastRange = view.visibleRanges[view.visibleRanges.length - 1]
  const parseUpto = Math.min(state.doc.length, (lastRange ? lastRange.to : 0) + 1)
  const tree = ensureSyntaxTree(state, parseUpto, 300) || syntaxTree(state)
  for (const range of view.visibleRanges) {
    const from = state.doc.lineAt(range.from).from
    const to = state.doc.lineAt(range.to).to
    tree.iterate({
      from,
      to,
      enter: (node) => onNode(node),
    })
  }

  return Decoration.set(decos, true)
}

/* ------------------------------------------------------------------ */
/* 表格：整块渲染成可点击编辑的 HTML 表格（块级装饰只能由 StateField 提供）。
   与旧版不同：光标进入表格不再整块退回源码，单元格在表格里直接编辑。 */
/* ------------------------------------------------------------------ */
function buildTableBlocks(state) {
  const decos = []
  const total = state.doc.lines
  let index = 1
  while (index <= total) {
    const line = state.doc.line(index)
    const looksLikeRow = isTableRowLine(line.text)
    if (!looksLikeRow || index + 1 > total || !isTableDelimiter(state.doc.line(index + 1).text)) {
      index++
      continue
    }

    let last = index + 1
    while (last + 1 <= total && isTableRowLine(state.doc.line(last + 1).text)) last++

    const from = line.from
    const to = state.doc.line(last).to
    if (to > from) {
      decos.push(
        Decoration.replace({
          widget: new TableWidget(state.doc.sliceString(from, to), from, to),
          block: true,
        }).range(from, to),
      )
    }
    index = last + 1
  }
  return Decoration.set(decos, true)
}

export const tableBlocks = StateField.define({
  create: (state) => buildTableBlocks(state),
  update(value, tr) {
    if (tr.docChanged) return buildTableBlocks(tr.state)
    return value
  },
  provide: (field) => EditorView.decorations.from(field),
})

/* ------------------------------------------------------------------ */
/* frontmatter：整块折叠成一行属性摘要，光标进去才露出原文                 */
/* ------------------------------------------------------------------ */
class FrontmatterWidget extends WidgetType {
  constructor(entries) {
    super()
    this.entries = entries
  }

  eq(other) {
    return JSON.stringify(other.entries) === JSON.stringify(this.entries)
  }

  toDOM(view) {
    const wrap = document.createElement('div')
    wrap.className = 'cm-wys-frontmatter'

    const label = document.createElement('span')
    label.className = 'cm-wys-frontmatter-label'
    label.textContent = '属性'
    wrap.appendChild(label)

    for (const [key, value] of this.entries) {
      const chip = document.createElement('span')
      chip.className = 'cm-wys-frontmatter-chip'
      chip.textContent = `${key}：${value}`
      wrap.appendChild(chip)
    }

    const hint = document.createElement('span')
    hint.className = 'cm-wys-frontmatter-hint'
    hint.textContent = '点击编辑原文'
    wrap.appendChild(hint)

    wrap.addEventListener('mousedown', (event) => {
      event.preventDefault()
      view.dispatch({ selection: { anchor: 1 } })
      view.focus()
    })
    return wrap
  }

  ignoreEvent() {
    return true
  }
}

function buildFrontmatterBlock(state) {
  const { data, end } = splitFrontmatter(state.doc.sliceString(0, 20000))
  if (!end) return Decoration.none

  // 光标进了 frontmatter 就露出原文，方便直接改 YAML
  const inside = state.selection.ranges.some((range) => range.from < end && range.to > 0)
  if (inside) return Decoration.none

  const lastLine = state.doc.lineAt(Math.max(0, end - 1))
  const entries = Object.entries(data)
    .slice(0, 8)
    .map(([key, value]) => [key, Array.isArray(value) ? value.join('、') : String(value ?? '')])

  return Decoration.set(
    [
      Decoration.replace({ widget: new FrontmatterWidget(entries), block: true }).range(
        0,
        lastLine.to,
      ),
    ],
    true,
  )
}

export const frontmatterBlock = StateField.define({
  create: (state) => buildFrontmatterBlock(state),
  update(value, tr) {
    if (tr.docChanged || tr.selection) return buildFrontmatterBlock(tr.state)
    return value
  },
  provide: (field) => EditorView.decorations.from(field),
})

export const typoraPreview = ViewPlugin.fromClass(  class {
    constructor(view) {
      this.decorations = buildDecorations(view)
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
        this.decorations = buildDecorations(update.view)
      }
    }
  },
  { decorations: (v) => v.decorations },
)

export const typoraTheme = EditorView.theme({
  '.cm-wys-h1': {
    fontSize: '1.85em',
    fontWeight: '700',
    lineHeight: '1.35',
    paddingTop: '0.75em',
    paddingBottom: '0.15em',
  },
  '.cm-wys-h2': {
    fontSize: '1.5em',
    fontWeight: '700',
    lineHeight: '1.4',
    paddingTop: '0.7em',
    paddingBottom: '0.12em',
  },
  '.cm-wys-h3': {
    fontSize: '1.25em',
    fontWeight: '650',
    lineHeight: '1.5',
    paddingTop: '0.6em',
  },
  '.cm-wys-h4': { fontSize: '1.08em', fontWeight: '650', paddingTop: '0.5em' },
  '.cm-wys-h5': { fontSize: '1em', fontWeight: '650', paddingTop: '0.4em' },
  '.cm-wys-h6': { fontSize: '0.95em', fontWeight: '650', color: 'var(--text-dim)', paddingTop: '0.4em' },

  '.cm-wys-hmark': {
    color: 'var(--md-mark)',
    fontWeight: '400',
    fontSize: '0.62em',
    marginRight: '0.25em',
  },

  '.cm-wys-strong': { fontWeight: '700', color: 'var(--text-strong)' },
  '.cm-wys-em': { fontStyle: 'italic' },
  '.cm-wys-strike': { textDecoration: 'line-through', color: 'var(--text-dim)' },

  '.cm-wys-code': {
    fontFamily: 'var(--mono)',
    fontSize: '0.9em',
    background: 'var(--code-bg)',
    color: 'var(--code-fg)',
    borderRadius: '4px',
    padding: '0.12em 0.35em',
  },

  '.cm-wys-link': {
    color: 'var(--accent)',
    textDecoration: 'underline',
    textDecorationColor: 'var(--accent-soft)',
    textUnderlineOffset: '2px',
    cursor: 'pointer',
  },

  '.cm-wys-bullet': {
    fontWeight: '700',
    paddingRight: '0.35em',
    minWidth: '1em',
    display: 'inline-block',
    textAlign: 'center',
  },
  /* 一级实心圆点、二级空心圆、三级方块：形状区分 + 颜色区分（见 styles.css 的 --list-l1..l3） */
  '.cm-wys-bullet-1': { color: 'var(--list-l1, var(--accent))' },
  '.cm-wys-bullet-2': { color: 'var(--list-l2, var(--accent))' },
  '.cm-wys-bullet-3': { color: 'var(--list-l3, var(--accent))' },
  '.cm-wys-ordermark': { fontWeight: '600' },
  '.cm-wys-ordermark-1': { color: 'var(--list-l1, var(--accent))' },
  '.cm-wys-ordermark-2': { color: 'var(--list-l2, var(--accent))' },
  '.cm-wys-ordermark-3': { color: 'var(--list-l3, var(--accent))' },

  '.cm-wys-quote': {
    borderLeft: '3px solid var(--border-strong)',
    color: 'var(--text-dim)',
    fontStyle: 'italic',
    paddingLeft: '18px !important',
    marginLeft: '6px',
  },

  '.cm-wys-codeblock': {
    fontFamily: 'var(--mono)',
    fontSize: '0.9em',
    background: 'var(--code-block-bg)',
    lineHeight: '1.65',
  },
  '.cm-wys-codeblock-start': {
    borderTopLeftRadius: '8px',
    borderTopRightRadius: '8px',
    paddingTop: '10px',
  },
  '.cm-wys-codeblock-end': {
    borderBottomLeftRadius: '8px',
    borderBottomRightRadius: '8px',
    paddingBottom: '10px',
  },
  '.cm-wys-fence': { color: 'var(--text-faint)' },
  '.cm-wys-codeinfo': { color: 'var(--text-faint)', fontStyle: 'italic' },
  /* 代码块语法高亮配色（.cm-hl-*）定义在 styles.css，编辑器与 AI 回复共用一套 */

  '.cm-wys-hr': {
    display: 'block',
    border: 'none',
    borderTop: '1px solid var(--border)',
    margin: '0.6em 0',
  },

  '.cm-wys-img': { display: 'inline-block', maxWidth: '100%', padding: '4px 0' },
  '.cm-wys-img img': {
    maxWidth: '100%',
    borderRadius: '6px',
    display: 'block',
    border: '1px solid var(--border)',
  },
  '.cm-wys-img.is-broken': {
    color: 'var(--text-faint)',
    fontSize: '0.85em',
    background: 'var(--code-bg)',
    borderRadius: '4px',
    padding: '2px 6px',
  },

  '.cm-wys-task': {
    width: '15px',
    height: '15px',
    marginRight: '6px',
    verticalAlign: 'middle',
    accentColor: 'var(--accent)',
    cursor: 'pointer',
    position: 'relative',
    top: '-1px',
  },

  '.cm-wys-tablerow': { fontFamily: 'var(--mono)', fontSize: '0.9em' },
  '.cm-wys-pipe': { color: 'var(--text-faint)' },
  '.cm-wys-html': { color: 'var(--text-faint)' },

  '.cm-wys-table': { padding: '10px 0', overflowX: 'auto' },
  '.cm-wys-table table': {
    borderCollapse: 'collapse',
    width: '100%',
    fontSize: '0.94em',
    border: '1px solid var(--border)',
    borderRadius: '6px',
    overflow: 'hidden',
  },
  '.cm-wys-table th': {
    background: 'var(--table-head-bg, #f7f8fa)',
    fontWeight: '650',
    textAlign: 'left',
    padding: '7px 12px',
    borderBottom: '1px solid var(--border)',
    color: 'var(--text-strong)',
    whiteSpace: 'nowrap',
  },
  '.cm-wys-table td': {
    padding: '7px 12px',
    borderBottom: '1px solid var(--border)',
    verticalAlign: 'top',
    lineHeight: '1.7',
  },
  '.cm-wys-table tr:last-child td': { borderBottom: 'none' },
  '.cm-wys-table tbody tr:nth-child(even)': { background: 'var(--table-zebra, rgba(15, 23, 42, 0.028))' },
  '.cm-wys-table tbody tr:hover': { background: 'var(--table-row-hover, #fafbfc)' },
  '.cm-wys-table code': {
    fontFamily: 'var(--mono)',
    fontSize: '0.88em',
    background: 'var(--code-bg)',
    color: 'var(--code-fg)',
    borderRadius: '4px',
    padding: '0.1em 0.32em',
  },
  '.cm-wys-table a': { color: 'var(--accent)', textDecoration: 'underline', cursor: 'pointer' },
  '.cm-wys-table th, .cm-wys-table td': { cursor: 'text' },
  /* 单元格常驻 contenteditable：去掉 Chromium 原生 :focus-visible 焦点环，
     编辑态与渲染态保持完全一致的字体 / 底色 / 边框，只多出一个文本光标（对齐 Typora） */
  '.cm-wys-table th:focus, .cm-wys-table td:focus, .cm-wys-table th:focus-visible, .cm-wys-table td:focus-visible':
    { outline: 'none !important' },
  '.cm-wys-table th.is-editing, .cm-wys-table td.is-editing': {
    cursor: 'text',
    outline: 'none',
    caretColor: 'var(--accent)',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  /* 公式按整体编辑：不可进入 KaTeX 内部放置光标，选中时整块高亮 */
  '.cm-wys-table .cm-cell-math': { userSelect: 'all' },
  '.cm-wys-table th.is-context, .cm-wys-table td.is-context': {
    backgroundColor: 'var(--bg-hover, #efefee)',
  },
  '.cm-wys-table .cm-cell-math.is-display': {
    display: 'block',
    textAlign: 'center',
    padding: '2px 0',
    overflowX: 'auto',
  },
  '.cm-wys-table .cm-cell-math.is-display .katex-display': { margin: '0.15em 0' },
  '.cm-wys-table .cm-cell-math.is-inline': { display: 'inline-block', verticalAlign: 'middle' },
  '.cm-wys-table .cm-cell-math-error': {
    color: 'var(--danger, #d03050)',
    fontFamily: 'var(--mono)',
    fontSize: '0.85em',
  },

  '.cm-wys-frontmatter': {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '6px',
    margin: '4px var(--editor-pad, 28px) 10px',
    padding: '7px 10px',
    borderRadius: '7px',
    background: 'var(--bg-sidebar)',
    border: '1px solid var(--border)',
    cursor: 'pointer',
    fontSize: '0.82em',
    lineHeight: '1.6',
  },
  '.cm-wys-frontmatter-label': {
    fontWeight: '650',
    color: 'var(--text-faint)',
    letterSpacing: '0.4px',
  },
  '.cm-wys-frontmatter-chip': {
    padding: '1px 7px',
    borderRadius: '10px',
    background: 'var(--chip-bg, #fff)',
    border: '1px solid var(--border)',
    color: 'var(--text-dim)',
    maxWidth: '260px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  '.cm-wys-frontmatter-hint': {
    marginLeft: 'auto',
    color: 'var(--text-faint)',
    fontSize: '0.92em',
  },
})
