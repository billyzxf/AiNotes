import { EditorSelection } from '@codemirror/state'

/* ------------------------------------------------------------------ */
/* 右键菜单用的 Markdown 编辑命令                                       */
/*                                                                     */
/* 每个命令拆成两层：                                                    */
/*   specXxx(state, ...) → 纯函数，返回 CodeMirror 的 TransactionSpec；   */
/*   cmdXxx(view, ...)   → 负责 dispatch 并把焦点还给编辑器。            */
/* 这样纯逻辑能直接在 scripts/selftest.mjs 里用 EditorState 验证。        */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */
function mainOf(state) {
  return state.selection.main
}

function selectionOf(state) {
  return state.selection.main
}

/** 对一行文本，按点击位置（字符下标）找出所在的词：英文/数字/下划线算一类，连续汉字算一类 */
export function wordRangeInLine(text, idx) {
  if (!text) return null
  const isLatin = (ch) => /[A-Za-z0-9_]/.test(ch)
  const isCjk = (ch) => /[\u3400-\u9fff\uf900-\ufaff]/.test(ch)
  const classOf = (ch) => (isLatin(ch) ? 1 : isCjk(ch) ? 2 : 0)

  let pivot = -1
  if (idx > 0 && idx <= text.length && classOf(text[idx - 1])) pivot = idx - 1
  else if (idx >= 0 && idx < text.length && classOf(text[idx])) pivot = idx
  if (pivot === -1) return null

  const cls = classOf(text[pivot])
  let start = pivot
  let end = pivot + 1
  while (start > 0 && classOf(text[start - 1]) === cls) start--
  while (end < text.length && classOf(text[end]) === cls) end++
  return [start, end]
}

/** 右键点在某处时，按 Typora 的习惯决定新的选区：已有选区包含点击位置就不动，否则选中点击处的词或放光标 */
export function contextSelectionSpec(state, pos) {
  if (typeof pos !== 'number' || Number.isNaN(pos)) return null
  const main = mainOf(state)
  if (!main.empty && pos >= main.from && pos <= main.to) return null
  const safe = Math.min(Math.max(pos, 0), state.doc.length)
  const line = state.doc.lineAt(safe)
  const idx = safe - line.from
  const word = wordRangeInLine(line.text, idx)
  if (word) {
    return { selection: { anchor: line.from + word[0], head: line.from + word[1] } }
  }
  return { selection: { anchor: safe } }
}

/** 选区覆盖的行（选区正好停在下一行行首时，不算下一行） */
function selectedLineBounds(state) {
  const main = mainOf(state)
  const doc = state.doc
  const startLine = doc.lineAt(main.from)
  let endLine = doc.lineAt(main.to)
  if (endLine.number > startLine.number && main.to === endLine.from) {
    endLine = doc.line(endLine.number - 1)
  }
  return { startLine, endLine }
}

/**
 * 把选区位置映射过一组「行首替换」编辑：每个 edit 只替换行首前缀 [from, to) 为 insert。
 * 这样改前缀后光标不会乱跳。
 */
function mapPosThroughStartEdits(pos, edits) {
  let delta = 0
  let mapped = pos
  for (const edit of edits) {
    if (pos < edit.from) break
    const removed = edit.to - edit.from
    const added = edit.insert.length
    if (pos <= edit.to) {
      mapped = edit.from + delta + added
    } else {
      mapped = pos + delta + added - removed
    }
    delta += added - removed
  }
  return mapped
}

function buildLineSpec(state, edits) {
  if (!edits.length) return null
  const main = mainOf(state)
  const sorted = [...edits].sort((a, b) => a.from - b.from || a.to - b.to)
  return {
    changes: sorted.map((e) => ({ from: e.from, to: e.to, insert: e.insert })),
    selection: {
      anchor: mapPosThroughStartEdits(main.from, sorted),
      head: mapPosThroughStartEdits(main.to, sorted),
    },
  }
}

function pickSelection(base, { selectFrom = null, selectTo = null, cursorAt = null }, blockLength) {
  if (selectFrom != null && selectTo != null) {
    return { anchor: base + selectFrom, head: base + selectTo }
  }
  if (cursorAt != null) return { anchor: base + cursorAt }
  return { anchor: base + blockLength }
}

