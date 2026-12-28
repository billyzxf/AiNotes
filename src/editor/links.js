import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { StateEffect } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import {
  INLINE_TAG_RE,
  WIKILINK_RE,
  parseLinkTarget,
  splitFrontmatter,
} from '../../shared/semantics.mjs'

/* [[双链]] 与 #标签 的编辑器装饰。
   规则和 Typora 一致：光标不在的那一行，双链渲染成可点的链接；
   光标进入该行就露出原始的 [[...]]，方便改。
   正则和主进程索引用的是同一份（shared/semantics.mjs），
   所以「编辑器里看到的链接」和「反链面板统计的链接」永远对得上。 */

let handlers = { onOpenLink: null, onOpenTag: null, onOpenMdLink: null }
let resolveTarget = () => null

export function setLinkHandlers(next) {
  handlers = { ...handlers, ...next }
}

/** 普通 Markdown 链接统一入口（表格单元格、内联 HTML、正文链接共用） */
export function openMarkdownTarget(href) {
  if (!href || !handlers.onOpenMdLink) return
  handlers.onOpenMdLink(href)
}

/** 光标处若有 [文字](url) 链接，取出其中的 URL（排除图片语法） */
export function linkHrefAt(view, pos) {
  let node = syntaxTree(view.state).resolveInner(pos, -1)
  for (let cur = node; cur; cur = cur.parent) {
    if (cur.name === 'Image') return ''
    if (cur.name === 'Link') {
      let url = ''
      for (let child = cur.node.firstChild; child; child = child.nextSibling) {
        if (child.name === 'URL') {
          url = view.state.doc.sliceString(child.from, child.to).trim()
          break
        }
      }
      if (url.startsWith('<') && url.endsWith('>')) url = url.slice(1, -1)
      return url
    }
  }
  return ''
}

export function setLinkResolver(fn) {
  resolveTarget = typeof fn === 'function' ? fn : () => null
}

/* 库索引是异步扫出来的：编辑器第一次渲染时笔记清单还是空的，
   双链会先被当成「未创建」。索引到位后（或新建了笔记）要主动通知编辑器重算装饰，
   这个 effect 就是干这个的——它不带任何数据，只是触发一次重建。 */
export const refreshLinksEffect = StateEffect.define()

class WikiLinkWidget extends WidgetType {
  constructor(target, label, exists) {
    super()
    this.target = target
    this.label = label
    this.exists = exists
  }

  eq(other) {
    return other.target === this.target && other.label === this.label && other.exists === this.exists
  }

  toDOM() {
    const span = document.createElement('span')
    span.className = `cm-wikilink${this.exists ? '' : ' is-missing'}`
    span.setAttribute('data-link', this.target)
    span.title = this.exists
      ? `Ctrl + 点击打开「${this.target}」`
      : `Ctrl + 点击新建「${this.target}」`
    span.textContent = this.label
    return span
  }

  ignoreEvent() {
    return false
  }
}

const CODE_NODES = new Set(['FencedCode', 'CodeBlock', 'InlineCode', 'CodeText', 'Comment', 'HTMLBlock'])

