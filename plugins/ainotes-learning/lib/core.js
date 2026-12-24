import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

export class LearningError extends Error {
  constructor(message, code = 'BAD_REQUEST', status = 400) {
    super(message)
    this.name = 'LearningError'
    this.code = code
    this.status = status
  }
}

export const NOTE_EXTS = new Set(['.md', '.markdown'])
export const PDF_EXTS = new Set(['.pdf'])
export const DOC_EXTS = new Set([...NOTE_EXTS, ...PDF_EXTS])
export const COLORS = new Set(['yellow', 'green', 'blue', 'pink'])

const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'dist-app', 'release',
  'build', 'coverage', 'vendor', '.workbuddy', '.next', '.turbo',
])

const MAX_NOTE_BYTES = 8 * 1024 * 1024
const MAX_PDF_PAGES_PER_READ = 16
const MAX_PDF_CHARS_PER_READ = 36000
const MAX_WEB_BYTES = 3 * 1024 * 1024

export function hashText(value) {
  return crypto.createHash('sha1').update(String(value)).digest('hex')
}

function isHiddenName(name) {
  return name.startsWith('.')
}

function normalizeRelative(input) {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new LearningError('缺少文件路径', 'BAD_PATH')
  }
  const raw = input.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '')
  if (raw === '' || raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) {
    throw new LearningError('只能使用笔记库内的相对路径', 'BAD_PATH')
  }
  const parts = raw.split('/')
  if (parts.some(part => part === '..' || part === '.' || part === '')) {
    throw new LearningError('路径包含非法片段', 'BAD_PATH')
  }
  return parts.join('/')
}

/**
 * Resolve a vault-relative path to an absolute path that is provably inside the vault.
 * @param {string} vault
 * @param {string} relative
 * @returns {{abs:string,rel:string}}
 */
export function resolveInVault(vault, relative) {
  const rel = normalizeRelative(relative)
  const root = path.resolve(vault)
  const abs = path.resolve(root, ...rel.split('/'))
  const prefix = root.endsWith(path.sep) ? root : root + path.sep
  if (abs !== root && !abs.startsWith(prefix)) {
    throw new LearningError('路径超出笔记库范围', 'BAD_PATH')
  }
  return { abs, rel }
}

export function assertVault(vault) {
  if (typeof vault !== 'string' || vault.trim() === '') {
    throw new LearningError('没有选择笔记库', 'NO_VAULT')
  }
  const abs = path.resolve(vault)
  let stat
  try {
    stat = fs.statSync(abs)
  } catch {
    throw new LearningError(`笔记库目录不存在：${abs}`, 'NO_VAULT', 404)
  }
  if (!stat.isDirectory()) throw new LearningError(`笔记库路径不是目录：${abs}`, 'NO_VAULT')
  return abs
}

function kindOfPath(rel) {
  const ext = path.extname(rel).toLowerCase()
  if (NOTE_EXTS.has(ext)) return 'note'
  if (PDF_EXTS.has(ext)) return 'pdf'
  return null
}

function walkVault(root) {
  const files = []
  const dirs = []
  const visit = (dir, relDir, depth) => {
    if (depth > 12) return
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (files.length >= 4000) return
      if (entry.isDirectory()) {
        if (isHiddenName(entry.name) || IGNORED_DIRS.has(entry.name)) continue
        const childRel = relDir ? `${relDir}/${entry.name}` : entry.name
        dirs.push(childRel)
        visit(path.join(dir, entry.name), childRel, depth + 1)
        continue
      }
      if (isHiddenName(entry.name)) continue
      if (!entry.isFile()) continue
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      const kind = kindOfPath(rel)
      if (!kind) continue
      let stat
      try { stat = fs.statSync(path.join(dir, entry.name)) } catch { continue }
      files.push({
        path: rel,
        name: entry.name,
        title: path.basename(entry.name, path.extname(entry.name)),
        dir: relDir,
        kind,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      })
    }
  }
  visit(root, '', 0)
  files.sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN'))
  dirs.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  return { files, dirs }
}

export function scanVault(vault) {
  const root = assertVault(vault)
  const { files, dirs } = walkVault(root)
  return {
    vault: root,
    files,
    dirs,
    counts: {
      notes: files.filter(file => file.kind === 'note').length,
      pdfs: files.filter(file => file.kind === 'pdf').length,
    },
  }
}

