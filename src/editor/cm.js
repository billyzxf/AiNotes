import { Compartment, EditorSelection, EditorState, StateField } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { tags as t } from '@lezer/highlight'
import { typoraPreview, typoraTheme, tableBlocks, frontmatterBlock } from './typora.js'
import { anchorDecorations, anchorField, proposalTheme } from './anchors.js'
import { linkClickHandler, linkDecorations, linkTheme } from './links.js'
import { mathBlocks, mathEnter, mathInline, mathTheme } from './math.js'
import { htmlBlocks, htmlInline, htmlTheme } from './html.js'
import { mermaidBlocks, mermaidTheme } from './mermaid.js'
import { menuKeymap } from './commands.js'
import { tokenizeCode } from '../lib/codeHighlight.js'

export const modeCompartment = new Compartment()
export const fontCompartment = new Compartment()
export const codeWrapCompartment = new Compartment()

/* 代码页「适合宽度」= 自动换行：长行按窗口宽度折行，不再横向滚动。
   换行时取消 codeTheme 里的 min-width: max-content（否则内容仍按最长行撑开，不会折行）。 */
export function codeWrapExtensions(wrap) {
  if (!wrap) return []
  return [
    EditorView.lineWrapping,
    EditorView.editorAttributes.of({ class: 'cm-code-wrap' }),
    EditorView.theme({
      '&.cm-code-wrap .cm-content': { minWidth: '0' },
      '&.cm-code-wrap .cm-scroller': { overflowX: 'hidden' },
    }),
  ]
}

/* ---------------------------------------------------------------- */
/* 基础排版：Typora 式的居中阅读栏                                     */
/* ---------------------------------------------------------------- */
const baseTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'transparent',
    color: 'var(--text)',
  },
  '&.cm-focused': { outline: 'none' },

  '.cm-scroller': {
    fontFamily: 'var(--editor-font)',
    lineHeight: '1.9',
    overflowY: 'auto',
    overflowX: 'hidden',
  },
  '.cm-content': {
    // 跟随阅读区宽度自适应（默认左右各留 4% 空白），不再固定 780px；大屏 / 全屏时能铺开
    maxWidth: 'var(--editor-width, 92%)',
    margin: '0 auto',
    padding: '28px 0 45vh 0',
    caretColor: 'var(--accent)',
  },
  '.cm-line': { padding: '0 var(--editor-pad, 28px)' },

  '.cm-cursor, .cm-dropCursor': {
    borderLeft: '2px solid var(--accent)',
    marginLeft: '-1px',
  },
  '.cm-selectionBackground, ::selection': { backgroundColor: 'var(--selection)' },
  '&.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--selection)' },
  '.cm-activeLine': { backgroundColor: 'transparent' },
  '.cm-selectionMatch': { backgroundColor: 'var(--selection-match)' },

  '.cm-gutters': {
    backgroundColor: 'transparent',
    border: 'none',
    color: 'var(--text-faint)',
    fontSize: '0.82em',
    paddingLeft: '10px',
  },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text-dim)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 0' },

  '.cm-panels': { border: 'none', backgroundColor: 'transparent' },
  '.cm-panels.cm-panels-top': { borderBottom: 'none' },
  '.cm-searchMatch': { backgroundColor: 'var(--search-hit)', outline: '1px solid var(--search-hit-border)' },
  '.cm-searchMatch-selected': { backgroundColor: 'var(--search-hit-active)' },

  '.cm-tooltip': {
    border: '1px solid var(--border)',
    borderRadius: '8px',
    boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
    overflow: 'hidden',
    backgroundColor: 'var(--panel)',
  },
})

/* ---------------------------------------------------------------- */
/* 源码模式的语法配色                                                  */
/* ---------------------------------------------------------------- */
const sourceHighlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.8em', fontWeight: '700' },
  { tag: t.heading2, fontSize: '1.45em', fontWeight: '700' },
  { tag: t.heading3, fontSize: '1.22em', fontWeight: '650' },
  { tag: t.heading4, fontSize: '1.08em', fontWeight: '650' },
  { tag: t.heading5, fontWeight: '650' },
  { tag: t.heading6, fontWeight: '650', color: 'var(--text-dim)' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--text-dim)' },
  { tag: t.link, color: 'var(--accent)' },
  { tag: t.url, color: 'var(--accent-dim)' },
  { tag: t.monospace, fontFamily: 'var(--mono)' },
  { tag: t.processingInstruction, color: 'var(--md-mark)' },
  { tag: t.quote, color: 'var(--text-dim)', fontStyle: 'italic' },
  { tag: t.list, color: 'var(--accent)' },
])

