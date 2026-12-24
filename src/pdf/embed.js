/* 把划线 / 笔记写成真正的 PDF 注解（Highlight + Text），这样用 Acrobat、Edge、
   WPS、Foxit 等任意阅读器打开同一份 PDF 也能看到高亮和批注。

   思路：渲染端用 pdf-lib 读出原文件 → 先删掉上一次由 AiNotes 写入的注解
   （/NM 以 "ainotes:" 开头）→ 按当前批注列表重新写入 → 整份字节交回主进程原子替换。
   其它阅读器写入的注解原样保留；侧车 JSON 仍然是本应用编辑用的数据源。 */

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
} from 'pdf-lib'

export const OWN_PREFIX = 'ainotes:'

export const EMBED_COLORS = {
  yellow: [0.984, 0.824, 0.235],
  green: [0.478, 0.831, 0.541],
  blue: [0.498, 0.714, 1],
  pink: [1, 0.616, 0.733],
}

const MAX_NOTE_CHARS = 4000
const MAX_SUBJECT_CHARS = 400
const HIGHLIGHT_OPACITY = 0.45

function colorRgb(color) {
  return EMBED_COLORS[color] || EMBED_COLORS.yellow
}

/** PDF 日期字符串：D:YYYYMMDDHHmmSS+08'00' */
export function pdfDateString(ts = Date.now()) {
  const d = new Date(ts)
  const pad = (n) => String(Math.abs(Math.trunc(n))).padStart(2, '0')
  const offsetMin = -d.getTimezoneOffset()
  const sign = offsetMin >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMin)
  return (
    `D:${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}'${pad(abs % 60)}'`
  )
}

/** 页面在屏幕上的旋转角度（0/90/180/270），决定归一化坐标怎么换回 PDF 用户空间 */
export function rotationAngle(page) {
  try {
    const raw = page.getRotation?.().angle ?? 0
    const angle = ((Math.round(Number(raw) / 90) * 90) % 360 + 360) % 360
    return angle
  } catch {
    return 0
  }
}

/**
 * 归一化（显示方向，左上角原点）→ PDF 用户空间（左下角原点）的归一化坐标。
 * 只处理 90° 倍数的旋转，轴对齐矩形旋转后仍是轴对齐矩形。
 */
export function displayToPdfPoint(u, v, rotation = 0) {
  switch (rotation) {
    case 90:
      return [v, u]
    case 180:
      return [1 - u, v]
    case 270:
      return [1 - v, 1 - u]
    default:
      return [u, 1 - v]
  }
}

/** 归一化 quads → 页面上的 PDF 点坐标矩形 [{x1,y1,x2,y2}]（y 向上） */
export function quadsToPdfRects(quads, page) {
  const rotation = rotationAngle(page)
  let box = { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() }
  try {
    const crop = page.getCropBox?.()
    if (crop && crop.width > 0 && crop.height > 0) box = crop
  } catch {
    /* 用 MediaBox */
  }
  const rects = []
  for (const quad of quads || []) {
    if (!Array.isArray(quad) || quad.length !== 4) continue
    const [u1, v1, u2, v2] = quad.map(Number)
    if (![u1, v1, u2, v2].every(Number.isFinite)) continue
    const corners = [
      [u1, v1],
      [u2, v1],
      [u2, v2],
      [u1, v2],
    ].map(([u, v]) => displayToPdfPoint(u, v, rotation))
    const xs = corners.map((p) => box.x + p[0] * box.width)
    const ys = corners.map((p) => box.y + p[1] * box.height)
    const x1 = Math.min(...xs)
    const x2 = Math.max(...xs)
    const y1 = Math.min(...ys)
    const y2 = Math.max(...ys)
    if (x2 - x1 < 0.5 || y2 - y1 < 0.5) continue
    rects.push({ x1, y1, x2, y2 })
  }
  return rects
}