function statNote(abs) {
  const stat = fs.statSync(abs)
  if (!stat.isFile()) throw new LearningError('目标不是普通文件', 'NOT_FILE')
  if (stat.size > MAX_NOTE_BYTES) {
    throw new LearningError(`Markdown 文件超过 ${Math.round(MAX_NOTE_BYTES / 1024 / 1024)} MB，无法在阅读器里打开`, 'TOO_LARGE')
  }
  return stat
}

export function readNote(vault, relative) {
  const { abs, rel } = resolveInVault(vault, relative)
  if (!NOTE_EXTS.has(path.extname(rel).toLowerCase())) {
    throw new LearningError('这不是 Markdown 文件', 'BAD_TYPE')
  }
  const stat = statNote(abs)
  return {
    path: rel,
    title: path.basename(rel, path.extname(rel)),
    content: fs.readFileSync(abs, 'utf8'),
    size: stat.size,
    mtimeMs: stat.mtimeMs,
  }
}

export function createNote(vault, relative, content) {
  const root = assertVault(vault)
  let rel = normalizeRelative(relative)
  if (!/\.[^/]+$/.test(path.basename(rel))) rel += '.md'
  if (!NOTE_EXTS.has(path.extname(rel).toLowerCase())) {
    throw new LearningError('新笔记必须使用 .md 或 .markdown 后缀', 'BAD_TYPE')
  }
  const { abs } = resolveInVault(root, rel)
  const title = path.basename(rel, path.extname(rel))
  const initial = typeof content === 'string' ? content : `# ${title}\n\n`
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  try {
    fs.writeFileSync(abs, initial, { encoding: 'utf8', flag: 'wx' })
  } catch (error) {
    if (error?.code === 'EEXIST') throw new LearningError('同名笔记已经存在', 'ALREADY_EXISTS', 409)
    throw error
  }
  return readNote(root, rel)
}

export function saveNote(vault, relative, content, expectedMtimeMs) {
  const { abs, rel } = resolveInVault(vault, relative)
  if (!NOTE_EXTS.has(path.extname(rel).toLowerCase())) {
    throw new LearningError('这不是 Markdown 文件', 'BAD_TYPE')
  }
  if (typeof content !== 'string') throw new LearningError('笔记内容必须是文本', 'BAD_VALUE')
  const stat = statNote(abs)
  if (typeof expectedMtimeMs === 'number' && Number.isFinite(expectedMtimeMs)
      && Math.abs(stat.mtimeMs - expectedMtimeMs) > 1.5) {
    throw new LearningError('磁盘上的文件已经被其他操作修改，请重新加载后再保存', 'STALE', 409)
  }
  fs.writeFileSync(abs, content, 'utf8')
  const next = statNote(abs)
  return {
    path: rel,
    title: path.basename(rel, path.extname(rel)),
    content,
    size: next.size,
    mtimeMs: next.mtimeMs,
  }
}

function assertUserRelative(relative) {
  const rel = normalizeRelative(relative)
  if (rel.split('/').some(part => part.startsWith('.'))) {
    throw new LearningError('不能操作隐藏文件或内部目录', 'BAD_PATH')
  }
  return rel
}

export function createFolder(vault, relative) {
  const root = assertVault(vault)
  const rel = assertUserRelative(relative)
  const { abs } = resolveInVault(root, rel)
  if (fs.existsSync(abs)) {
    if (fs.statSync(abs).isDirectory()) return { path: rel }
    throw new LearningError('同名文件已经存在', 'ALREADY_EXISTS', 409)
  }
  fs.mkdirSync(abs, { recursive: true })
  return { path: rel }
}

function renameAnnotationPaths(vault, fromRel, toRel) {
  const store = readStore(vault)
  let changed = false
  const next = {}
  for (const [key, value] of Object.entries(store.pdf)) {
    if (key === fromRel) {
      changed = true
      if (PDF_EXTS.has(path.extname(toRel).toLowerCase())) next[toRel] = value
    } else if (key.startsWith(`${fromRel}/`)) {
      changed = true
      next[`${toRel}${key.slice(fromRel.length)}`] = value
    } else {
      next[key] = value
    }
  }
  if (changed) {
    store.pdf = next
    writeStore(vault, store)
  }
}

function removeAnnotationPaths(vault, rel) {
  const store = readStore(vault)
  let changed = false
  for (const key of Object.keys(store.pdf)) {
    if (key === rel || key.startsWith(`${rel}/`)) {
      delete store.pdf[key]
      changed = true
    }
  }
  if (changed) writeStore(vault, store)
}

