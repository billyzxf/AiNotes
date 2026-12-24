/* 笔记的纯文本语义：frontmatter、双链、行内标签。
   主进程（索引/反链）和渲染进程（编辑器装饰、属性面板）共用这一份，
   保证「编辑器里渲染出来的双链」和「索引统计到的双链」是同一批。
   本文件不依赖任何 Node / 浏览器 API。 */

/* [[目标#小节|显示名]]，![[...]] 是嵌入，语法相同 */
export const WIKILINK_RE = /(!?)\[\[([^\]\n]+)\]\]/g
/* 行内 #标签（支持 #a/b 嵌套与中文），不会误伤 "# 标题"（# 后必须紧跟非空白）。
   前面允许空白或常见的中文标点 —— 中文写作里「标签：#演示」这种写法很常见。 */
export const INLINE_TAG_RE =
  /(?:^|(?<=[\s\u3000：:，,、；;（(【\[「]))#([A-Za-z0-9_\u4e00-\u9fa5][A-Za-z0-9_\u4e00-\u9fa5/-]*)/g
export const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/* ------------------------------------------------------------------ */
/* frontmatter                                                         */
/* ------------------------------------------------------------------ */

export function parseScalar(raw) {
  const value = String(raw ?? '').trim()
  if (value === '') return ''
  if (/^"(?:[^"\\]|\\.)*"$/.test(value) || /^'(?:[^']|')*'$/.test(value)) return value.slice(1, -1)
  if (value === 'true') return true
  if (value === 'false') return false
  if (value === 'null' || value === '~') return null
  if (/^-?\d+$/.test(value)) return Number(value)
  if (/^-?\d*\.\d+$/.test(value)) return Number(value)
  return value
}

/** 够用的 YAML 子集：标量、行内数组、缩进列表。解析不了就原样当字符串。 */
export function parseYaml(src) {
  const out = {}
  const lines = String(src || '').split(/\r?\n/)
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim() || /^\s*#/.test(line)) {
      i++
      continue
    }
    const match = /^([^\s:][^:]*?)\s*:\s*(.*)$/.exec(line)
    if (!match) {
      i++
      continue
    }
    const key = match[1].trim()
    const rest = match[2].trim()

    if (rest === '') {
      const items = []
      let j = i + 1
      while (j < lines.length && /^[ \t]+-\s*/.test(lines[j])) {
        items.push(parseScalar(lines[j].replace(/^[ \t]+-\s*/, '')))
        j++
      }
      if (items.length) {
        out[key] = items
        i = j
        continue
      }
      out[key] = ''
      i++
      continue
    }

    if (rest.startsWith('[') && rest.endsWith(']')) {
      out[key] = rest
        .slice(1, -1)
        .split(',')
        .map((item) => parseScalar(item))
        .filter((item) => item !== '')
    } else {
      out[key] = parseScalar(rest)
    }
    i++
  }
  return out
}