/* ------------------------------------------------------------------ */
/* 行内格式：加粗 / 斜体 / 删除线 / 行内代码 / 链接                      */
/* ------------------------------------------------------------------ */
export function specToggleWrap(state, before, after = before, placeholder = '') {
  const main = mainOf(state)
  if (main.empty) {
    const pos = main.from
    const text = `${before}${placeholder}${after}`
    return {
      changes: { from: pos, insert: text },
      selection: placeholder
        ? { anchor: pos + before.length, head: pos + before.length + placeholder.length }
        : { anchor: pos + before.length },
    }
  }

  const doc = state.doc
  const selected = doc.sliceString(main.from, main.to)

  // 1) 选区本身带着标记：**文字**
  if (
    selected.length >= before.length + after.length &&
    selected.startsWith(before) &&
    selected.endsWith(after)
  ) {
    const inner = selected.slice(before.length, selected.length - after.length)
    const innerLen = inner.length
    return {
      changes: { from: main.from, to: main.to, insert: inner },
      selection: { anchor: main.from, head: main.from + innerLen },
    }
  }

  // 2) 选区外侧紧挨着标记：在 **文字** 里
  const beforeText = doc.sliceString(Math.max(0, main.from - before.length), main.from)
  const afterText = doc.sliceString(main.to, Math.min(doc.length, main.to + after.length))
  if (beforeText === before && afterText === after) {
    const removed = before.length
    return {
      changes: [
        { from: main.from - removed, to: main.from, insert: '' },
        { from: main.to, to: main.to + after.length, insert: '' },
      ],
      selection: { anchor: main.from - removed, head: main.to - removed },
    }
  }

  // 3) 包裹选区
  return {
    changes: [
      { from: main.from, insert: before },
      { from: main.to, insert: after },
    ],
    selection: { anchor: main.from + before.length, head: main.to + before.length },
  }
}

export function specLink(state) {
  const main = mainOf(state)
  if (main.empty) {
    const insert = '[链接文字](url)'
    return {
      changes: { from: main.from, insert },
      selection: { anchor: main.from + 1, head: main.from + 5 },
    }
  }
  const selected = state.doc.sliceString(main.from, main.to)
  return {
    changes: { from: main.from, to: main.to, insert: `[${selected}](url)` },
    selection: { anchor: main.from + selected.length + 3, head: main.from + selected.length + 6 },
  }
}

/* ------------------------------------------------------------------ */
/* 行级结构：引用 / 无序列表 / 有序列表 / 任务列表                       */
/* ------------------------------------------------------------------ */
const LINE_PREFIX_PATTERNS = {
  quote: /^>\s?/,
  ul: /^[-*+]\s+/,
  ol: /^\d+[.)]\s+/,
  task: /^[-*+]\s+\[[ xX]\]\s+/,
}

