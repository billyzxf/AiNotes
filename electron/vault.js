const fs = require('fs')
const fsp = require('fs/promises')
const path = require('path')

/* 笔记库的磁盘语义：扫描索引、双链解析、反向链接、标签统计。
   移植自 DeepTutor deeptutor/capabilities/obsidian/vault.py（Apache-2.0），
   保留它「读宽松、写严格、写入只增不改」的三条原则。

   纯文本规则（frontmatter / 双链 / 标签正则）放在 shared/semantics.mjs，
   渲染进程用的是同一份，避免两边各写一套导致口径不一致。 */

const IGNORED_DIRS = new Set(['node_modules', '.git', '.obsidian', '.trash', '$RECYCLE.BIN'])
const MD_EXT = new Set(['.md', '.markdown', '.mdx'])

let sem = null

/** 必须在使用前调用一次：加载共享的文本语义模块 */
async function init() {
  if (!sem) sem = await import('../shared/semantics.mjs')
  return sem
}

function requireSem() {
  if (!sem) throw new Error('vault 模块尚未初始化，请先 await vault.init()')
  return sem
}

class VaultError extends Error {}

/* ------------------------------------------------------------------ */
/* 读写：读宽松、写严格                                                  */
/* ------------------------------------------------------------------ */

/** 读：容忍坏字节。跨编辑器编辑或从 Windows 同步来的笔记常带几个乱码字节，
 *  严格解码会让一个坏文件中断整个笔记库的操作。 */
function readTextLoose(filePath) {
  return fs.readFileSync(filePath).toString('utf8')
}

/** 写：严格解码。只能部分解码的笔记写回去会把用户的字节换成 U+FFFD，
 *  所以宁可报错也不写。 */
function readTextExact(filePath) {
  const buf = fs.readFileSync(filePath)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    throw new VaultError(
      `笔记「${path.basename(filePath)}」不是合法的 UTF-8 编码，改写会损坏其中的字节。请先修正它的编码。`,
    )
  }
}

/** 把相对路径解析到笔记库内，拒绝任何越界 */
function safeJoin(root, rel) {
  const rootResolved = path.resolve(root)
  const candidate = path.resolve(rootResolved, String(rel || '').replace(/^[/\\]+/, ''))
  const relPath = path.relative(rootResolved, candidate)
  if (relPath.startsWith('..') || path.isAbsolute(relPath)) {
    throw new VaultError(`路径「${rel}」超出了笔记库范围`)
  }
  return candidate
}

function toRel(root, filePath) {
  return path.relative(root, filePath).split(path.sep).join('/')
}

/* ------------------------------------------------------------------ */
/* 索引                                                                 */
/* ------------------------------------------------------------------ */

const cache = new Map()

function parseNoteText(text) {
  const { splitFrontmatter, parseWikilinks, noteTags } = requireSem()
  const { data, body } = splitFrontmatter(text)
  return {
    frontmatter: data,
    links: parseWikilinks(body),
    tags: noteTags(data, body),
    // 索引里只留一小段正文，反向链接的摘要就不用再读一遍磁盘
    preview: body.slice(0, 2000),
  }
}

async function walkMarkdown(root) {
  const files = []
  async function walk(dir, depth) {
    if (depth > 12) return
    let entries = []
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full, depth + 1)
      } else if (MD_EXT.has(path.extname(entry.name).toLowerCase())) {
        files.push(full)
      }
    }
  }
  await walk(root, 0)
  return files
}

/** 扫描整个笔记库。带 mtime+size 缓存，没变的文件不重新解析。 */
async function buildIndex(root) {
  const empty = {
    root: null,
    notes: [],
    byPath: new Map(),
    byStem: new Map(),
    byStemLower: new Map(),
  }
  if (!root) return empty

  const previous = cache.get(root) || new Map()
  const next = new Map()
  const files = await walkMarkdown(root)

  const queue = files.slice()
  const worker = async () => {
    for (;;) {
      const filePath = queue.shift()
      if (!filePath) return
      let stat
      try {
        stat = await fsp.stat(filePath)
      } catch {
        continue
      }
      const cached = previous.get(filePath)
      let parsed
      if (cached && cached.mtime === stat.mtimeMs && cached.size === stat.size) {
        parsed = cached
      } else {
        let text = ''
        try {
          text = readTextLoose(filePath)
        } catch {
          continue
        }
        parsed = { ...parseNoteText(text), mtime: stat.mtimeMs, size: stat.size }
      }
      const name = path.basename(filePath)
      next.set(filePath, {
        ...parsed,
        path: filePath,
        rel: toRel(root, filePath),
        name,
        stem: name.replace(/\.(md|markdown|mdx)$/i, ''),
      })
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))

  cache.set(root, next)

  const notes = [...next.values()].sort((a, b) => a.rel.localeCompare(b.rel, 'zh-Hans-CN'))
  const byStem = new Map()
  const byStemLower = new Map()
  for (const note of notes) {
    if (!byStem.has(note.stem)) byStem.set(note.stem, note)
    const lower = note.stem.toLowerCase()
    if (!byStemLower.has(lower)) byStemLower.set(lower, note)
  }
  return { root, notes, byPath: next, byStem, byStemLower }
}