/* ---------------------------------------------------------------- */
/* 编辑命令：行内包裹（Ctrl+B / Ctrl+I / Ctrl+K）                      */
/* ---------------------------------------------------------------- */
function wrapWith(view, before, after = before, placeholder = '') {
  const { state } = view
  const spec = state.changeByRange((range) => {
    if (range.empty) {
      return {
        changes: { from: range.from, insert: before + placeholder + after },
        range: EditorSelection.cursor(range.from + before.length + placeholder.length),
      }
    }
    return {
      changes: [
        { from: range.from, insert: before },
        { from: range.to, insert: after },
      ],
      range: EditorSelection.range(range.from + before.length, range.to + before.length),
    }
  })
  view.dispatch(spec)
  view.focus()
}

export function inlineCommands() {
  return [
    { key: 'Mod-b', run: (view) => (wrapWith(view, '**', '**', '粗体'), true) },
    { key: 'Mod-i', run: (view) => (wrapWith(view, '*', '*', '斜体'), true) },
    { key: 'Mod-k', run: (view) => (wrapWith(view, '[', '](url)', '链接文字'), true) },
    { key: 'Mod-`', run: (view) => (wrapWith(view, '`', '`', '代码'), true) },
  ]
}

/* ---------------------------------------------------------------- */
/* 大纲提取                                                          */
/* ---------------------------------------------------------------- */
export function extractOutline(doc) {
  const items = []
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i)
    const text = line.text
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(text)
    if (!m) continue
    const title = stripInlineMarkdown(m[2])
    if (!title) continue
    items.push({ level: m[1].length, title, line: i, pos: line.from })
  }
  return items
}

function stripInlineMarkdown(text) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .trim()
}

/* ---------------------------------------------------------------- */
/* 纯文本 / 代码文件编辑（非 Markdown）：整篇按 highlight.js 上色         */
/* ---------------------------------------------------------------- */
const codeTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'transparent',
    color: 'var(--text)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--mono)',
    lineHeight: '1.7',
    overflow: 'auto',
  },
  '.cm-content': {
    padding: '16px 0 40vh 0',
    caretColor: 'var(--accent)',
    minWidth: 'max-content',
  },
  '.cm-line': { padding: '0 24px 0 10px' },
  '.cm-cursor, .cm-dropCursor': {
    borderLeft: '2px solid var(--accent)',
    marginLeft: '-1px',
  },
  '.cm-selectionBackground, ::selection': { backgroundColor: 'var(--selection)' },
  '&.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--selection)' },
  '.cm-activeLine': { backgroundColor: 'rgba(58, 109, 240, 0.05)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--selection-match)' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    border: 'none',
    borderRight: '1px solid var(--border)',
    color: 'var(--text-faint)',
    fontSize: '0.82em',
    paddingLeft: '8px',
  },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text-dim)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 0' },
  '.cm-searchMatch': { backgroundColor: 'var(--search-hit)', outline: '1px solid var(--search-hit-border)' },
  '.cm-searchMatch-selected': { backgroundColor: 'var(--search-hit-active)' },
  '.cm-tooltip': {
    border: '1px solid var(--border)',
    borderRadius: '8px',
    boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
    overflow: 'hidden',
    backgroundColor: 'var(--panel)',
  },
})

function buildCodeDecorations(doc, lang) {
  if (!lang) return Decoration.none
  const text = doc.toString()
  const spans = tokenizeCode(text, lang)
  if (!spans.length) return Decoration.none
  const decos = []
  for (const span of spans) {
    if (span.to <= span.from) continue
    decos.push(
      Decoration.mark({ class: `cm-hl cm-hl-${span.bucket}` }).range(span.from, span.to),
    )
  }
  return decos.length ? Decoration.set(decos, true) : Decoration.none
}