const ANY_LIST_MARKER = /^([-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/

export function specLinePrefix(state, kind) {
  const re = LINE_PREFIX_PATTERNS[kind]
  if (!re) return null
  const { startLine, endLine } = selectedLineBounds(state)
  const lines = []
  for (let n = startLine.number; n <= endLine.number; n++) lines.push(state.doc.line(n))

  const nonEmpty = lines.filter((line) => line.text.trim() !== '')
  const target = nonEmpty.length ? nonEmpty : lines
  const allHave = target.length > 0 && target.every((line) => re.test(line.text))

  const edits = []
  let counter = 1
  for (const line of lines) {
    const match = re.exec(line.text)
    if (allHave) {
      if (match) edits.push({ from: line.from, to: line.from + match[0].length, insert: '' })
      continue
    }
    if (line.text.trim() === '') continue

    if (kind === 'quote') {
      // 已经引用过的行不再叠加 >（混合选区时保持原样）
      if (match) continue
      edits.push({ from: line.from, to: line.from, insert: '> ' })
      continue
    }

    // 任务列表：已经是任务项的行保留勾选状态
    if (kind === 'task' && match) continue

    let removeLen = 0
    const other = ANY_LIST_MARKER.exec(line.text)
    if (other) removeLen = other[0].length

    let prefix = '- '
    if (kind === 'ol') prefix = `${counter++}. `
    else if (kind === 'task') prefix = '- [ ] '
    edits.push({ from: line.from, to: line.from + removeLen, insert: prefix })
  }
  return buildLineSpec(state, edits)
}

/* ------------------------------------------------------------------ */
/* 段落 / 标题                                                         */
/* ------------------------------------------------------------------ */
export function specHeading(state, level) {
  const { startLine, endLine } = selectedLineBounds(state)
  const want = Math.max(0, Math.min(6, Number(level) || 0))
  const edits = []
  for (let n = startLine.number; n <= endLine.number; n++) {
    const line = state.doc.line(n)
    const match = /^#{1,6}\s+/.exec(line.text)
    const removeLen = match ? match[0].length : 0
    if (want === 0) {
      if (removeLen) edits.push({ from: line.from, to: line.from + removeLen, insert: '' })
      continue
    }
    const prefix = `${'#'.repeat(want)} `
    if (removeLen === prefix.length) continue
    edits.push({ from: line.from, to: line.from + removeLen, insert: prefix })
  }
  return buildLineSpec(state, edits)
}

export function specParagraph(state, where = 'below') {
  const main = mainOf(state)
  const doc = state.doc
  if (where === 'above') {
    const line = doc.lineAt(main.from)
    return { changes: { from: line.from, insert: '\n' }, selection: { anchor: line.from } }
  }
  const line = doc.lineAt(main.to)
  return { changes: { from: line.to, insert: '\n' }, selection: { anchor: line.to + 1 } }
}

/* ------------------------------------------------------------------ */
/* 块级插入                                                            */
/* ------------------------------------------------------------------ */
/**
 * 在光标所在行之后插入一块独立内容（空行隔开）；若光标行本身是空行，就直接替换这一行。
 * selectFrom/selectTo/cursorAt 是相对 block 起点的偏移。
 */
export function specInsertBlock(state, block, options = {}) {
  const main = mainOf(state)
  const doc = state.doc
  const line = doc.lineAt(main.to)

  if (line.text.trim() === '') {
    const base = line.from
    return {
      changes: { from: line.from, to: line.to, insert: block },
      selection: pickSelection(base, options, block.length),
    }
  }

  const pos = line.to
  const lead = pos > 0 ? '\n\n' : ''
  const trail = pos < doc.length ? '\n\n' : ''
  const insert = lead + block + trail
  const base = pos + lead.length
  return {
    changes: { from: pos, insert },
    selection: pickSelection(base, options, block.length),
  }
}

/** 非空选区用块包起来；空选区由调用方走 specInsertBlock */
export function specWrapAsBlock(state, opener, closer) {
  const main = mainOf(state)
  if (main.empty) return null
  const doc = state.doc
  const selected = doc.sliceString(main.from, main.to)
  const prevChar = main.from > 0 ? doc.sliceString(main.from - 1, main.from) : '\n'
  const nextChar = main.to < doc.length ? doc.sliceString(main.to, main.to + 1) : '\n'
  const lead = prevChar === '\n' ? '' : '\n'
  const trail = nextChar === '\n' ? '' : '\n'
  const text = `${lead}${opener}\n${selected}\n${closer}${trail}`
  const contentStart = main.from + lead.length + opener.length + 1
  return {
    changes: { from: main.from, to: main.to, insert: text },
    selection: { anchor: contentStart, head: contentStart + selected.length },
  }
}

const TABLE_SKELETON = ['| 列 1 | 列 2 | 列 3 |', '| --- | --- | --- |', '|  |  |  |', '|  |  |  |'].join('\n')

export function specTable(state) {
  const firstCell = TABLE_SKELETON.indexOf('列 1')
  return specInsertBlock(state, TABLE_SKELETON, {
    selectFrom: firstCell,
    selectTo: firstCell + '列 1'.length,
  })
}

export function specCodeBlock(state) {
  const main = mainOf(state)
  if (main.empty) {
    return specInsertBlock(state, '```\n\n```', { cursorAt: 4 })
  }
  return specWrapAsBlock(state, '```', '```')
}

export function specMathBlock(state) {
  const main = mainOf(state)
  if (main.empty) {
    return specInsertBlock(state, '$$\n\n$$', { cursorAt: 3 })
  }
  return specWrapAsBlock(state, '$$', '$$')
}

export function specImage(state, { alt = '图片', rel = '' } = {}) {
  const safeAlt = String(alt || '').replace(/[\[\]\r\n]/g, ' ').trim() || '图片'
  const target = /[\s()]/.test(rel) ? `<${rel}>` : rel
  const markdown = `![${safeAlt}](${target})`
  return specInsertBlock(state, markdown)
}

/* ------------------------------------------------------------------ */
/* 插入：脚注 / 链接引用 / 目录 / Front Matter                          */
/* ------------------------------------------------------------------ */
function appendDefinition(text, documentLength, definition) {
  if (!text.length) return definition
  const sep = text.endsWith('\n') ? '\n' : '\n\n'
  return sep + definition
}

export function specFootnote(state) {
  const main = mainOf(state)
  const text = state.doc.toString()
  const nums = [...text.matchAll(/\[\^(\d+)\]/g)].map((m) => Number(m[1]))
  const n = (nums.length ? Math.max(...nums) : 0) + 1
  const ref = `[^${n}]`
  const hasDefinition = new RegExp(`\\[\\^${n}\\]:`).test(text)
  const changes = [{ from: main.from, to: main.to, insert: ref }]
  let definitionStart = null
  if (!hasDefinition) {
    const prefix = `[^${n}]: `
    const body = '脚注内容'
    const appended = appendDefinition(text, state.doc.length, prefix + body)
    changes.push({
      from: state.doc.length,
      to: state.doc.length,
      insert: appended,
    })
    // 定义追加在文档末尾：起点 = 原长度 + 分隔符长度 + 前缀长度
    const sepLen = appended.length - (prefix.length + body.length)
    definitionStart = state.doc.length + sepLen + prefix.length
  }
  return {
    changes,
    selection: definitionStart != null
      ? { anchor: definitionStart, head: definitionStart + '脚注内容'.length }
      : { anchor: main.from + ref.length },
    scrollIntoView: definitionStart != null,
  }
}

export function specLinkRef(state) {
  const main = mainOf(state)
  const text = state.doc.toString()
  const nums = [...text.matchAll(/^\[(\d+)\]:/gm)].map((m) => Number(m[1]))
  const n = (nums.length ? Math.max(...nums) : 0) + 1
  const selected = main.empty ? '' : state.doc.sliceString(main.from, main.to)
  const label = selected || '链接文字'
  const inserted = `[${label}][${n}]`
  const changes = [{ from: main.from, to: main.to, insert: inserted }]
  const hasDefinition = new RegExp(`^\\[${n}\\]:`, 'm').test(text)
  if (!hasDefinition) {
    changes.push({
      from: state.doc.length,
      to: state.doc.length,
      insert: appendDefinition(text, state.doc.length, `[${n}]: https://`),
    })
  }
  const selection = selected
    ? { anchor: main.from + inserted.length }
    : { anchor: main.from + 1, head: main.from + 1 + label.length }
  return { changes, selection }
}

export function specFrontmatter(state, title = '') {
  const text = state.doc.toString()
  if (/^---\r?\n/.test(text)) {
    const first = state.doc.line(1)
    return { selection: { anchor: first.from }, scrollIntoView: true }
  }
  const safeTitle = String(title || '').replace(/[\r\n]/g, ' ').trim() || '标题'
  const block = `---\ntitle: ${safeTitle}\n---\n`
  const insert = text.length ? `${block}\n` : block
  const titleStart = 4 + 'title: '.length
  return {
    changes: { from: 0, to: 0, insert },
    selection: { anchor: titleStart, head: titleStart + safeTitle.length },
    scrollIntoView: true,
  }
}

/* ------------------------------------------------------------------ */
/* 选区操作（走系统剪贴板，由调用方注入 clip 接口，方便测试）             */
/* ------------------------------------------------------------------ */
export async function copySelection(view, clip) {
  const { from, to } = selectionOf(view.state)
  if (from === to) return false
  await clip.writeText(view.state.doc.sliceString(from, to))
  view.focus()
  return true
}

export async function cutSelection(view, clip) {
  const { from, to } = selectionOf(view.state)
  if (from === to) return false
  const text = view.state.doc.sliceString(from, to)
  await clip.writeText(text)
  view.dispatch({ changes: { from, to, insert: '' }, selection: { anchor: from } })
  view.focus()
  return true
}

export async function pasteIntoSelection(view, clip, { getImage } = {}) {
  const raw = await clip.readText()
  if (typeof raw === 'string' && raw !== '') {
    const text = raw.replace(/\r\n?/g, '\n')
    const { from, to } = selectionOf(view.state)
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
    })
    view.focus()
    return 'text'
  }
  // 剪贴板里没有文字：尝试当作图片（截图 / 复制的图片）保存并插入
  if (typeof getImage === 'function') {
    const image = await getImage()
    if (image?.rel) {
      cmdImage(view, { alt: image.name || '图片', rel: image.rel })
      return 'image'
    }
  }
  view.focus()
  return false
}

