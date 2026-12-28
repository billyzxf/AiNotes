import { WidgetType } from '@codemirror/view'
import { resolveAsset } from '../lib/asset.js'
import {
  deleteTableColumn,
  deleteTableRow,
  findTableAtLine,
  insertTableColumn,
  insertTableRow,
  parseTableText,
  serializeTable,
  setTableCell,
  setTableColumnAlign,
  updateRowLineText,
} from '../lib/tableModel.mjs'
import { renderCellInlineHtml } from '../lib/tableRender.mjs'
import { openMarkdownTarget } from './links.js'

/* 资源路径解析挪到了 src/lib/asset.js（HTML 内联片段也要用），这里转出去保持旧引用可用 */
export { setAssetBase, resolveAsset } from '../lib/asset.js'

/* ![alt](src "title") */
function parseImage(raw) {
  const m = /^!\[([^\]]*)\]\(\s*(<[^>]*>|[^\s)]+)(?:\s+["'][^"']*["'])?\s*\)$/.exec(raw.trim())
  if (!m) return { alt: '', src: '' }
  return { alt: m[1].trim(), src: m[2].trim().replace(/^<|>$/g, '') }
}

export class ImageWidget extends WidgetType {
  constructor(raw) {
    super()
    this.raw = raw
  }

  eq(other) {
    return other.raw === this.raw
  }

  toDOM() {
    const wrap = document.createElement('span')
    wrap.className = 'cm-wys-img'
    const { alt, src } = parseImage(this.raw)
    if (!src) {
      wrap.classList.add('is-broken')
      wrap.textContent = '图片语法无法解析'
      return wrap
    }
    const img = document.createElement('img')
    img.alt = alt
    /* 记住 Markdown 里的原始地址：右键菜单「复制图片 / 复制路径 / 另存为」都要用 */
    img.dataset.src = src
    img.dataset.alt = alt || ''
    img.src = resolveAsset(src)
    img.onerror = () => {
      wrap.classList.add('is-broken')
      wrap.textContent = `图片无法加载：${src}`
    }
    wrap.appendChild(img)
    return wrap
  }

  ignoreEvent() {
    return true
  }
}

export class TaskWidget extends WidgetType {
  constructor(checked, pos) {
    super()
    this.checked = checked
    this.pos = pos
  }

  eq(other) {
    return other.checked === this.checked && other.pos === this.pos
  }

  toDOM(view) {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = 'cm-wys-task'
    box.checked = this.checked
    box.addEventListener('mousedown', (e) => e.preventDefault())
    box.addEventListener('click', (e) => {
      e.preventDefault()
      view.dispatch({
        changes: { from: this.pos, to: this.pos + 3, insert: this.checked ? '[ ]' : '[x]' },
      })
    })
    return box
  }

  ignoreEvent() {
    return false
  }
}

export class RuleWidget extends WidgetType {
  eq() {
    return true
  }

  toDOM() {
    const hr = document.createElement('hr')
    hr.className = 'cm-wys-hr'
    return hr
  }

  ignoreEvent() {
    return true
  }
}

/* 无序列表的无序符号：与 Typora 一致，一级实心圆点、二级空心圆、三级方块，四级起循环 */
export const BULLET_CHARS = ['•', '◦', '▪']

/** 列表嵌套层级 → 1/2/3（四级及以上循环回 1/2/3） */
export function bulletLevel(level) {
  const n = Math.max(1, Math.floor(Number(level) || 1))
  return n > 3 ? ((n - 1) % 3) + 1 : n
}

export class BulletWidget extends WidgetType {
  constructor(level = 1) {
    super()
    this.level = bulletLevel(level)
  }

  eq(other) {
    return other.level === this.level
  }

  toDOM() {
    const span = document.createElement('span')
    span.className = `cm-wys-bullet cm-wys-bullet-${this.level}`
    span.textContent = BULLET_CHARS[this.level - 1]
    return span
  }

  ignoreEvent() {
    return true
  }
}

