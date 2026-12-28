/* Markdown 表格的纯函数模型：解析、序列化、单元格与行列编辑。
   不依赖 DOM / CodeMirror，渲染端与 scripts/selftest.mjs 共用同一份逻辑。 */

export function isTableRowLine(text) {
  return /^\s*\|.*\|\s*$/.test(String(text || ''))
}

export function isTableDelimiter(text) {
  const trimmed = String(text || '').trim()
  if (!trimmed.includes('|')) return false
  const cells = splitRowRaw(trimmed)
  return cells.length > 0 && cells.every((cell) => /^\s*:?-{1,}:?\s*$/.test(cell))
}

/** 按未转义的 | 切分一行，去掉首尾管道与首尾空白，并把 \| 还原为 | */
export function splitRowRaw(line) {
  let s = String(line || '').replace(/\r?\n$/, '').trim()
  if (s.startsWith('|')) s = s.slice(1)
  // 末尾是未转义的 | 才去掉了结管道（\\| 表示内容里的竖线）
  if (s.endsWith('|')) {
    let backslashes = 0
    for (let i = s.length - 2; i >= 0 && s[i] === '\\'; i--) backslashes++
    if (backslashes % 2 === 0) s = s.slice(0, -1)
  }

  const cells = []
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === '\\' && s[i + 1] === '|') {
      cur += '|'
      i++
      continue
    }
    if (ch === '|') {
      cells.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  cells.push(cur.trim())
  return cells
}

export function alignOfDelimiter(cell) {
  const v = String(cell || '').trim()
  const left = v.startsWith(':')
  const right = v.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  if (left) return 'left'
  return ''
}

/** 解析一段 Markdown 表格源码为结构化模型 */
export function parseTableText(raw) {
  const text = String(raw || '')
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const rawLines = text.split(/\r?\n/).filter((line) => line.trim())
  const indentMatch = /^\s*/.exec(rawLines[0] || '')
  const indent = indentMatch ? indentMatch[0] : ''
  if (rawLines.length < 2) {
    return { header: [], aligns: [], rows: [], colCount: 0, eol, indent }
  }
  const header = splitRowRaw(rawLines[0])
  const delims = splitRowRaw(rawLines[1])
  const bodyRaw = rawLines.slice(2).map(splitRowRaw)
  const colCount = Math.max(header.length, delims.length, ...bodyRaw.map((r) => r.length), 0)
  const aligns = []
  for (let i = 0; i < colCount; i++) aligns.push(alignOfDelimiter(delims[i]))
  const pad = (arr) => {
    const out = arr.slice(0, colCount)
    while (out.length < colCount) out.push('')
    return out
  }
  return {
    header: pad(header),
    aligns,
    rows: bodyRaw.map(pad),
    colCount,
    eol,
    indent,
  }
}

export function cloneTable(table) {
  return {
    header: table.header.slice(),
    aligns: table.aligns.slice(),
    rows: table.rows.map((row) => row.slice()),
    colCount: table.colCount,
    eol: table.eol || '\n',
    indent: table.indent || '',
  }
}

/** 单元格内容写回 Markdown 前的清洗：换行折成空格、未转义的 | 转成 \| */
export function formatCellText(text) {
  return String(text ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\\\|/g, '\u0000')
    .replace(/\|/g, '\\|')
    .replace(/\u0000/g, '\\|')
    .trim()
}

function delimiterCell(align) {
  if (align === 'center') return ':---:'
  if (align === 'left') return ':---'
  if (align === 'right') return '---:'
  return '---'
}

export function serializeTableLines(table) {
  const line = (cells) =>
    `${table.indent || ''}| ${cells.map(formatCellText).join(' | ')} |`
  const out = [
    line(table.header),
    `${table.indent || ''}| ${table.aligns.map(delimiterCell).join(' | ')} |`,
  ]
  for (const row of table.rows) out.push(line(row))
  return out
}

export function serializeTable(table) {
  return serializeTableLines(table).join(table.eol || '\n')
}