export function deleteSelection(view) {
  const { from, to } = selectionOf(view.state)
  if (from === to) return false
  view.dispatch({ changes: { from, to, insert: '' }, selection: { anchor: from } })
  view.focus()
  return true
}

/* ------------------------------------------------------------------ */
/* 命令包装：操作真实 EditorView                                        */
/* ------------------------------------------------------------------ */
function runSpec(view, spec) {
  if (!spec) return false
  view.dispatch(spec)
  view.focus()
  return true
}

export const cmdBold = (view) => runSpec(view, specToggleWrap(view.state, '**', '**', '粗体'))
export const cmdItalic = (view) => runSpec(view, specToggleWrap(view.state, '*', '*', '斜体'))
export const cmdStrike = (view) => runSpec(view, specToggleWrap(view.state, '~~', '~~', '删除线'))
export const cmdInlineCode = (view) => runSpec(view, specToggleWrap(view.state, '`', '`', '代码'))
export const cmdLink = (view) => runSpec(view, specLink(view.state))

export const cmdQuote = (view) => runSpec(view, specLinePrefix(view.state, 'quote'))
export const cmdUl = (view) => runSpec(view, specLinePrefix(view.state, 'ul'))
export const cmdOl = (view) => runSpec(view, specLinePrefix(view.state, 'ol'))
export const cmdTask = (view) => runSpec(view, specLinePrefix(view.state, 'task'))