/* ------------------------------------------------------------------ */
/* 表格：Typora 式常驻渲染 + 点击单元格直接编辑                           */
/* ------------------------------------------------------------------ */

/** 从当前文档实时定位 widget 对应的表格区间（不依赖过期的 from/to） */
export function getTableLocationFromDom(view, wrap) {
  if (!view || !wrap) return null
  const { doc } = view.state
  let pos = -1
  try {
    pos = view.posAtDOM(wrap, 0)
  } catch {
    pos = -1
  }
  if (!(pos >= 0)) {
    const fallback = Number(wrap.dataset.tableFrom)
    pos = Number.isFinite(fallback) ? Math.min(fallback, doc.length) : 0
  }
  let lineNo = Math.max(1, Math.min(doc.lines, doc.lineAt(pos).number))
  // 块替换的 posAtDOM 有时落在表头前一行末尾或分隔行上，前后各找一次
  for (const candidate of [lineNo, lineNo + 1, lineNo - 1]) {
    if (candidate < 1 || candidate > doc.lines) continue
    const found = findTableAtLine(doc, candidate)
    if (found) {
      wrap.__lastFrom = found.from
      wrap.__lastTo = found.to
      return found
    }
  }
  // 兜底：从表头文本匹配
  const firstText = (wrap.dataset.tableHead || '').trim()
  if (firstText) {
    for (let n = 1; n <= doc.lines; n++) {
      if (doc.line(n).text.trim() === firstText) {
        const found = findTableAtLine(doc, n)
        if (found) return found
      }
    }
  }
  return null
}

function modelCellText(table, rowIndex, colIndex) {
  if (rowIndex === 0) return table.header[colIndex] ?? ''
  return table.rows[rowIndex - 1]?.[colIndex] ?? ''
}

function renderCellContent(cell, text, align) {
  cell.innerHTML = renderCellInlineHtml(text)
  if (align) cell.style.textAlign = align
}

function buildCellElement(tagName, rowIndex, colIndex, text, align) {
  const el = document.createElement(tagName)
  el.dataset.row = String(rowIndex)
  el.dataset.col = String(colIndex)
  el.setAttribute('contenteditable', 'false')
  el.spellcheck = false
  renderCellContent(el, text, align)
  return el
}

function renderTableSkeleton(wrap, table) {
  wrap.textContent = ''
  const tableEl = document.createElement('table')
  const thead = document.createElement('thead')
  const headTr = document.createElement('tr')
  for (let c = 0; c < table.colCount; c++) {
    headTr.appendChild(buildCellElement('th', 0, c, table.header[c], table.aligns[c]))
  }
  thead.appendChild(headTr)
  tableEl.appendChild(thead)

  const tbody = document.createElement('tbody')
  table.rows.forEach((row, r) => {
    const tr = document.createElement('tr')
    for (let c = 0; c < table.colCount; c++) {
      tr.appendChild(buildCellElement('td', r + 1, c, row[c], table.aligns[c]))
    }
    tbody.appendChild(tr)
  })
  tableEl.appendChild(tbody)
  wrap.appendChild(tableEl)
}

/** 同步非当前编辑单元格的 HTML 内容（正在输入的单元格保持 DOM 与光标不动） */
function syncTableDom(wrap, raw, { rebuild = false } = {}) {
  const table = parseTableText(raw)
  wrap.__tableModel = table
  const active = wrap.__activeCell || null
  const activeEl = active?.el || null

  const headRow = wrap.querySelector('thead tr')
  const bodyRows = Array.from(wrap.querySelectorAll('tbody tr'))
  const structureChanged =
    rebuild ||
    !headRow ||
    headRow.children.length !== table.colCount ||
    bodyRows.length !== table.rows.length ||
    bodyRows.some((tr) => tr.children.length !== table.colCount)

  if (structureChanged) {
    // 结构变化（增删行列）时尽量保留正在编辑的单元格元素
    const activeText = activeEl ? activeEl.textContent : ''
    renderTableSkeleton(wrap, table)
    if (active && active.rowIndex <= table.rows.length && active.colIndex < table.colCount) {
      const nextEl = wrap.querySelector(
        `[data-row="${active.rowIndex}"][data-col="${active.colIndex}"]`,
      )
      if (nextEl) {
        nextEl.textContent = activeText
        nextEl.setAttribute('contenteditable', 'true')
        nextEl.classList.add('is-editing')
        wrap.__activeCell = { ...active, el: nextEl }
        nextEl.focus()
        placeCaretAtEnd(nextEl)
      } else {
        wrap.__activeCell = null
      }
    } else {
      wrap.__activeCell = null
    }
    return
  }

  for (const cell of wrap.querySelectorAll('th, td')) {
    if (cell === wrap.__activeCell?.el) continue
    const r = Number(cell.dataset.row)
    const c = Number(cell.dataset.col)
    renderCellContent(cell, modelCellText(table, r, c), table.aligns[c])
  }
}

