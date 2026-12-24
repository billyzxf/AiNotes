import {
  noteTags,
  parseWikilinks,
  removePropertyRaw,
  setPropertyRaw,
  splitFrontmatter,
} from '../../shared/semantics.mjs'

/* 渲染进程侧的库语义：解析双链目标、算标签、改 frontmatter。
   解析规则和主进程索引共用 shared/semantics.mjs，这里只做「对着笔记清单查目标」。 */

export function buildResolver(notes) {
  const byStem = new Map()
  const byStemLower = new Map()
  const byRel = new Map()
  for (const note of notes || []) {
    if (!byStem.has(note.stem)) byStem.set(note.stem, note)
    const lower = note.stem.toLowerCase()
    if (!byStemLower.has(lower)) byStemLower.set(lower, note)
    byRel.set(String(note.rel).toLowerCase(), note)
  }

  return function resolve(ref) {
    const clean = String(ref || '')
      .trim()
      .split('#')[0]
      .split('|')[0]
      .trim()
    if (!clean) return null
    if (/[/\\]/.test(clean) || /\.md$/i.test(clean)) {
      const wanted = (/\.md$/i.test(clean) ? clean : `${clean}.md`)
        .split(/[/\\]/)
        .join('/')
        .toLowerCase()
      return byRel.get(wanted) || null
    }
    return byStem.get(clean) || byStemLower.get(clean.toLowerCase()) || null
  }
}

/** 当前笔记的出链：按出现顺序去重，带上是否已存在 */
export function outlinksOf(text, resolve) {
  const seen = new Set()
  const out = []
  for (const link of parseWikilinks(text)) {
    if (seen.has(link.target)) continue
    seen.add(link.target)
    const note = resolve(link.target)
    out.push({
      ...link,
      path: note ? note.path : null,
      rel: note ? note.rel : null,
      exists: Boolean(note),
    })
  }
  return out
}

export function tagsOf(text) {
  const { data, body } = splitFrontmatter(text)
  return noteTags(data, body)
}

export function frontmatterOf(text) {
  return splitFrontmatter(text).data
}

/**
 * 改 frontmatter 的一个键，返回要替换的区间 { from, to, insert }。
 * 只动 frontmatter 那一块，正文一个字节都不碰。
 */
export function setPropertyEdit(text, key, value) {
  const { raw, end } = splitFrontmatter(text)
  return { from: 0, to: end, insert: `---\n${setPropertyRaw(raw, key, value)}\n---\n` }
}

export function removePropertyEdit(text, key) {
  const { raw, end } = splitFrontmatter(text)
  const nextRaw = removePropertyRaw(raw, key)
  return { from: 0, to: end, insert: nextRaw.trim() ? `---\n${nextRaw}\n---\n` : '' }
}

/** 属性面板里展示用的键值列表 */
export function propertyEntries(data) {
  return Object.entries(data || {}).map(([key, value]) => ({
    key,
    value,
    text: Array.isArray(value) ? value.join(', ') : String(value ?? ''),
    isList: Array.isArray(value),
  }))
}