function codeHighlightField(lang) {
  return StateField.define({
    create(state) {
      return buildCodeDecorations(state.doc, lang)
    },
    update(value, tr) {
      if (!tr.docChanged) return value
      return buildCodeDecorations(tr.newDoc, lang)
    },
  })
}

/* ---------------------------------------------------------------- */
/* 组装扩展                                                          */
/* ---------------------------------------------------------------- */
export function modeExtensions(mode, { onChange, onCursor, onOutline, onSelection } = {}) {
  const shared = [
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        if (onChange) onChange(update.state.doc.toString())
        if (onOutline) onOutline(extractOutline(update.state.doc))
      }
      if ((update.selectionSet || update.docChanged) && onCursor) {
        const head = update.state.selection.main.head
        const line = update.state.doc.lineAt(head)
        onCursor({ line: line.number, col: head - line.from + 1 })
      }
      if ((update.selectionSet || update.docChanged) && onSelection) {
        const { from, to } = update.state.selection.main
        onSelection({ from, to, text: update.state.doc.sliceString(from, to) })
      }
    }),
  ]

  if (mode === 'source') {
    return [
      lineNumbers(),
      highlightActiveLine(),
      syntaxHighlighting(sourceHighlight),
      ...shared,
    ]
  }

  return [
    typoraPreview,
    tableBlocks,
    frontmatterBlock,
    mathBlocks,
    mathInline,
    mathTheme,
    htmlBlocks,
    htmlInline,
    htmlTheme,
    mermaidBlocks,
    mermaidTheme,
    typoraTheme,
    linkDecorations,
    linkTheme,
    linkClickHandler,
    ...shared,
  ]
}

export function createState(
  content,
  { mode, fontSize, onChange, onCursor, onOutline, onSelection, onPickImage },
) {
  return EditorState.create({
    doc: content,
    extensions: [
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      highlightSpecialChars(),
      EditorView.lineWrapping,
      indentOnInput(),
      bracketMatching(),
      rectangularSelection(),
      crosshairCursor(),
      highlightSelectionMatches(),
      markdown({ base: markdownLanguage, addKeymap: true }),
      keymap.of([
        { key: 'Enter', run: mathEnter },
        ...inlineCommands(),
        ...menuKeymap({ onPickImage }),
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
        indentWithTab,
      ]),
      baseTheme,
      // 提案锚点两种模式都要有：审核状态和编辑模式无关
      anchorField,
      anchorDecorations,
      proposalTheme,
      modeCompartment.of(modeExtensions(mode, { onChange, onCursor, onOutline, onSelection })),
      fontCompartment.of(EditorView.theme({ '&': { fontSize: `${fontSize}px` } })),
    ],
  })
}

/**
 * 代码 / 纯文本编辑器的 state：没有 Markdown 解析与所见即所得装饰，
 * 保留行号、括号匹配、搜索、缩进，并按扩展名对应的语言用 highlight.js 上色。
 */
export function createCodeState(
  content,
  { lang = '', fontSize = 13.5, wrap = false, onChange, onCursor, onSelection } = {},
) {
  const decorations = codeHighlightField(lang)
  return EditorState.create({
    doc: content ?? '',
    extensions: [
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      highlightSpecialChars(),
      indentOnInput(),
      bracketMatching(),
      rectangularSelection(),
      crosshairCursor(),
      highlightSelectionMatches(),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      codeTheme,
      codeWrapCompartment.of(codeWrapExtensions(wrap)),
      lineNumbers(),
      highlightActiveLine(),
      anchorField,
      decorations,
      EditorView.decorations.from(decorations),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && onChange) onChange(update.state.doc.toString())
        if ((update.selectionSet || update.docChanged) && onCursor) {
          const head = update.state.selection.main.head
          const line = update.state.doc.lineAt(head)
          onCursor({ line: line.number, col: head - line.from + 1 })
        }
        if ((update.selectionSet || update.docChanged) && onSelection) {
          const { from, to } = update.state.selection.main
          onSelection({ from, to, text: update.state.doc.sliceString(from, to) })
        }
      }),
      fontCompartment.of(EditorView.theme({ '&': { fontSize: `${fontSize}px` } })),
    ],
  })
}

export { baseTheme }