function readEditableText(el) {
  const parts = []
  const walk = (node) => {
    if (node.nodeType === 3) parts.push(node.nodeValue || '')
    else if (node.nodeName === 'BR') parts.push(' ')
    else for (const child of node.childNodes) walk(child)
  }
  for (const child of el.childNodes) walk(child)
  return parts.join('').replace(/\u00a0/g, ' ')
}

function placeCaretAtEnd(el) {
  try {
    const range = document.createRange()
    range.selectNodeContents(el)
    range.collapse(false)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
  } catch {
    /* 忽略选区异常 */
  }
}

function placeCaretAtPoint(el, x, y) {
  try {
    if (typeof document.caretRangeFromPoint === 'function') {
      const range = document.caretRangeFromPoint(x, y)
      if (range && el.contains(range.startContainer)) {
        const sel = window.getSelection()
        sel.removeAllRanges()
        sel.addRange(range)
        return
      }
    }
  } catch {
    /* 退回光标置末尾 */
  }
  placeCaretAtEnd(el)
}

/** 进入某个单元格的编辑状态：单元格内显示可编辑文本，表格整体仍是渲染态 */
export function activateTableCell(wrap, view, cell, caretPoint = null) {
  if (!wrap || !view || !cell) return false
  const rowIndex = Number(cell.dataset.row)
  const colIndex = Number(cell.dataset.col)
  if (!Number.isFinite(rowIndex) || !Number.isFinite(colIndex)) return false

  // 先让上一个正在编辑的单元格恢复渲染态
  const prev = wrap.__activeCell?.el
  if (prev && prev !== cell) deactivateCellDom(prev, wrap.__tableModel)

  let rawText = modelCellText(wrap.__tableModel, rowIndex, colIndex)
  const loc = getTableLocationFromDom(view, wrap)
  if (loc) {
    wrap.__tableModel = loc.table
    rawText = modelCellText(loc.table, rowIndex, colIndex)
  }

  cell.textContent = rawText
  cell.setAttribute('contenteditable', 'true')
  cell.classList.add('is-editing')
  wrap.__activeCell = { rowIndex, colIndex, el: cell }
  cell.focus()
  if (caretPoint) placeCaretAtPoint(cell, caretPoint.x, caretPoint.y)
  else placeCaretAtEnd(cell)
  return true
}

function deactivateCellDom(cell, model) {
  cell.setAttribute('contenteditable', 'false')
  cell.classList.remove('is-editing')
  if (model) {
    const r = Number(cell.dataset.row)
    const c = Number(cell.dataset.col)
    renderCellContent(cell, modelCellText(model, r, c), model.aligns[c])
  }
}

export function deactivateActiveTableCell(wrap) {
  const active = wrap?.__activeCell?.el
  if (!active) return
  deactivateCellDom(active, wrap.__tableModel)
  wrap.__activeCell = null
}