export function renamePath(vault, fromRelative, toRelative) {
  const root = assertVault(vault)
  const fromRel = assertUserRelative(fromRelative)
  const toRel = assertUserRelative(toRelative)
  const source = resolveInVault(root, fromRel)
  const destination = resolveInVault(root, toRel)
  if (source.abs === destination.abs) return { path: toRel }
  if (toRel.startsWith(`${fromRel}/`)) {
    throw new LearningError('不能把文件夹移动到它自己里面', 'BAD_PATH')
  }
  if (!fs.existsSync(source.abs)) throw new LearningError('要重命名的文件或文件夹不存在', 'NOT_FOUND', 404)
  if (fs.existsSync(destination.abs)) throw new LearningError('目标路径已经存在', 'ALREADY_EXISTS', 409)
  fs.mkdirSync(path.dirname(destination.abs), { recursive: true })
  fs.renameSync(source.abs, destination.abs)
  renameAnnotationPaths(root, fromRel, toRel)
  return { path: toRel }
}

export function deletePath(vault, relative) {
  const root = assertVault(vault)
  const rel = assertUserRelative(relative)
  const { abs } = resolveInVault(root, rel)
  if (!fs.existsSync(abs)) throw new LearningError('要删除的文件或文件夹不存在', 'NOT_FOUND', 404)
  const trashRoot = path.join(root, '.ainotes', 'learning', 'trash')
  fs.mkdirSync(trashRoot, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  let destination = path.join(trashRoot, `${stamp}-${path.basename(abs)}`)
  let suffix = 1
  while (fs.existsSync(destination)) destination = path.join(trashRoot, `${stamp}-${suffix++}-${path.basename(abs)}`)
  fs.renameSync(abs, destination)
  removeAnnotationPaths(root, rel)
  return { path: rel, trashedTo: path.relative(root, destination).replace(/\\/g, '/') }
}

/* ------------------------------------------------------------------------- */
/* PDF annotations                                                           */
/* ------------------------------------------------------------------------- */

function annotationStore(vault) {
  return path.join(assertVault(vault), '.ainotes', 'learning', 'annotations.json')
}

function emptyStore() {
  return { version: 1, pdf: {} }
}

function readStore(vault) {
  const storePath = annotationStore(vault)
  if (!fs.existsSync(storePath)) return emptyStore()
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'))
    if (!parsed || parsed.version !== 1 || !parsed.pdf || typeof parsed.pdf !== 'object') return emptyStore()
    return parsed
  } catch {
    throw new LearningError('批注数据文件损坏，无法读取', 'ANNOTATION_STORE_BAD', 500)
  }
}