export const cmdParagraph = (view) => runSpec(view, specHeading(view.state, 0))
export const cmdHeading = (level) => (view) => runSpec(view, specHeading(view.state, level))

export const cmdParagraphAbove = (view) => runSpec(view, specParagraph(view.state, 'above'))
export const cmdParagraphBelow = (view) => runSpec(view, specParagraph(view.state, 'below'))

export const cmdTable = (view) => runSpec(view, specTable(view.state))
export const cmdCodeBlock = (view) => runSpec(view, specCodeBlock(view.state))
export const cmdMathBlock = (view) => runSpec(view, specMathBlock(view.state))
export const cmdHr = (view) => runSpec(view, specInsertBlock(view.state, '---'))
export const cmdToc = (view) => runSpec(view, specInsertBlock(view.state, '[TOC]'))
export const cmdImage = (view, image) => runSpec(view, specImage(view.state, image))
export const cmdFootnote = (view) => runSpec(view, specFootnote(view.state))
export const cmdLinkRef = (view) => runSpec(view, specLinkRef(view.state))
export const cmdFrontmatter = (view, title) => runSpec(view, specFrontmatter(view.state, title))

/* ------------------------------------------------------------------ */
/* 快捷键（菜单里标出来的那些，与 Typora 对齐）                          */
/* ------------------------------------------------------------------ */
export function menuKeymap({ onPickImage } = {}) {
  const keys = [
    { key: 'Mod-t', run: (view) => runSpec(view, specTable(view.state)) },
    { key: 'Mod-Shift-k', run: (view) => runSpec(view, specCodeBlock(view.state)) },
    { key: 'Mod-Shift-m', run: (view) => runSpec(view, specMathBlock(view.state)) },
    {
      key: 'Mod-Shift-i',
      run: () => {
        if (typeof onPickImage !== 'function') return false
        onPickImage()
        return true
      },
    },
  ]
  for (let n = 0; n <= 6; n++) {
    keys.push({
      key: `Mod-${n}`,
      run: (view) => runSpec(view, specHeading(view.state, n)),
    })
  }
  return keys
}

/* 方便外部直接拿到 EditorSelection 构造（少数需要的地方） */
export { EditorSelection }