export function dumpScalar(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  const text = String(value)
  if (text === '' || /[:#[\]{},&*!|>'"%@`]/.test(text) || /^\s|\s$/.test(text)) {
    return JSON.stringify(text)
  }
  return text
}

export function renderProperty(key, value) {
  if (Array.isArray(value)) {
    if (!value.length) return [`${key}: []`]
    return [`${key}:`, ...value.map((item) => `  - ${dumpScalar(item)}`)]
  }
  return [`${key}: ${dumpScalar(value)}`]
}

export function dumpYaml(data) {
  const lines = []
  for (const [key, value] of Object.entries(data || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      lines.push(`${key}: ${JSON.stringify(value)}`)
    } else {
      lines.push(...renderProperty(key, value))
    }
  }
  return lines.join('\n')
}

/**
 * 拆成 { data, body, raw, end }。
 * frontmatter 坏了就当它不存在，正文原样返回 —— 宁可少认一个属性，也不误删正文。
 */
export function splitFrontmatter(text) {
  const source = String(text ?? '')
  const match = FRONTMATTER_RE.exec(source)
  if (!match) return { data: {}, body: source, raw: '', end: 0 }
  const raw = match[1]
  let data
  try {
    data = parseYaml(raw)
  } catch {
    return { data: {}, body: source, raw: '', end: 0 }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { data: {}, body: source, raw: '', end: 0 }
  }
  return { data, body: source.slice(match[0].length), raw, end: match[0].length }
}

export function composeNote(data, body) {
  if (!data || !Object.keys(data).length) return body
  return `---\n${dumpYaml(data)}\n---\n${body}`
}

/** 在原始 frontmatter 文本里改一个键，其余行（注释、顺序、写法）原样保留 */
export function setPropertyRaw(raw, key, value) {
  const lines = raw === '' ? [] : String(raw).split(/\r?\n/)
  const keyRe = new RegExp(`^${escapeRegExp(key)}\\s*:`)
  const index = lines.findIndex((line) => keyRe.test(line))
  const block = renderProperty(key, value)

  if (index === -1) {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
    return [...lines, ...block].join('\n')
  }

  let end = index + 1
  while (end < lines.length && /^[ \t]+\S/.test(lines[end])) end++
  lines.splice(index, end - index, ...block)
  return lines.join('\n')
}

/** 从原始 frontmatter 文本里删掉一个键 */
export function removePropertyRaw(raw, key) {
  const lines = raw === '' ? [] : String(raw).split(/\r?\n/)
  const keyRe = new RegExp(`^${escapeRegExp(key)}\\s*:`)
  const index = lines.findIndex((line) => keyRe.test(line))
  if (index === -1) return lines.join('\n')
  let end = index + 1
  while (end < lines.length && /^[ \t]+\S/.test(lines[end])) end++
  lines.splice(index, end - index)
  return lines.join('\n')
}

/* ------------------------------------------------------------------ */
/* 双链与标签                                                           */
/* ------------------------------------------------------------------ */

export function parseLinkTarget(inner) {
  const text = String(inner || '')
  const pipe = text.indexOf('|')
  const beforeAlias = pipe === -1 ? text : text.slice(0, pipe)
  const alias = pipe === -1 ? '' : text.slice(pipe + 1).trim()
  const hashIndex = beforeAlias.search(/[#^]/)
  const target = (hashIndex === -1 ? beforeAlias : beforeAlias.slice(0, hashIndex)).trim()
  const anchor = hashIndex === -1 ? '' : beforeAlias.slice(hashIndex).trim()
  return { target, anchor, alias }
}

/** 扫出文本里所有双链 */
export function parseWikilinks(text) {
  const links = []
  const source = String(text || '')
  WIKILINK_RE.lastIndex = 0
  let match
  while ((match = WIKILINK_RE.exec(source))) {
    const parsed = parseLinkTarget(match[2])
    if (!parsed.target) continue
    links.push({ ...parsed, embed: match[1] === '!' })
  }
  return links
}

/** 去掉代码块和行内代码，避免把代码里的 # 当成标签 */
export function stripCode(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
}

export function inlineTags(text) {
  const tags = []
  const source = stripCode(text)
  INLINE_TAG_RE.lastIndex = 0
  let match
  while ((match = INLINE_TAG_RE.exec(source))) tags.push(match[1])
  return tags
}

export function normalizeTag(tag) {
  return String(tag ?? '')
    .trim()
    .replace(/^#/, '')
}

/** 一篇笔记的全部标签：frontmatter 的 tags + 行内 #标签，去重 */
export function noteTags(frontmatter, body) {
  const seen = new Set()
  const out = []
  const push = (tag) => {
    const clean = normalizeTag(tag)
    if (!clean || seen.has(clean)) return
    seen.add(clean)
    out.push(clean)
  }
  const fmTags = frontmatter ? frontmatter.tags : null
  if (typeof fmTags === 'string') fmTags.split(/[,\s]+/).forEach(push)
  else if (Array.isArray(fmTags)) fmTags.forEach((tag) => push(String(tag)))
  inlineTags(body).forEach(push)
  return out
}

export function withMdSuffix(rel) {
  return /\.md$/i.test(rel) ? rel : `${rel}.md`
}