function writeStore(vault, store) {
  const storePath = annotationStore(vault)
  fs.mkdirSync(path.dirname(storePath), { recursive: true })
  const temp = `${storePath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(temp, JSON.stringify(store, null, 2), 'utf8')
  fs.renameSync(temp, storePath)
}

function assertPdfRel(vault, relative) {
  const { abs, rel } = resolveInVault(vault, relative)
  if (!PDF_EXTS.has(path.extname(rel).toLowerCase())) {
    throw new LearningError('批注只能关联 PDF 文件', 'BAD_TYPE')
  }
  if (!fs.existsSync(abs)) throw new LearningError('PDF 文件不存在', 'NOT_FOUND', 404)
  return rel
}

function cleanAnnotation(input) {
  if (!input || typeof input !== 'object') throw new LearningError('批注数据无效', 'BAD_VALUE')
  const page = Number(input.page)
  if (!Number.isInteger(page) || page < 1) throw new LearningError('批注页码无效', 'BAD_VALUE')
  const text = typeof input.text === 'string' ? input.text.trim() : ''
  if (!text) throw new LearningError('高亮文字为空', 'BAD_VALUE')
  const rects = Array.isArray(input.rects)
    ? input.rects.slice(0, 200).map(rect => ({
        x: Number(rect?.x), y: Number(rect?.y), w: Number(rect?.w), h: Number(rect?.h),
      })).filter(rect => [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)
        && rect.w > 0 && rect.h > 0)
    : []
  const color = COLORS.has(input.color) ? input.color : 'yellow'
  const id = typeof input.id === 'string' && input.id.trim()
    ? input.id.trim().slice(0, 100)
    : `ann_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`
  const now = Date.now()
  return {
    id,
    page,
    text: text.slice(0, 20000),
    rects,
    color,
    note: typeof input.note === 'string' ? input.note.slice(0, 8000) : '',
    createdAt: Number(input.createdAt) || now,
    updatedAt: now,
  }
}

export function listAnnotations(vault, relative) {
  const store = readStore(vault)
  if (relative) {
    const rel = assertPdfRel(vault, relative)
    return Array.isArray(store.pdf[rel]) ? store.pdf[rel] : []
  }
  const all = []
  for (const [rel, annotations] of Object.entries(store.pdf)) {
    if (!Array.isArray(annotations)) continue
    for (const annotation of annotations) all.push({ ...annotation, path: rel })
  }
  all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  return all
}

export function addAnnotation(vault, relative, input) {
  const rel = assertPdfRel(vault, relative)
  const store = readStore(vault)
  const annotation = cleanAnnotation(input)
  const list = Array.isArray(store.pdf[rel]) ? store.pdf[rel] : []
  if (list.some(item => item.id === annotation.id)) annotation.id = `${annotation.id}_${Date.now().toString(36)}`
  store.pdf[rel] = [...list, annotation]
  writeStore(vault, store)
  return annotation
}

export function updateAnnotation(vault, relative, id, patch) {
  const rel = assertPdfRel(vault, relative)
  const store = readStore(vault)
  const list = Array.isArray(store.pdf[rel]) ? store.pdf[rel] : []
  const index = list.findIndex(item => item.id === id)
  if (index < 0) throw new LearningError('找不到这条批注', 'NOT_FOUND', 404)
  const current = list[index]
  const next = {
    ...current,
    note: typeof patch?.note === 'string' ? patch.note.slice(0, 8000) : current.note,
    color: COLORS.has(patch?.color) ? patch.color : current.color,
    updatedAt: Date.now(),
  }
  list[index] = next
  store.pdf[rel] = list
  writeStore(vault, store)
  return next
}

export function deleteAnnotation(vault, relative, id) {
  const rel = assertPdfRel(vault, relative)
  const store = readStore(vault)
  const list = Array.isArray(store.pdf[rel]) ? store.pdf[rel] : []
  const next = list.filter(item => item.id !== id)
  if (next.length === list.length) throw new LearningError('找不到这条批注', 'NOT_FOUND', 404)
  if (next.length === 0) delete store.pdf[rel]
  else store.pdf[rel] = next
  writeStore(vault, store)
  return { id, path: rel }
}

/* ------------------------------------------------------------------------- */
/* Reading helpers                                                           */
/* ------------------------------------------------------------------------- */

export function appendExcerpt(vault, target, text, source, note = '') {
  const root = assertVault(vault)
  let rel = normalizeRelative(target)
  if (!/\.[^/]+$/.test(path.basename(rel))) rel += '.md'
  if (!NOTE_EXTS.has(path.extname(rel).toLowerCase())) {
    throw new LearningError('摘录只能写入 Markdown 笔记', 'BAD_TYPE')
  }
  if (typeof text !== 'string' || text.trim() === '') throw new LearningError('摘录文字为空', 'BAD_VALUE')
  const { abs } = resolveInVault(root, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const quote = text.trim().split(/\r?\n/).map(line => `> ${line}`).join('\n')
  const now = new Date()
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  let label = '未知来源'
  if (source?.kind === 'pdf') {
    label = `《${source.path || rel}》第 ${source.page || '?'} 页`
  } else if (source?.kind === 'web') {
    label = `${source.title || '网页'} <${source.url || ''}>`
  } else if (source?.kind === 'note') {
    label = `《${source.path || rel}》`
  } else if (source?.label) {
    label = String(source.label)
  }
  const pieces = [`\n\n---\n\n${quote}`]
  if (typeof note === 'string' && note.trim()) pieces.push(`>\n> **我的笔记**：${note.trim().split(/\r?\n/).join('\n> ')}`)
  pieces.push(`>\n> —— 来源：${label} · ${stamp}\n`)
  const current = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : `# ${path.basename(rel, path.extname(rel))}\n`
  fs.writeFileSync(abs, current.replace(/\s*$/, '') + pieces.join(''), 'utf8')
  return readNote(root, rel)
}

/**
 * Extract text from a PDF using pdf.js in the Host process.
 */