function decodeTextObject(obj) {
  if (!obj) return ''
  try {
    if (typeof obj.decodeText === 'function') return obj.decodeText()
    if (typeof obj.asString === 'function') return obj.asString()
  } catch {
    /* 忽略损坏的字符串 */
  }
  return ''
}

/** 删除页面上由 AiNotes 写入的注解，返回删除数量 */
export function stripOwnAnnotations(pdfDoc) {
  const ctx = pdfDoc.context
  let removed = 0
  for (const page of pdfDoc.getPages()) {
    const annots = page.node.Annots()
    if (!annots) continue
    for (let i = annots.size() - 1; i >= 0; i--) {
      const raw = annots.get(i)
      let obj = null
      try {
        obj = raw instanceof PDFRef ? ctx.lookup(raw) : raw
      } catch {
        obj = null
      }
      if (!(obj instanceof PDFDict)) continue
      const nm = decodeTextObject(obj.get(PDFName.of('NM')))
      if (nm.startsWith(OWN_PREFIX)) {
        annots.remove(i)
        // 把注解对象本身也从 xref 里删掉，避免反复编辑后残留无主对象
        if (raw instanceof PDFRef) {
          try {
            ctx.delete(raw)
          } catch {}
        }
        removed++
      }
    }
    if (annots.size() === 0) page.node.delete(PDFName.of('Annots'))
  }
  return removed
}

function buildHighlightDict(ctx, ann, page, pageRef, now) {
  const rects = quadsToPdfRects(ann.quads, page)
  if (!rects.length) return null
  const quadPoints = PDFArray.withContext(ctx)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const rect of rects) {
    // PDF 规范：每条四边形的点序是 左上、右上、左下、右下
    const values = [rect.x1, rect.y2, rect.x2, rect.y2, rect.x1, rect.y1, rect.x2, rect.y1]
    for (const value of values) quadPoints.push(PDFNumber.of(value))
    minX = Math.min(minX, rect.x1)
    minY = Math.min(minY, rect.y1)
    maxX = Math.max(maxX, rect.x2)
    maxY = Math.max(maxY, rect.y2)
  }
  const note = String(ann.note || '').trim()
  const quote = String(ann.quote || '').trim()
  const contents = (note || quote).slice(0, MAX_NOTE_CHARS)
  const dict = PDFDict.withContext(ctx)
  dict.set(PDFName.of('Type'), PDFName.of('Annot'))
  dict.set(PDFName.of('Subtype'), PDFName.of('Highlight'))
  dict.set(PDFName.of('Rect'), ctx.obj([minX, minY, maxX, maxY]))
  dict.set(PDFName.of('QuadPoints'), quadPoints)
  dict.set(PDFName.of('C'), ctx.obj(colorRgb(ann.color)))
  dict.set(PDFName.of('CA'), PDFNumber.of(HIGHLIGHT_OPACITY))
  dict.set(PDFName.of('F'), PDFNumber.of(4))
  dict.set(PDFName.of('T'), PDFHexString.fromText('AiNotes'))
  dict.set(PDFName.of('Subj'), PDFHexString.fromText((quote || 'AiNotes 划线').slice(0, MAX_SUBJECT_CHARS)))
  dict.set(PDFName.of('Contents'), PDFHexString.fromText(contents))
  dict.set(PDFName.of('NM'), PDFString.of(`${OWN_PREFIX}${ann.id}`))
  dict.set(PDFName.of('M'), PDFString.of(pdfDateString(now)))
  dict.set(PDFName.of('CreationDate'), PDFString.of(pdfDateString(ann.createdAt || now)))
  if (pageRef) dict.set(PDFName.of('P'), pageRef)
  return dict
}