function buildLinkDecorations(view) {
  const { state } = view
  const decos = []

  const activeLines = new Set()
  for (const range of state.selection.ranges) {
    const a = state.doc.lineAt(range.from).number
    const b = state.doc.lineAt(range.to).number
    for (let n = a; n <= b; n++) activeLines.add(n)
  }

  // frontmatter 里的内容不参与双链和标签，和主进程索引保持一致
  const frontmatterEnd = splitFrontmatter(state.doc.sliceString(0, 20000)).end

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

  for (const range of view.visibleRanges) {
    const from = Math.max(frontmatterEnd, state.doc.lineAt(range.from).from)
    const to = state.doc.lineAt(range.to).to
    if (to <= from) continue
    const text = state.doc.sliceString(from, to)

    const linkRe = new RegExp(WIKILINK_RE.source, 'g')
    let match
    while ((match = linkRe.exec(text))) {
      const start = from + match.index
      const end = start + match[0].length
      if (inCode(start) || inCode(end - 1)) continue
      const parsed = parseLinkTarget(match[2])
      if (!parsed.target) continue
      const line = state.doc.lineAt(start).number
      const isActive = activeLines.has(line) || parsed.embed
      if (isActive) {
        decos.push(
          Decoration.mark({
            class: 'cm-wikilink-raw',
            attributes: { 'data-link': parsed.target },
          }).range(start, end),
        )
      } else {
        decos.push(
          Decoration.replace({
            widget: new WikiLinkWidget(
              parsed.target,
              parsed.alias || parsed.target,
              Boolean(resolveTarget(parsed.target)),
            ),
          }).range(start, end),
        )
      }
    }

    const tagRe = new RegExp(INLINE_TAG_RE.source, 'g')
    while ((match = tagRe.exec(text))) {
      // 匹配串可能带前导空白，# 的位置要减掉标签本身和 #
      const hashPos = from + match.index + (match[0].length - match[1].length - 1)
      const end = hashPos + match[1].length + 1
      if (inCode(hashPos) || inCode(end - 1)) continue
      decos.push(
        Decoration.mark({
          class: 'cm-tag',
          attributes: { 'data-tag': match[1] },
        }).range(hashPos, end),
      )
    }
  }

  return Decoration.set(decos, true)
}

export const linkDecorations = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildLinkDecorations(view)
    }

    update(update) {
      const treeChanged = syntaxTree(update.state) !== syntaxTree(update.startState)
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        treeChanged ||
        update.transactions.some((tr) => tr.effects.length)
      ) {
        this.decorations = buildLinkDecorations(update.view)
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
)

/**
 * 链接点击规则：
 * - 普通 Markdown 链接（带 data-md-href 的渲染标记 / 表格里的 <a>）：直接单击即跳转；
 *   光标所在行露出源码时，Ctrl / Cmd + 点击也可跳转。
 * - [[双链]] 与 #标签：保持 Ctrl / Cmd + 点击跳转，避免误触新建笔记。
 */
export const linkClickHandler = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (event.button !== 0) return false
    const target = event.target instanceof Element ? event.target : null
    if (!target) return false

    const mdEl = target.closest('[data-md-href]')
    if (mdEl) {
      const href = mdEl.getAttribute('data-md-href') || ''
      if (href) {
        event.preventDefault()
        event.stopPropagation()
        openMarkdownTarget(href)
        return true
      }
    }

    if (!event.ctrlKey && !event.metaKey) return false

    if (!mdEl) {
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
      if (typeof pos === 'number') {
        const href = linkHrefAt(view, pos)
        if (href) {
          event.preventDefault()
          event.stopPropagation()
          openMarkdownTarget(href)
          return true
        }
      }
    }

    const element = target.closest('[data-link],[data-tag]')
    if (!element) return false
    const link = element.getAttribute('data-link')
    const tag = element.getAttribute('data-tag')
    event.preventDefault()
    if (link && handlers.onOpenLink) {
      handlers.onOpenLink(link)
      return true
    }
    if (tag && handlers.onOpenTag) {
      handlers.onOpenTag(tag)
      return true
    }
    return false
  },
})

export const linkTheme = EditorView.theme({
  '.cm-wikilink': {
    color: 'var(--accent)',
    cursor: 'pointer',
    borderBottom: '1px solid var(--accent-soft)',
    paddingBottom: '1px',
  },
  '.cm-wikilink.is-missing': {
    color: 'var(--text-dim)',
    borderBottom: '1px dashed var(--border-strong)',
  },
  '.cm-wikilink-raw': { color: 'var(--accent)' },
  '.cm-tag': { color: 'var(--accent-dim)', cursor: 'pointer' },
})