export async function readPdfText(vault, relative, startPage = 1, endPage) {
  const { abs, rel } = resolveInVault(vault, relative)
  if (!PDF_EXTS.has(path.extname(rel).toLowerCase())) throw new LearningError('这不是 PDF 文件', 'BAD_TYPE')
  if (!fs.existsSync(abs)) throw new LearningError('PDF 文件不存在', 'NOT_FOUND', 404)
  const stat = fs.statSync(abs)
  if (stat.size > 120 * 1024 * 1024) throw new LearningError('PDF 文件超过 120 MB，无法解析文本', 'TOO_LARGE')
  const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js')
  let pdf
  try {
    const task = pdfjsLib.getDocument({
      data: new Uint8Array(fs.readFileSync(abs)),
      disableFontFace: true,
      useSystemFonts: true,
      verbosity: 0,
    })
    pdf = await task.promise
    const total = pdf.numPages
    const first = Math.max(1, Math.min(total, Math.floor(Number(startPage) || 1)))
    const requestedEnd = endPage === undefined || endPage === null ? first + 3 : Math.floor(Number(endPage) || first)
    const last = Math.max(first, Math.min(total, requestedEnd, first + MAX_PDF_PAGES_PER_READ - 1))
    const pages = []
    let chars = 0
    let truncated = false
    for (let number = first; number <= last; number++) {
      const page = await pdf.getPage(number)
      const content = await page.getTextContent()
      let line = ''
      const lines = []
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue
        line += item.str
        if (item.hasEOL) {
          if (line.trim()) lines.push(line.trim())
          line = ''
        } else if (item.str && !/\s$/.test(item.str) && item.str.length) {
          line += ' '
        }
      }
      if (line.trim()) lines.push(line.trim())
      let text = lines.join('\n').replace(/[ \t]+\n/g, '\n').trim()
      if (chars + text.length > MAX_PDF_CHARS_PER_READ) {
        text = text.slice(0, Math.max(0, MAX_PDF_CHARS_PER_READ - chars))
        truncated = true
      }
      chars += text.length
      pages.push({ page: number, text })
      page.cleanup()
      if (truncated) break
    }
    return {
      path: rel,
      numPages: total,
      startPage: first,
      endPage: pages.length ? pages[pages.length - 1].page : first,
      pages,
      truncated,
    }
  } finally {
    try { await pdf?.destroy() } catch {}
  }
}

/* ------------------------------------------------------------------------- */
/* Search and overview                                                       */
/* ------------------------------------------------------------------------- */

