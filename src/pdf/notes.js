/* PDF 划线笔记的纯逻辑（不依赖 DOM）：分组、排版成 Markdown、生成不重名的笔记路径。 */

export const HIGHLIGHT_COLORS = [
  { key: 'yellow', label: '黄' },
  { key: 'green', label: '绿' },
  { key: 'blue', label: '蓝' },
  { key: 'pink', label: '粉' },
]

export function colorKeyOf(color) {
  return HIGHLIGHT_COLORS.some((item) => item.key === color) ? color : 'yellow'
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value))
}

function round5(value) {
  return Math.round(value * 100000) / 100000
}

/**
 * 划线的几何位置（归一化到页面 0~1，原点在左上角）：[x1, y1, x2, y2]。
 * 存归一化坐标而不是 PDF 点，缩放、换页尺寸都不影响写入 PDF 时的换算。
 */
export function normalizeQuads(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const quad of raw) {
    if (!Array.isArray(quad) || quad.length !== 4) continue
    const nums = quad.map(Number)
    if (!nums.every(Number.isFinite)) continue
    const x1 = clamp01(Math.min(nums[0], nums[2]))
    const x2 = clamp01(Math.max(nums[0], nums[2]))
    const y1 = clamp01(Math.min(nums[1], nums[3]))
    const y2 = clamp01(Math.max(nums[1], nums[3]))
    if (x2 - x1 < 0.001 || y2 - y1 < 0.001) continue
    out.push([round5(x1), round5(y1), round5(x2), round5(y2)])
  }
  return out
}

/** 把 DOM Range 的 client rects 换算成页面归一化 quad，同一行的相邻片段合并 */
export function rectsToQuads(rects, pageRect) {
  if (!pageRect || !pageRect.width || !pageRect.height) return []
  const items = []
  for (const rect of rects || []) {
    if (!rect) continue
    const left = (rect.left - pageRect.left) / pageRect.width
    const right = (rect.right - pageRect.left) / pageRect.width
    const top = (rect.top - pageRect.top) / pageRect.height
    const bottom = (rect.bottom - pageRect.top) / pageRect.height
    if (right - left < 0.002 || bottom - top < 0.002) continue
    items.push({
      left: clamp01(left),
      right: clamp01(right),
      top: clamp01(top),
      bottom: clamp01(bottom),
    })
  }
  items.sort((a, b) => a.top - b.top || a.left - b.left)
  const merged = []
  for (const item of items) {
    const prev = merged[merged.length - 1]
    if (prev) {
      const overlap = Math.min(prev.bottom, item.bottom) - Math.max(prev.top, item.top)
      const minH = Math.min(prev.bottom - prev.top, item.bottom - item.top)
      const sameLine = minH > 0 && overlap > minH * 0.5
      if (sameLine && item.left - prev.right < 0.02 && item.left >= prev.left - 0.005) {
        prev.right = Math.max(prev.right, item.right)
        prev.top = Math.min(prev.top, item.top)
        prev.bottom = Math.max(prev.bottom, item.bottom)
        continue
      }
    }
    merged.push({ ...item })
  }
  return merged
    .filter((item) => item.right - item.left >= 0.002 && item.bottom - item.top >= 0.002)
    .map((item) => [round5(item.left), round5(item.top), round5(item.right), round5(item.bottom)])
}

/**
 * 旧批注没有存 quads 时的兜底：用 pdf.js 的文本项（getTextContent）按字符偏移估算位置。
 * 文本层里每个 span 就是 item.str，偏移和 DOM 文本节点一致，因此能对应上。
 */
export function quadsFromTextContent(textContent, pageSize, annotation) {
  const items = Array.isArray(textContent?.items) ? textContent.items : []
  const start = Number(annotation?.start)
  const end = Number(annotation?.end)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return []
  if (!pageSize?.width || !pageSize?.height) return []
  const rects = []
  let total = 0
  for (const item of items) {
    const str = String(item?.str || '')
    if (!str) continue
    const len = str.length
    const itemStart = total
    const itemEnd = total + len
    total = itemEnd
    if (itemEnd <= start) continue
    if (itemStart >= end) break
    const tx = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0]
    const a = Number(tx[0]) || 0
    const c = Number(tx[2]) || 0
    const d = Number(tx[3]) || 0
    const e = Number(tx[4]) || 0
    const f = Number(tx[5]) || 0
    const fontSize = Math.hypot(c, d) || Math.hypot(a, 0) || 10
    const width = Math.max(0, Number(item.width) || 0)
    const from = Math.max(start, itemStart) - itemStart
    const to = Math.min(end, itemEnd) - itemStart
    if (to <= from) continue
    const perChar = width / len
    const x0 = e + perChar * from
    const x1 = e + perChar * to
    // PDF 坐标（y 向上）→ 归一化（y 向下）
    const top = 1 - (f + fontSize * 0.82) / pageSize.height
    const bottom = 1 - (f - fontSize * 0.22) / pageSize.height
    rects.push({
      left: clamp01(x0 / pageSize.width) * pageSize.width,
      right: clamp01(x1 / pageSize.width) * pageSize.width,
      top: clamp01(top) * pageSize.height,
      bottom: clamp01(bottom) * pageSize.height,
    })
  }
  return rectsToQuads(rects, { left: 0, top: 0, width: pageSize.width, height: pageSize.height })
}