/** 按 Obsidian 的方式解析引用：带路径的直接找，裸名字全库按文件名匹配 */
function resolveNote(index, ref) {
  if (!index || !index.root) return null
  const { withMdSuffix } = requireSem()
  const clean = String(ref || '')
    .trim()
    .split('#')[0]
    .split('|')[0]
    .trim()
  if (!clean) return null

  if (/[/\\]/.test(clean) || /\.md$/i.test(clean)) {
    try {
      const note = index.byPath.get(safeJoin(index.root, withMdSuffix(clean)))
      if (note) return note
    } catch {
      return null
    }
    // 路径写法可能少了扩展名或用了正斜杠，再按相对路径兜一次
    const wanted = withMdSuffix(clean).split(/[/\\]/).join('/').toLowerCase()
    return index.notes.find((note) => note.rel.toLowerCase() === wanted) || null
  }

  return index.byStem.get(clean) || index.byStemLower.get(clean.toLowerCase()) || null
}

function snippet(body, query, width = 160) {
  const source = String(body || '')
  const index = source.toLowerCase().indexOf(String(query || '').toLowerCase())
  if (index < 0) return source.slice(0, width).trim().replace(/\s+/g, ' ')
  const start = Math.max(0, index - Math.floor(width / 3))
  const text = source.slice(start, start + width).trim().replace(/\s+/g, ' ')
  return `${start ? '…' : ''}${text}…`
}

function backlinks(index, filePath, limit = 100) {
  const target = index.byPath.get(filePath)
  if (!target) return []
  const out = []
  for (const note of index.notes) {
    if (note.path === target.path) continue
    const hit = note.links.some((link) => {
      const resolved = resolveNote(index, link.target)
      return resolved && resolved.path === target.path
    })
    if (!hit) continue
    out.push({
      path: note.path,
      rel: note.rel,
      name: note.name,
      stem: note.stem,
      snippet: snippet(note.preview, target.stem),
    })
    if (out.length >= limit) break
  }
  return out
}

function collectTags(index, limit = 300) {
  const counts = new Map()
  for (const note of index.notes) {
    for (const tag of note.tags) counts.set(tag, (counts.get(tag) || 0) + 1)
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
    .slice(0, limit)
    .map(([tag, count]) => ({ tag, count }))
}

function notesByTag(index, tag) {
  const { normalizeTag } = requireSem()
  const wanted = normalizeTag(tag)
  if (!wanted) return []
  return index.notes
    .filter((note) => note.tags.includes(wanted))
    .map((note) => ({ path: note.path, rel: note.rel, name: note.name, stem: note.stem }))
}

/** 给渲染进程用的精简清单：前端自己就能解析双链，不用为每个链接跑一次 IPC */
function noteList(index) {
  return index.notes.map((note) => ({
    path: note.path,
    rel: note.rel,
    name: note.name,
    stem: note.stem,
    tags: note.tags,
  }))
}

/* ------------------------------------------------------------------ */
/* 写入：只增不改                                                       */
/* ------------------------------------------------------------------ */

/** 新建笔记，已存在就拒绝覆盖 */
function createNote(root, relPath, content, frontmatter) {
  const { withMdSuffix, composeNote } = requireSem()
  const clean = String(relPath || '').trim()
  if (!clean) throw new VaultError('新建笔记需要一个非空路径')
  const target = safeJoin(root, withMdSuffix(clean))
  if (fs.existsSync(target)) {
    throw new VaultError(`「${withMdSuffix(clean)}」已经存在，不会覆盖`)
  }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, composeNote(frontmatter || {}, content || ''), 'utf8')
  return target
}

/** 追加到笔记末尾，不动原有正文 */
function appendNote(filePath, content) {
  const existing = readTextExact(filePath)
  const separator = existing.endsWith('\n') || !existing ? '' : '\n'
  fs.writeFileSync(filePath, existing + separator + (content || ''), 'utf8')
  return true
}

module.exports = {
  init,
  VaultError,
  IGNORED_DIRS,
  buildIndex,
  resolveNote,
  backlinks,
  collectTags,
  notesByTag,
  noteList,
  createNote,
  appendNote,
  readTextLoose,
  readTextExact,
  safeJoin,
  toRel,
  snippet,
}
