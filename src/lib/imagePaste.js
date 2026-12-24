/* 剪贴板图片提取：从 paste 事件的 ClipboardData 里拿到图片（截图 / 复制的图片文件 / HTML 内嵌 data URL），
   以及把 data URL 解成字节。纯逻辑，不依赖 Electron / DOM 事件，可在 Node 自测。 */

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i

/** 判断 File 是否是图片：优先 MIME，其次文件名扩展名（资源管理器复制的文件 type 可能为空） */
export function looksLikeImageFile(file) {
  if (!file) return false
  const type = String(file.type || '').trim().toLowerCase()
  if (type.startsWith('image/')) return true
  if (type && type !== 'application/octet-stream') return false
  return IMAGE_EXT_RE.test(String(file.name || ''))
}

/** 解 data URL → { mime, bytes }；base64 与非 base64（URL 编码）都支持 */
export function decodeDataUrl(dataUrl) {
  const raw = String(dataUrl || '').trim()
  const match = /^data:([^;,]*)(;[^,]*)?,([\s\S]*)$/i.exec(raw)
  if (!match) return null
  const mime = (match[1] || '').trim().toLowerCase()
  const params = match[2] || ''
  const body = match[3] || ''
  if (/;base64/i.test(params)) {
    const clean = body.replace(/\s+/g, '')
    let bin
    try {
      if (typeof atob === 'function') bin = atob(clean)
      else bin = Buffer.from(clean, 'base64').toString('binary')
    } catch {
      return null
    }
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return { mime, bytes }
  }
  let text = body
  try {
    text = decodeURIComponent(body)
  } catch {
    return null
  }
  const bytes = new TextEncoder().encode(text)
  return { mime, bytes }
}

function htmlImgInfo(html) {
  const source = String(html || '')
  if (!source) return null
  const tagMatch = /<img\b[^>]*>/i.exec(source)
  if (!tagMatch) return null
  const tag = tagMatch[0]
  const srcMatch = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag)
  const src = srcMatch ? (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '').trim() : ''
  if (!/^data:image\//i.test(src)) return null
  const altMatch = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
  const alt = altMatch ? (altMatch[1] ?? altMatch[2] ?? '') : ''
  return { src, alt }
}

/**
 * 从粘贴事件里识别图片：
 * - 有图片文件（截图、从浏览器/飞书/资源管理器复制的图片）→ { kind: 'file', file }
 * - 没有文件、也没有纯文本，但 HTML 里有 `<img src="data:image/...">` → { kind: 'html', src, alt }
 * - 其它情况（普通文本、网页富文本）→ null，交给默认粘贴
 */
export function pickClipboardImage(clipboardData) {
  if (!clipboardData) return null

  let file = null
  const items = clipboardData.items ? Array.from(clipboardData.items) : []
  for (const item of items) {
    if (!item || item.kind !== 'file') continue
    const type = String(item.type || '').trim().toLowerCase()
    if (type && !type.startsWith('image/')) continue
    let candidate = null
    try {
      candidate = typeof item.getAsFile === 'function' ? item.getAsFile() : null
    } catch {
      candidate = null
    }
    if (candidate && looksLikeImageFile(candidate)) {
      file = candidate
      break
    }
  }
  if (!file && clipboardData.files) {
    for (const candidate of Array.from(clipboardData.files)) {
      if (looksLikeImageFile(candidate)) {
        file = candidate
        break
      }
    }
  }
  if (file) return { kind: 'file', file }

  const read = (type) => {
    try {
      return typeof clipboardData.getData === 'function' ? String(clipboardData.getData(type) || '') : ''
    } catch {
      return ''
    }
  }
  if (read('text/plain').trim()) return null
  const html = read('text/html')
  if (!html) return null
  const info = htmlImgInfo(html)
  if (!info) return null
  return { kind: 'html', src: info.src, alt: info.alt }
}

/** 把 pickClipboardImage 的结果转成要发给主进程保存的 { bytes, mime, name } */
export async function clipboardImagePayload(picked, preloadedBuffer) {
  if (!picked) return null
  if (picked.kind === 'file') {
    const file = picked.file
    const buffer = preloadedBuffer || (file && typeof file.arrayBuffer === 'function' ? file.arrayBuffer() : null)
    if (!buffer) return null
    const bytes = new Uint8Array(await buffer)
    if (!bytes.length) return null
    return { bytes, mime: String(file.type || ''), name: String(file.name || '') }
  }
  if (picked.kind === 'html') {
    const decoded = decodeDataUrl(picked.src)
    if (!decoded || !decoded.bytes.length) return null
    return { bytes: decoded.bytes, mime: decoded.mime, name: String(picked.alt || '') }
  }
  return null
}
