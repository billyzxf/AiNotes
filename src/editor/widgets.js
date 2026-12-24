import { WidgetType } from '@codemirror/view'
import { resolveAsset } from '../lib/asset.js'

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

/* 表格单元格里的行内语法：先转义，再补回少量标签 */
function renderInline(text) {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  return escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
}

export class TableWidget extends WidgetType {
  constructor(raw) {
    super()
    this.raw = raw
  }

  eq(other) {
    return other.raw === this.raw
  }

  toDOM() {
    const wrap = document.createElement('div')
    wrap.className = 'cm-wys-table'
    const lines = this.raw.split(/\r?\n/).filter((line) => line.trim())
    if (lines.length < 2) return wrap

    const splitCells = (line) =>
      line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((cell) => cell.trim())

    const header = splitCells(lines[0])
    const aligns = splitCells(lines[1]).map((cell) => {
      const left = cell.startsWith(':')
      const right = cell.endsWith(':')
      if (left && right) return 'center'
      if (right) return 'right'
      if (left) return 'left'
      return ''
    })

    const table = document.createElement('table')
    const thead = document.createElement('thead')
    const headRow = document.createElement('tr')
    header.forEach((cell, i) => {
      const th = document.createElement('th')
      th.innerHTML = renderInline(cell)
      if (aligns[i]) th.style.textAlign = aligns[i]
      headRow.appendChild(th)
    })
    thead.appendChild(headRow)
    table.appendChild(thead)

    const tbody = document.createElement('tbody')
    for (const line of lines.slice(2)) {
      const tr = document.createElement('tr')
      const cells = splitCells(line)
      header.forEach((_, i) => {
        const td = document.createElement('td')
        td.innerHTML = renderInline(cells[i] || '')
        if (aligns[i]) td.style.textAlign = aligns[i]
        tr.appendChild(td)
      })
      tbody.appendChild(tr)
    }
    table.appendChild(tbody)
    wrap.appendChild(table)
    return wrap
  }

  ignoreEvent() {
    return true
  }
}