/** 把当前单元格的输入写回 Markdown 文档（只改这一行源码，不碰其它行） */
function commitActiveCellInput(wrap, view, cell) {
  const r = Number(cell.dataset.row)
  const c = Number(cell.dataset.col)
  const value = readEditableText(cell)
  const loc = getTableLocationFromDom(view, wrap)
  if (!loc) return
  const lineNo = loc.firstLine + (r === 0 ? 0 : r + 1)
  if (lineNo < loc.firstLine || lineNo > loc.lastLine) return
  const line = view.state.doc.line(lineNo)
  const insert = updateRowLineText(line.text, c, value)
  if (insert === line.text) {
    wrap.__tableModel = loc.table
    return
  }
  view.dispatch({ changes: { from: line.from, to: line.to, insert } })
  const nextLoc = getTableLocationFromDom(view, wrap)
  if (nextLoc) wrap.__tableModel = nextLoc.table
}

function focusCellByCoords(wrap, view, rowIndex, colIndex, caretPoint = null) {
  const cell = wrap.querySelector(`[data-row="${rowIndex}"][data-col="${colIndex}"]`)
  if (!cell) return false
  return activateTableCell(wrap, view, cell, caretPoint)
}

function bindTableEvents(wrap, view) {
  wrap.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return
    const target = event.target instanceof Element ? event.target : null
    if (!target) return
    const link = target.closest('a')
    if (link && wrap.contains(link)) {
      const href = link.dataset.mdHref || link.getAttribute('href') || ''
      if (href) {
        event.preventDefault()
        event.stopPropagation()
        openMarkdownTarget(href)
      }
      return
    }
    const cell = target.closest('td, th')
    if (!cell || !wrap.contains(cell)) return
    event.preventDefault()
    event.stopPropagation()
    if (wrap.__activeCell?.el === cell) {
      placeCaretAtPoint(cell, event.clientX, event.clientY)
      return
    }
    activateTableCell(wrap, view, cell, { x: event.clientX, y: event.clientY })
  })

  wrap.addEventListener('input', (event) => {
    const active = wrap.__activeCell?.el
    if (!active) return
    if (event.target === active || active.contains(event.target)) {
      commitActiveCellInput(wrap, view, active)
    }
  })

  wrap.addEventListener('focusout', (event) => {
    const active = wrap.__activeCell?.el
    if (!active) return
    const next = event.relatedTarget
    if (next && active.contains(next)) return
    // 延迟一拍判断：Tab/Enter 切换单元格时由切换逻辑自己接管
    setTimeout(() => {
      if (wrap.__activeCell?.el !== active) return
      if (document.activeElement !== active && !active.contains(document.activeElement)) {
        deactivateCellDom(active, wrap.__tableModel)
        wrap.__activeCell = null
      }
    }, 0)
  })

  wrap.addEventListener('paste', (event) => {
    const active = wrap.__activeCell?.el
    if (!active) return
    event.preventDefault()
    event.stopPropagation()
    const text = (event.clipboardData?.getData('text/plain') || '').replace(/\s*\n\s*/g, ' ')
    document.execCommand('insertText', false, text)
  })

  wrap.addEventListener('keydown', (event) => {
    const active = wrap.__activeCell?.el
    if (!active) return
    // 只接管 Escape / Tab / Enter；Ctrl+Z 等组合键与方向键交给浏览器及 CodeMirror 处理
    if (event.key !== 'Escape' && event.key !== 'Tab' && event.key !== 'Enter') return
    event.stopPropagation()

    if (event.key === 'Escape') {
      event.preventDefault()
      deactivateActiveTableCell(wrap)
      const loc = getTableLocationFromDom(view, wrap)
      view.focus()
      if (loc) {
        const nextPos = Math.min(view.state.doc.length, loc.to + 1)
        view.dispatch({ selection: { anchor: nextPos } })
      }
      return
    }

    if (event.key === 'Tab') {
      event.preventDefault()
      commitActiveCellInput(wrap, view, active)
      const model = wrap.__tableModel
      if (!model) return
      let { rowIndex, colIndex } = wrap.__activeCell
      if (event.shiftKey) {
        if (colIndex > 0) colIndex--
        else if (rowIndex > 0) {
          rowIndex--
          colIndex = Math.max(0, model.colCount - 1)
        }
      } else if (colIndex < model.colCount - 1) {
        colIndex++
      } else if (rowIndex < model.rows.length) {
        rowIndex++
        colIndex = 0
      } else {
        const next = insertTableRow(model, rowIndex, 'below')
        runTableModelChange(view, wrap, () => next)
        rowIndex++
        colIndex = 0
      }
      focusCellByCoords(wrap, view, rowIndex, colIndex)
      return
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      commitActiveCellInput(wrap, view, active)
      const model = wrap.__tableModel
      if (!model) return
      let { rowIndex, colIndex } = wrap.__activeCell
      if (rowIndex < model.rows.length) {
        rowIndex++
      } else {
        const next = insertTableRow(model, rowIndex, 'below')
        runTableModelChange(view, wrap, () => next)
        rowIndex++
      }
      focusCellByCoords(wrap, view, rowIndex, colIndex)
    }
  })
}