/** 逻辑行号：0 为表头，1..n 为数据行（分隔行不可见、不参与编号） */
export function setTableCell(table, rowIndex, colIndex, text) {
  const next = cloneTable(table)
  if (colIndex < 0 || colIndex >= next.colCount) return next
  const val = String(text ?? '').replace(/\r?\n/g, ' ')
  if (rowIndex === 0) next.header[colIndex] = val
  else if (rowIndex >= 1 && rowIndex - 1 < next.rows.length) next.rows[rowIndex - 1][colIndex] = val
  return next
}

export function insertTableRow(table, rowIndex, where = 'below') {
  const next = cloneTable(table)
  const blank = () => Array.from({ length: next.colCount }, () => '')
  let insertAt
  if (rowIndex <= 0) {
    // 表头的上方 / 下方插入都放在表体首行（表头行之上只能是表头本身，不能破坏表格结构）
    insertAt = 0
  } else {
    const base = Math.min(rowIndex - 1, next.rows.length)
    insertAt = where === 'below' ? base + 1 : base
  }
  next.rows.splice(insertAt, 0, blank())
  return next
}

/** 删除数据行；表头行不可单独删除（返回原模型），由调用方禁用或走整表删除 */
export function deleteTableRow(table, rowIndex) {
  if (rowIndex <= 0 || rowIndex - 1 >= table.rows.length) return table
  const next = cloneTable(table)
  next.rows.splice(rowIndex - 1, 1)
  return next
}

export function insertTableColumn(table, colIndex, side = 'right') {
  const next = cloneTable(table)
  const at = Math.max(0, Math.min(colIndex + (side === 'left' ? 0 : 1), next.colCount))
  next.header.splice(at, 0, '')
  next.aligns.splice(at, 0, '')
  next.rows.forEach((row) => row.splice(at, 0, ''))
  next.colCount += 1
  return next
}

export function deleteTableColumn(table, colIndex) {
  if (table.colCount <= 1 || colIndex < 0 || colIndex >= table.colCount) return table
  const next = cloneTable(table)
  next.header.splice(colIndex, 1)
  next.aligns.splice(colIndex, 1)
  next.rows.forEach((row) => row.splice(colIndex, 1))
  next.colCount -= 1
  return next
}

/** 更新一行源码里第 colIndex 列的文字，返回整行新的 Markdown 源码 */
export function updateRowLineText(lineText, colIndex, value) {
  const cells = splitRowRaw(lineText)
  const target = Math.max(0, colIndex)
  while (cells.length <= target) cells.push('')
  cells[target] = String(value ?? '').replace(/\r?\n/g, ' ')
  const indentMatch = /^(\s*)\|/.exec(String(lineText || ''))
  const indent = indentMatch ? indentMatch[1] : ''
  return `${indent}| ${cells.map(formatCellText).join(' | ')} |`
}

export function setTableColumnAlign(table, colIndex, align) {
  if (colIndex < 0 || colIndex >= table.colCount) return table
  const next = cloneTable(table)
  next.aligns[colIndex] = ['left', 'center', 'right'].includes(align) ? align : ''
  return next
}

/**
 * 在 CodeMirror Text 文档里定位「第 lineNumber 行所在」的 Markdown 表格。
 * 返回 { from, to, table, lastLine }，不是表格时返回 null。
 */
export function findTableAtLine(doc, lineNumber) {
  if (lineNumber < 1 || lineNumber > doc.lines) return null
  const firstLine = doc.line(lineNumber)
  if (!isTableRowLine(firstLine.text)) return null
  // 从当前行往上找表头（光标/插入后位置可能落在数据行上）
  let headNo = lineNumber
  while (headNo > 1) {
    const prev = doc.line(headNo - 1)
    if (!isTableRowLine(prev.text)) break
    headNo--
  }
  if (headNo + 1 <= doc.lines && isTableDelimiter(doc.line(headNo + 1).text)) {
    let lastNo = headNo + 1
    while (lastNo + 1 <= doc.lines && isTableRowLine(doc.line(lastNo + 1).text)) lastNo++
    const from = doc.line(headNo).from
    const to = doc.line(lastNo).to
    return { from, to, lastLine: lastNo, firstLine: headNo, table: parseTableText(doc.sliceString(from, to)) }
  }
  return null
}
