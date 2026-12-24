/**
 * 对话里粘贴图片的通用处理（纯逻辑，可被自测 require）
 *
 * - 图片字节由渲染端读到后交给主进程存到 userData/agent-uploads/，
 *   会话里只保存 { path, name, mime, size } 元信息，避免 sessions.json 被 base64 撑大；
 * - 发给 dsh 时转成 SDK 的 SdkEncodedImageBlock（type:'image' + base64 + mimeType）；
 * - 发给内置 Agent（OpenAI 兼容）时转成 content 数组里的 image_url（data URL）。
 */

const path = require('path')

const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_IMAGES_PER_MESSAGE = 4
const IMAGE_MIMES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

function normalizeMime(mime) {
  const raw = String(mime || '').trim().toLowerCase()
  if (raw === 'image/jpg' || raw === 'image/pjpeg') return 'image/jpeg'
  return IMAGE_MIMES[raw] ? raw : ''
}

/** 按文件头识别图片类型（不信任扩展名 / 客户端声明） */
function sniffMime(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || [])
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png'
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length >= 6 && buf.slice(0, 6).toString('ascii') === 'GIF87a') return 'image/gif'
  if (buf.length >= 6 && buf.slice(0, 6).toString('ascii') === 'GIF89a') return 'image/gif'
  if (
    buf.length >= 12 &&
    buf.slice(0, 4).toString('ascii') === 'RIFF' &&
    buf.slice(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }
  return ''
}

function extForMime(mime) {
  return IMAGE_MIMES[normalizeMime(mime)] || 'png'
}

function mimeForExt(ext) {
  const clean = String(ext || '').replace(/^\./, '').toLowerCase()
  if (clean === 'png') return 'image/png'
  if (clean === 'jpg' || clean === 'jpeg') return 'image/jpeg'
  if (clean === 'webp') return 'image/webp'
  if (clean === 'gif') return 'image/gif'
  return ''
}

/** 校验并规整会话里存的附件元信息（来自 sessions.json，防御性清洗） */
function sanitizeAttachments(list) {
  const out = []
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item !== 'object') continue
    const filePath = typeof item.path === 'string' ? item.path.trim() : ''
    if (!filePath) continue
    const mime = normalizeMime(item.mime) || mimeForExt(path.extname(filePath))
    if (!mime) continue
    out.push({
      path: filePath,
      name: String(item.name || path.basename(filePath)).slice(0, 120),
      mime,
      size: Number(item.size) > 0 ? Number(item.size) : 0,
    })
    if (out.length >= MAX_IMAGES_PER_MESSAGE) break
  }
  return out
}

/** 给 dsh SDK 的图片内容块 */
function toDshImageBlock({ buffer, mimeType, name }) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || [])
  const sniffed = sniffMime(buf)
  const mime = sniffed || (buf.length ? '' : normalizeMime(mimeType))
  if (!mime) throw new Error('不支持的图片格式（仅支持 PNG / JPEG / WebP / GIF）')
  return {
    type: 'image',
    data: buf.toString('base64'),
    mimeType: mime,
    ...(name ? { name: String(name).slice(0, 120) } : {}),
  }
}

/** 给 OpenAI 兼容接口的图片内容块（data URL） */
function toOpenAIImagePart({ buffer, mimeType }) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || [])
  const sniffed = sniffMime(buf)
  const mime = sniffed || (buf.length ? '' : normalizeMime(mimeType))
  if (!mime) throw new Error('不支持的图片格式（仅支持 PNG / JPEG / WebP / GIF）')
  return {
    type: 'image_url',
    image_url: { url: `data:${mime};base64,${buf.toString('base64')}` },
  }
}

function formatBytes(size) {
  const n = Number(size) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

module.exports = {
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_MESSAGE,
  IMAGE_MIMES,
  normalizeMime,
  sniffMime,
  extForMime,
  mimeForExt,
  sanitizeAttachments,
  toDshImageBlock,
  toOpenAIImagePart,
  formatBytes,
}