export function normalizeAnnotation(raw) {
  if (!raw || typeof raw !== 'object') return null
  const page = Number(raw.page)
  const start = Number(raw.start)
  const end = Number(raw.end)
  if (!Number.isFinite(page) || page < 1) return null
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null
  return {
    id: String(raw.id || ''),
    page: Math.floor(page),
    start: Math.floor(start),
    end: Math.floor(end),
    quote: String(raw.quote || ''),
    color: colorKeyOf(raw.color),
    note: String(raw.note || ''),
    createdAt: Number(raw.createdAt) || 0,
    quads: normalizeQuads(raw.quads),
  }
}

export function normalizeAnnotations(list) {
  return (Array.isArray(list) ? list : []).map(normalizeAnnotation).filter(Boolean)
}

/** 去掉 id 重复 / 区间完全相同的旧数据，保留最早的一条 */
export function dedupeAnnotations(list) {
  const seen = new Set()
  const out = []
  for (const item of normalizeAnnotations(list)) {
    const key = `${item.page}:${item.start}:${item.end}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out.sort((a, b) => a.page - b.page || a.start - b.start)
}

export function groupByPage(annotations) {
  const map = new Map()
  for (const item of annotations) {
    if (!map.has(item.page)) map.set(item.page, [])
    map.get(item.page).push(item)
  }
  for (const list of map.values()) list.sort((a, b) => a.start - b.start)
  return [...map.entries()].sort((a, b) => a[0] - b[0])
}

function quoteBlock(quote, prefix = '> ') {
  const lines = String(quote || '')
    .replace(/\s+/g, ' ')
    .trim()
    .split('\n')
  return lines.map((line) => prefix + line).join('\n')
}

/** 生成导出用的 Markdown 笔记 */
export function buildExportMarkdown({ title, relPath, annotations, exportedAt }) {
  const list = dedupeAnnotations(annotations)
  const lines = []
  lines.push(`# ${title} · 读书笔记`, '')
  const when = exportedAt ? new Date(exportedAt) : new Date()
  const stamp = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(
    when.getDate(),
  ).padStart(2, '0')}`
  lines.push(`> 来源：\`${relPath || ''}\` · 共 ${list.length} 处划线 · 导出于 ${stamp}`, '')

  if (!list.length) {
    lines.push('（还没有划线）', '')
    return lines.join('\n')
  }

  for (const [page, items] of groupByPage(list)) {
    lines.push(`## 第 ${page} 页`, '')
    for (const item of items) {
      lines.push(quoteBlock(item.quote), '')
      if (item.note.trim()) {
        lines.push(item.note.trim(), '')
      }
    }
  }
  return lines.join('\n')
}

/** 这篇 PDF 绑定的 Markdown 笔记路径：同目录、同名 .md */
export function pdfNotePath(pdfPath) {
  const text = String(pdfPath || '')
  const idx = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
  const dir = idx >= 0 ? text.slice(0, idx + 1) : ''
  const name = idx >= 0 ? text.slice(idx + 1) : text
  const stem = name.replace(/\.[^.]+$/, '')
  return `${dir}${stem}.md`
}

/** 新建 PDF 笔记时的初始内容 */
export function buildPdfNoteTemplate({ title, pdfName }) {
  const name = String(title || pdfName || '').replace(/\.[^.]+$/, '')
  const file = String(pdfName || '')
  const lines = [`# ${name}`, '']
  if (file) lines.push(`> 对应 PDF：[${file}](<${file}>)`, '')
  lines.push('## 阅读笔记', '', '')
  return lines.join('\n')
}

/** 在已存在的文件名基础上找第一个没被占用的：name.md → name (2).md → name (3).md */
export function uniqueName(name, exists) {
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  if (!exists(name)) return name
  for (let i = 2; i <= 999; i++) {
    const candidate = `${stem} (${i})${ext}`
    if (!exists(candidate)) return candidate
  }
  return `${stem}-${Date.now()}${ext}`
}