/** 有文字笔记时，再补一个便签（Text）注解，贴在该行右侧页边，主流阅读器都会显示图标和内容 */
function buildStickyDict(ctx, ann, page, pageRef, now) {
  const note = String(ann.note || '').trim()
  if (!note) return null
  const rects = quadsToPdfRects(ann.quads, page)
  if (!rects.length) return null
  const first = rects[0]
  const width = page.getWidth()
  const height = page.getHeight()
  const size = 18
  let x2 = Math.min(width - 2, width - 4)
  let x1 = Math.max(0, x2 - size)
  let y2 = Math.min(height, first.y2 + 2)
  let y1 = Math.max(0, y2 - size)
  if (y2 - y1 < size) {
    y1 = Math.max(0, Math.min(height - size, first.y1))
    y2 = Math.min(height, y1 + size)
  }
  const dict = PDFDict.withContext(ctx)
  dict.set(PDFName.of('Type'), PDFName.of('Annot'))
  dict.set(PDFName.of('Subtype'), PDFName.of('Text'))
  dict.set(PDFName.of('Rect'), ctx.obj([x1, y1, x2, y2]))
  dict.set(PDFName.of('Name'), PDFName.of('Comment'))
  dict.set(PDFName.of('Open'), ctx.obj(false))
  dict.set(PDFName.of('C'), ctx.obj(colorRgb(ann.color)))
  dict.set(PDFName.of('F'), PDFNumber.of(4))
  dict.set(PDFName.of('T'), PDFHexString.fromText('AiNotes'))
  dict.set(PDFName.of('Subj'), PDFHexString.fromText('AiNotes 笔记'))
  dict.set(PDFName.of('Contents'), PDFHexString.fromText(note.slice(0, MAX_NOTE_CHARS)))
  dict.set(PDFName.of('NM'), PDFString.of(`${OWN_PREFIX}${ann.id}:note`))
  dict.set(PDFName.of('M'), PDFString.of(pdfDateString(now)))
  dict.set(PDFName.of('CreationDate'), PDFString.of(pdfDateString(ann.createdAt || now)))
  if (pageRef) dict.set(PDFName.of('P'), pageRef)
  return dict
}

/**
 * 把批注写入 PDF 字节。
 * 返回 { bytes, added, removed, skipped, changed }：
 *   added 写入的划线数；removed 清掉的旧划线数；skipped 缺少坐标/页码无效而跳过的条数；
 *   changed 为 false 时 bytes 就是传入的原字节，调用方不用写盘。
 */
export async function embedPdfAnnotations(pdfBytes, annotations, options = {}) {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false })
  if (pdfDoc.isEncrypted) {
    throw new Error('这个 PDF 有加密保护，无法写入批注（批注已保存在本地）')
  }
  const ctx = pdfDoc.context
  const removed = stripOwnAnnotations(pdfDoc)
  const now = options.now || Date.now()
  let added = 0
  let skipped = 0
  const list = Array.isArray(annotations) ? annotations : []
  for (const ann of list) {
    if (!ann || !ann.id) {
      skipped++
      continue
    }
    const pageIndex = Math.floor(Number(ann.page) - 1)
    if (!Number.isFinite(pageIndex) || pageIndex < 0 || pageIndex >= pdfDoc.getPageCount()) {
      skipped++
      continue
    }
    if (!Array.isArray(ann.quads) || !ann.quads.length) {
      skipped++
      continue
    }
    const page = pdfDoc.getPage(pageIndex)
    const pageRef = page.ref || null
    const highlight = buildHighlightDict(ctx, ann, page, pageRef, now)
    if (!highlight) {
      skipped++
      continue
    }
    page.node.addAnnot(ctx.register(highlight))
    const sticky = buildStickyDict(ctx, ann, page, pageRef, now)
    if (sticky) page.node.addAnnot(ctx.register(sticky))
    added++
  }
  const changed = removed > 0 || added > 0
  if (!changed) return { bytes: pdfBytes, added, removed, skipped, changed }
  const bytes = await pdfDoc.save({
    useObjectStreams: false,
    updateFieldAppearances: false,
  })
  return { bytes, added, removed, skipped, changed }
}
