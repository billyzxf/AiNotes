/* 普通 Markdown 链接（[文字](地址)）的目标解析与标题锚点匹配。
   纯函数模块，不依赖 DOM / Node，方便自测和渲染端共用。 */

export function safeDecode(text) {
  const value = String(text || '')
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** 从 lezer Link 节点的 URL 或原始括号内容提取干净的地址 */
export function cleanLinkHref(raw) {
  let value = String(raw || '').trim()
  if (value.startsWith('<') && value.includes('>')) {
    return value.slice(1, value.indexOf('>')).trim()
  }
  // 去掉可选的 "title" / 'title'
  value = value.replace(/\s+["'][^"']*["']\s*$/, '').trim()
  return value
}

export function dirnameOf(filePath) {
  const s = String(filePath || '').replace(/\\/g, '/')
  const idx = s.lastIndexOf('/')
  if (idx < 0) return ''
  if (idx === 0) return '/'
  if (/^[A-Za-z]:$/.test(s.slice(0, idx))) return s.slice(0, idx + 1) + '/'
  return s.slice(0, idx)
}

export function normalizeAbsPath(p) {
  const raw = String(p || '').replace(/\\/g, '/')
  const prefixMatch = /^([A-Za-z]:)?(\/)?/.exec(raw)
  const drive = prefixMatch[1] || ''
  const rooted = Boolean(prefixMatch[2])
  const rest = raw.slice(prefixMatch[0].length)
  const parts = rest.split('/').filter(Boolean)
  const stack = []
  for (const part of parts) {
    if (part === '.') continue
    if (part === '..') {
      if (stack.length && stack[stack.length - 1] !== '..') stack.pop()
      else if (!drive && !rooted) stack.push('..')
      continue
    }
    stack.push(part)
  }
  const body = stack.join('/')
  if (drive) return `${drive}/${body}`.replace(/\/$/, '') || `${drive}/`
  if (rooted) return `/${body}`
  return body
}

function pathKey(p) {
  return normalizeAbsPath(p).toLowerCase()
}

export function slugifyHeading(title) {
  return String(title || '')
    .trim()
    .toLowerCase()
    .replace(/[\s]+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
}

function normalizeHeadingTitle(title) {
  return String(title || '')
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/\s*#+\s*$/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * 在标题列表 [{ title, line }] 里找锚点对应的行号，找不到返回 null。
 * 支持：精确标题文字、GitHub/Typora 的 slug（空格转 -、去标点）、忽略大小写、URL 编码。
 */
export function findHeadingLine(headings, anchor) {
  const list = Array.isArray(headings) ? headings : []
  const decoded = safeDecode(String(anchor || '').replace(/^#/, '')).trim()
  if (!decoded) return null
  const want = normalizeHeadingTitle(decoded)
  const wantSlug = slugifyHeading(decoded)

  for (const h of list) {
    if (normalizeHeadingTitle(h.title) === want) return h.line
  }
  if (wantSlug) {
    for (const h of list) {
      if (slugifyHeading(normalizeHeadingTitle(h.title)) === wantSlug) return h.line
    }
  }
  // 宽松兜底：去掉首尾符号后标题包含锚点
  const bare = want.replace(/^[\s\-—:：#]+|[\s\-—:：#]+$/g, '')
  if (bare.length >= 2) {
    for (const h of list) {
      if (normalizeHeadingTitle(h.title).includes(bare)) return h.line
    }
  }
  return null
}

/**
 * 解析 Markdown 链接 href：
 *   当前文件 { type: 'anchor', anchor }
 *   外部链接 { type: 'external', url }
 *   文件     { type: 'file', path: 规范化绝对路径, anchor, exists }
 */
export function parseMarkdownHref(href, currentFile, vaultNotes = []) {
  const raw = safeDecode(cleanLinkHref(href))
  if (!raw) return { type: 'invalid' }
  if (raw.startsWith('#')) return { type: 'anchor', anchor: raw.slice(1) }
  if (/^(https?:\/\/|mailto:|tel:)/i.test(raw)) return { type: 'external', url: cleanLinkHref(href) }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw) && !/^[a-zA-Z]:[\\/]/.test(raw)) {
    return { type: 'invalid' }
  }

  const hashIdx = raw.indexOf('#')
  let relPart = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw
  const anchor = hashIdx >= 0 ? raw.slice(hashIdx + 1) : ''
  const queryIdx = relPart.indexOf('?')
  if (queryIdx >= 0) relPart = relPart.slice(0, queryIdx)
  relPart = relPart.trim()
  if (!relPart) return anchor ? { type: 'anchor', anchor } : { type: 'invalid' }

  const normalizedRel = relPart.replace(/\\/g, '/')
  let abs
  if (/^[A-Za-z]:\//.test(normalizedRel)) abs = normalizeAbsPath(normalizedRel)
  else if (normalizedRel.startsWith('/')) {
    const dir = dirnameOf(currentFile)
    const drive = /^([A-Za-z]:)/.exec(dir)
    abs = drive ? normalizeAbsPath(`${drive[1]}${normalizedRel}`) : normalizeAbsPath(normalizedRel)
  } else {
    abs = normalizeAbsPath(`${dirnameOf(currentFile)}/${normalizedRel}`)
  }

  // 相对路径找不到、但写的是库内相对路径（如子目录里的 README.md）时兜底按 note.rel 匹配
  const notes = Array.isArray(vaultNotes) ? vaultNotes : []
  const findNote = (candidate) =>
    notes.find((note) => note?.path && pathKey(note.path) === pathKey(candidate))

  const bareRel = normalizedRel.replace(/^\.\//, '').replace(/\.(md|markdown)$/i, '').toLowerCase()
  const hasDocExt = /\.(md|markdown)$/i.test(normalizedRel)
  const looksLikeDoc = hasDocExt || !/\.[A-Za-z0-9]{1,5}$/.test(abs.split('/').pop() || '')

  // 1) 优先匹配相对当前文件所在目录的路径（标准 Markdown 语义）
  let found = findNote(abs)
  if (!found && looksLikeDoc) {
    const stemAbs = /\.(md|markdown)$/i.test(abs) ? abs.replace(/\.(md|markdown)$/i, '') : abs
    found = findNote(`${stemAbs}.md`)
  }

  // 2) 库内相对路径后缀兜底（如子目录笔记里写 [README.md](README.md) 指向库根 README.md）
  if (!found && looksLikeDoc && bareRel) {
    found = notes.find((note) => {
      if (!note?.path || !/\.(md|markdown)$/i.test(note.path)) return false
      const noteRel = String(note.rel || note.path.replace(/\\/g, '/')).replace(/\\/g, '/')
      const noteStem = noteRel.replace(/\.(md|markdown)$/i, '').toLowerCase()
      return noteStem === bareRel || noteStem.endsWith(`/${bareRel}`)
    })
  }

  const finalPath = found
    ? found.path
    : looksLikeDoc
      ? `${abs.replace(/\.(md|markdown)$/i, '')}.md`
      : abs
  const isMd = /\.(md|markdown)$/i.test(finalPath)
  return {
    type: isMd ? 'file' : 'asset',
    path: finalPath,
    anchor,
    exists: Boolean(found),
  }
}

export function extractHeadingsFromText(text) {
  const items = []
  const lines = String(text || '').split(/\r?\n/)
  let fence = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (fence) {
      if (new RegExp(`^\\${fence}{3,}\\s*$`).test(trimmed)) fence = null
      continue
    }
    const fm = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fm) {
      fence = fm[1][0]
      continue
    }
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (m) items.push({ level: m[1].length, title: m[2], line: i + 1 })
  }
  return items
}