/** 供右键菜单调用的表格结构操作 */
export function runTableModelChange(view, wrap, modelUpdater, focusTarget = null) {
  const loc = getTableLocationFromDom(view, wrap)
  if (!loc) return false
  const next = modelUpdater(loc.table)
  const text = serializeTable(next)
  view.dispatch({ changes: { from: loc.from, to: loc.to, insert: text } })
  wrap.__tableModel = parseTableText(text)
  if (focusTarget) {
    focusCellByCoords(wrap, view, focusTarget.rowIndex, focusTarget.colIndex)
  }
  return true
}

export const tableActions = {
  insertRow: (view, wrap, rowIndex, where) =>
    runTableModelChange(view, wrap, (m) => insertTableRow(m, rowIndex, where), {
      rowIndex: rowIndex <= 0 ? 1 : where === 'below' ? rowIndex + 1 : rowIndex,
      colIndex: 0,
    }),
  deleteRow: (view, wrap, rowIndex) =>
    runTableModelChange(view, wrap, (m) => deleteTableRow(m, rowIndex)),
  insertColumn: (view, wrap, colIndex, side) =>
    runTableModelChange(view, wrap, (m) => insertTableColumn(m, colIndex, side), {
      rowIndex: 0,
      colIndex: side === 'left' ? colIndex : colIndex + 1,
    }),
  deleteColumn: (view, wrap, colIndex) =>
    runTableModelChange(view, wrap, (m) => deleteTableColumn(m, colIndex)),
  setAlign: (view, wrap, colIndex, align) =>
    runTableModelChange(view, wrap, (m) => setTableColumnAlign(m, colIndex, align)),
  setCell: (view, wrap, rowIndex, colIndex, text) =>
    runTableModelChange(view, wrap, (m) => setTableCell(m, rowIndex, colIndex, text), {
      rowIndex,
      colIndex,
    }),
  deleteTable: (view, wrap) => {
    const loc = getTableLocationFromDom(view, wrap)
    if (!loc) return false
    view.dispatch({
      changes: { from: loc.from, to: Math.min(view.state.doc.length, loc.to + 1), insert: '' },
      selection: { anchor: loc.from },
    })
    view.focus()
    return true
  },
}

export class TableWidget extends WidgetType {
  constructor(raw, from = 0, to = 0) {
    super()
    this.raw = raw
    this.from = from
    this.to = to
  }

  eq(other) {
    return other.raw === this.raw && other.from === this.from && other.to === this.to
  }

  toDOM(view) {
    const wrap = document.createElement('div')
    wrap.className = 'cm-wys-table'
    wrap.dataset.tableFrom = String(this.from)
    wrap.dataset.tableHead = this.raw.split(/\r?\n/)[0] || ''
    wrap.title = '点击单元格直接编辑；右键可增删行列'
    syncTableDom(wrap, this.raw, { rebuild: true })
    bindTableEvents(wrap, view)
    return wrap
  }

  updateDOM(dom, view) {
    dom.dataset.tableFrom = String(this.from)
    syncTableDom(dom, this.raw)
    void view
    return true
  }

  ignoreEvent() {
    return true
  }
}
