/* 图片保存位置规则：主进程写盘、设置界面预览、自测共用同一份纯函数。
   不依赖 Node / DOM，路径统一用 `/` 拼接（Windows 的 fs 也接受正斜杠）。 */

export const IMAGE_SAVE_MODES = ['note-assets', 'note-subdir', 'root-dir', 'custom']
export const DEFAULT_IMAGE_SAVE = { mode: 'note-assets', subdir: 'images', customDir: '' }

export const IMAGE_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
}

export const IMAGE_EXT_BY_MIME = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
  'image/x-icon': '.ico',
  'image/vnd.microsoft.icon': '.ico',
  'image/avif': '.avif',
}

/** 统一成 Uint8Array（兼容 Buffer / ArrayBuffer / TypedArray / 数字数组） */
export function toBytes(input) {
  if (!input) return new Uint8Array(0)
  if (input instanceof Uint8Array) return input
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  if (Array.isArray(input)) return Uint8Array.from(input)
  return new Uint8Array(0)
}

/** 相对子目录清洗：去掉 ..、盘符冒号与非法字符；返回 `a/b`，空串代表不可用 */
export function cleanRelDir(input) {
  const raw = String(input ?? '').trim()
  if (!raw) return ''
  return raw
    .split(/[\\/]+/)
    .map((part) => part.trim())
    .filter((part) => part && !/^\.+$/.test(part))
    .map((part) => part.replace(/[<>:"|?*\u0000-\u001f]/g, '').trim())
    .filter(Boolean)
    .join('/')
}

export function isAbsoluteDir(p) {
  const s = String(p || '').trim()
  return /^[a-zA-Z]:[\\/]/.test(s) || /^\\\\/.test(s) || s.startsWith('/')
}

function toPosix(p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
}

function dirOfPosix(filePath) {
  const p = toPosix(filePath)
  const idx = p.lastIndexOf('/')
  if (idx < 0) return ''
  return p.slice(0, idx) || '/'
}

/** 归一化配置：未知模式回落默认；子目录为空时用默认 `images` */
export function normalizeImageSave(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const mode = IMAGE_SAVE_MODES.includes(src.mode) ? src.mode : 'note-assets'
  return {
    mode,
    subdir: cleanRelDir(src.subdir) || DEFAULT_IMAGE_SAVE.subdir,
    customDir: typeof src.customDir === 'string' ? src.customDir.trim() : '',
  }
}

/** 按配置算出图片目录（绝对路径，`/` 分隔）；缺省条件返回空串由调用方报错 */
export function resolveImageDir(save, { root = '', notePath = '' } = {}) {
  const cfg = normalizeImageSave(save)
  if (cfg.mode === 'custom') return isAbsoluteDir(cfg.customDir) ? toPosix(cfg.customDir) : ''
  const r = toPosix(root)
  const noteDir = notePath ? dirOfPosix(notePath) : ''
  const base = noteDir || r
  if (cfg.mode === 'root-dir') return r ? `${r}/${cfg.subdir}` : ''
  if (cfg.mode === 'note-subdir') return base ? `${base}/${cfg.subdir}` : ''
  return base ? `${base}/assets` : ''
}

/** 目标绝对路径 → 相对笔记目录的 Markdown 路径（跨盘符时退回绝对路径） */
export function relativeImagePath(notePath, absTarget) {
  const target = toPosix(absTarget)
  if (!target) return ''
  const noteDir = notePath ? dirOfPosix(notePath) : ''
  if (!noteDir) return target
  const noteDrive = /^([a-zA-Z]:)/.exec(noteDir)
  const targetDrive = /^([a-zA-Z]:)/.exec(target)
  const isUnc = (s) => s.startsWith('//')
  if (noteDrive && targetDrive && noteDrive[1].toLowerCase() !== targetDrive[1].toLowerCase()) {
    return target
  }
  if (Boolean(noteDrive) !== Boolean(targetDrive)) return target
  if (isUnc(noteDir) !== isUnc(target)) return target

  const a = noteDir.split('/').filter(Boolean)
  const b = target.split('/').filter(Boolean)
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const up = a.length - i
  const rest = b.slice(i)
  return [...Array(up).fill('..'), ...rest].join('/') || '.'
}

/** 按文件头判断图片扩展名（PNG / JPEG / GIF / WebP / BMP / ICO / AVIF / SVG） */
export function detectImageExt(input) {
  const b = toBytes(input)
  if (!b.length) return ''
  const head = (start, len) => {
    let out = ''
    const end = Math.min(b.length, start + len)
    for (let i = start; i < end; i++) out += String.fromCharCode(b[i])
    return out
  }
  if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return '.png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return '.jpg'
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xd8) return '.jpg'
  if (b.length >= 4 && head(0, 3) === 'GIF') return '.gif'
  if (b.length >= 12 && head(0, 4) === 'RIFF' && head(8, 4) === 'WEBP') return '.webp'
  if (b.length >= 2 && head(0, 2) === 'BM') return '.bmp'
  if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return '.ico'
  if (b.length >= 12 && head(4, 4) === 'ftyp') {
    const brand = head(8, 4).toLowerCase()
    if (brand === 'avif' || brand === 'avis') return '.avif'
  }
  const text = head(0, 512).replace(/^\ufeff/, '').trimStart().toLowerCase()
  if (text.startsWith('<svg') || (text.startsWith('<?xml') && text.includes('<svg'))) return '.svg'
  return ''
}

/** 扩展名：优先文件头，其次 MIME，再其次文件名；都没有按 .png */
export function extForImage({ mime = '', name = '', bytes } = {}) {
  const byBytes = detectImageExt(bytes)
  if (byBytes) return byBytes
  const m = String(mime || '').trim().toLowerCase()
  if (IMAGE_EXT_BY_MIME[m]) return IMAGE_EXT_BY_MIME[m]
  const ext = (/\.([a-zA-Z0-9]{2,6})$/.exec(String(name || '')) || [])[1]
  if (ext && IMAGE_MIME_BY_EXT[`.${ext.toLowerCase()}`]) return `.${ext.toLowerCase()}`
  return '.png'
}

/** 文件名主干清洗（去扩展名与非法字符）；通用名（image、截图等）返回空串，改用时间戳 */
export function sanitizeStem(name) {
  let stem = String(name || '')
    .replace(/^.*[\\/]/, '')
    .replace(/\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i, '')
    .replace(/[<>:"|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!stem || stem === '.' || stem === '..') return ''
  if (/^(image|img|图片|截图|剪贴板图片|screenshot|clipboard|paste)(\s*\(\d+\)|\s*\d+)?$/i.test(stem)) return ''
  return stem.slice(0, 48).trim()
}

/** 生成不冲突的图片文件名：有原始名用原名，否则 image-<时间戳>；冲突时加 -1/-2 */
export function buildImageFileName({ name = '', ext = '.png', timestamp = '', exists = () => false } = {}) {
  const stem = sanitizeStem(name) || `image-${timestamp || 'pasted'}`
  let candidate = `${stem}${ext}`
  let i = 1
  while (exists(candidate) && i < 10000) {
    candidate = `${stem}-${i}${ext}`
    i++
  }
  return candidate
}

/** 设置界面用的一行目录说明 */
export function imageDirHint(save) {
  const cfg = normalizeImageSave(save)
  if (cfg.mode === 'note-subdir') return `笔记同目录/${cfg.subdir}/`
  if (cfg.mode === 'root-dir') return `笔记库根目录/${cfg.subdir}/`
  if (cfg.mode === 'custom') return cfg.customDir || '（尚未选择目录）'
  return '笔记同目录/assets/'
}