function snippetAround(text, index, length) {
  const start = Math.max(0, index - 50)
  const end = Math.min(text.length, index + length + 80)
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`
}

export function searchVault(vault, query, limit = 20) {
  const root = assertVault(vault)
  const q = String(query || '').trim()
  if (!q) return { vault: root, query: q, hits: [], truncated: false }
  const cap = Math.max(1, Math.min(50, Math.floor(Number(limit) || 20)))
  const needle = q.toLowerCase()
  const hits = []
  const { files } = walkVault(root)
  for (const file of files) {
    if (hits.length >= cap) break
    if (file.path.toLowerCase().includes(needle) || file.title.toLowerCase().includes(needle)) {
      hits.push({ kind: file.kind, path: file.path, title: file.title, match: 'title' })
    }
  }
  for (const file of files) {
    if (hits.length >= cap) break
    if (file.kind !== 'note') continue
    let content
    try { content = fs.readFileSync(path.join(root, ...file.path.split('/')), 'utf8') } catch { continue }
    const index = content.toLowerCase().indexOf(needle)
    if (index >= 0) {
      hits.push({ kind: 'note', path: file.path, title: file.title, match: 'content', snippet: snippetAround(content, index, needle.length) })
    }
  }
  const annotations = listAnnotations(root)
  for (const annotation of annotations) {
    if (hits.length >= cap) break
    const haystack = `${annotation.text || ''}\n${annotation.note || ''}`
    const index = haystack.toLowerCase().indexOf(needle)
    if (index >= 0) {
      hits.push({
        kind: 'annotation',
        path: annotation.path,
        title: path.basename(annotation.path, path.extname(annotation.path)),
        match: 'annotation',
        page: annotation.page,
        annotationId: annotation.id,
        snippet: snippetAround(haystack, index, needle.length),
      })
    }
  }
  return { vault: root, query: q, hits, truncated: hits.length >= cap }
}

export function overview(vault) {
  const scanned = scanVault(vault)
  const annotations = listAnnotations(scanned.vault)
  const notes = scanned.files.filter(file => file.kind === 'note').map(file => ({ path: file.path, title: file.title }))
  const pdfs = scanned.files.filter(file => file.kind === 'pdf').map(file => ({ path: file.path, title: file.title }))
  const annotationCounts = {}
  for (const annotation of annotations) {
    annotationCounts[annotation.path] = (annotationCounts[annotation.path] || 0) + 1
  }
  return {
    vault: scanned.vault,
    counts: { ...scanned.counts, annotations: annotations.length },
    notes,
    pdfs,
    annotationCounts,
    recentAnnotations: annotations.slice(0, 8).map(annotation => ({
      path: annotation.path,
      page: annotation.page,
      text: annotation.text,
      note: annotation.note,
      color: annotation.color,
      updatedAt: annotation.updatedAt,
    })),
  }
}

/* ------------------------------------------------------------------------- */
/* Web article reader (no in-page highlighting in v1)                        */
/* ------------------------------------------------------------------------- */

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®',
  trade: '™', middot: '·', bull: '•', laquo: '«', raquo: '»',
}

function decodeEntities(input) {
  return String(input)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&([a-z]+);/gi, (match, name) => NAMED_ENTITIES[name.toLowerCase()] ?? match)
}

export function htmlToArticle(html, fallbackTitle = '') {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)
  const title = decodeEntities((titleMatch?.[1] || h1Match?.[1] || fallbackTitle || '未命名网页').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim().slice(0, 300)
  let body = html
  const article = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)
  const bodyTag = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)
  if (article) body = article[1]
  else if (main) body = main[1]
  else if (bodyTag) body = bodyTag[1]
  body = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|canvas|iframe|nav|header|footer|aside|form|button|select|textarea)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
  const block = body
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(h[1-6]|p|div|section|article|li|ul|ol|blockquote|pre|tr|table|figure|figcaption)\b[^>]*>/gi, '\n')
    .replace(/<\/(td|th)>/gi, '\t')
  const stripped = block
    .replace(/<[^>]+>/g, ' ')
  const decoded = decodeEntities(stripped)
    .replace(/\r/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return {
    title,
    text: decoded.slice(0, 180000),
    excerpt: decoded.replace(/\s+/g, ' ').slice(0, 240),
  }
}

export async function fetchWebArticle(inputUrl, signal) {
  let url
  try { url = new URL(String(inputUrl).trim()) } catch { throw new LearningError('请输入有效的网址', 'BAD_URL') }
  if (!['http:', 'https:'].includes(url.protocol)) throw new LearningError('只支持 http / https 网址', 'BAD_URL')
  const timeout = AbortSignal.timeout(18000)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response
  try {
    response = await fetch(url.href, {
      signal: combined,
      redirect: 'follow',
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 AiNotesLearning/0.1',
        accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    })
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new LearningError('读取网页超时', 'TIMEOUT', 504)
    throw new LearningError(`读取网页失败：${error?.message || error}`, 'FETCH_FAILED', 502)
  }
  if (!response.ok) throw new LearningError(`网页返回 HTTP ${response.status}`, 'FETCH_FAILED', 502)
  const contentType = response.headers.get('content-type') || ''
  if (!/text\/html|application\/xhtml|text\/plain/i.test(contentType)) {
    throw new LearningError('该网址不是可直接阅读的 HTML / 文本页面', 'BAD_CONTENT', 415)
  }
  const length = Number(response.headers.get('content-length') || 0)
  if (length > MAX_WEB_BYTES) throw new LearningError('网页超过 3 MB，无法作为文章读取', 'TOO_LARGE', 413)
  const html = await response.text()
  if (html.length > MAX_WEB_BYTES) throw new LearningError('网页超过 3 MB，无法作为文章读取', 'TOO_LARGE', 413)
  const isPlainText = /^text\/plain/i.test(contentType)
  const article = isPlainText
    ? { title: url.hostname, text: html.trim().slice(0, 180000), excerpt: html.replace(/\s+/g, ' ').trim().slice(0, 240) }
    : htmlToArticle(html, url.hostname)
  if (!article.text.trim()) throw new LearningError('没有从网页中提取到正文；这类页面需要登录或由 JavaScript 动态渲染', 'EMPTY_ARTICLE', 422)
  return {
    url: response.url || url.href,
    requestedUrl: url.href,
    title: article.title || url.hostname,
    text: article.text,
    excerpt: article.excerpt,
  }
}
