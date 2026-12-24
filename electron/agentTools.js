/**
 * AI 文件助手的工具集（主进程使用，不依赖 electron，方便单测）
 *
 * 参考 Codex / Cursor 一类编码 Agent 的工具设计：
 *   - 所有工具都有清晰的 JSON Schema，模型通过 function calling 调用；
 *   - 路径一律解析到「笔记库根目录」内，超出范围（../、绝对路径、.ainotes）直接拒绝；
 *   - 读类工具（list_files/read_file/search_text/open_file）只读自动执行；
 *   - 写类工具（write_file/edit_file/create_folder/rename_path/delete_path）标记 mutates: true，
 *     由上层（agent.js）在执行前向用户申请确认；
 *   - 工具失败不抛异常，而是把错误文本作为工具结果交回模型，让它自己调整参数重试。
 */

const fs = require('fs/promises')
const path = require('path')

const MAX_READ_BYTES = 2 * 1024 * 1024
const MAX_WRITE_BYTES = 5 * 1024 * 1024
const MAX_READ_CHARS = 24000
const MAX_SEARCH_FILE_BYTES = 1024 * 1024

const SKIP_NAMES = new Set(['node_modules', '.git', '.obsidian', '.trash', '$RECYCLE.BIN', '.ainotes'])
const BINARY_EXT = new Set([
  '.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.avif', '.svg',
  '.zip', '.rar', '.7z', '.gz', '.tar', '.bz2', '.xz',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.class', '.jar', '.wasm', '.node',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods',
  '.mp3', '.mp4', '.mov', '.avi', '.mkv', '.wav', '.flac', '.ogg', '.webm',
  '.woff', '.woff2', '.ttf', '.otf', '.eot', '.db', '.sqlite', '.psd', '.ai',
])

function toPosix(p) {
  return String(p).replace(/\\/g, '/')
}

function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '?'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}

/**
 * 把模型给的路径解析成库内绝对路径。
 * 允许相对路径（相对库根，推荐）和库内绝对路径；拒绝越界、空字节、.ainotes。
 */
function resolveInRoot(root, input, { allowRoot = false } = {}) {
  if (!root) throw new Error('还没有打开笔记库')
  if (typeof input !== 'string') throw new Error('路径必须是字符串')
  let raw = input.trim()
  if (!raw) {
    if (allowRoot) return { abs: path.resolve(root), rel: '.' }
    throw new Error('路径不能为空')
  }
  if (raw.includes('\0')) throw new Error('路径不合法')
  raw = raw.replace(/\\/g, '/')
  const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw)
  const rel = path.relative(root, abs)
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('路径超出笔记库范围')
  const relPosix = toPosix(rel)
  const segments = relPosix ? relPosix.split('/') : []
  if (segments.some((seg) => seg === '.ainotes')) throw new Error('不能访问 .ainotes 内部目录')
  return { abs, rel: relPosix || '.' }
}

function isHiddenOrSkipped(name) {
  return name.startsWith('.') || SKIP_NAMES.has(name)
}

function looksBinary(buf, ext) {
  if (BINARY_EXT.has(ext)) return true
  const len = Math.min(buf.length, 8192)
  for (let i = 0; i < len; i++) if (buf[i] === 0) return true
  return false
}

function clampInt(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

/* ------------------------------------------------------------------ */
/* 工具实现                                                            */
/* ------------------------------------------------------------------ */
async function listFiles(root, args) {
  const target = resolveInRoot(root, args.dir || '.', { allowRoot: true })
  let stat
  try {
    stat = await fs.stat(target.abs)
  } catch {
    throw new Error(`目录不存在：${target.rel}`)
  }
  if (!stat.isDirectory()) throw new Error(`不是文件夹：${target.rel}`)
  const recursive = args.recursive === true
  const maxEntries = clampInt(args.max_entries, 1, 400, 200)
  const lines = []
  let truncated = false

  async function walk(dirAbs, dirRel, depth) {
    if (lines.length >= maxEntries) {
      truncated = true
      return
    }
    let entries = []
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true })
    } catch {
      return
    }
    entries = entries.filter((e) => !isHiddenOrSkipped(e.name))
    entries.sort((a, b) => {
      const ad = a.isDirectory()
      const bd = b.isDirectory()
      if (ad !== bd) return ad ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true })
    })
    for (const entry of entries) {
      if (lines.length >= maxEntries) {
        truncated = true
        return
      }
      const rel = dirRel && dirRel !== '.' ? `${dirRel}/${entry.name}` : entry.name
      const abs = path.join(dirAbs, entry.name)
      if (entry.isDirectory()) {
        lines.push(`${rel}/`)
        if (recursive && depth < 6) await walk(abs, rel, depth + 1)
      } else {
        let size = 0
        try {
          size = (await fs.stat(abs)).size
        } catch {}
        lines.push(`${rel} (${formatBytes(size)})`)
      }
    }
  }

  await walk(target.abs, target.rel, 0)
  const head = `目录：${target.rel}`
  const body = lines.length ? lines.join('\n') : '（空）'
  const tail = truncated ? `\n…（结果超过 ${maxEntries} 项，已截断）` : ''
  return { content: `${head}\n${body}${tail}`, meta: { count: lines.length, paths: [] } }
}

async function readFile(root, args) {
  const target = resolveInRoot(root, args.path)
  let stat
  try {
    stat = await fs.stat(target.abs)
  } catch {
    throw new Error(`文件不存在：${target.rel}`)
  }
  if (!stat.isFile()) throw new Error(`不是文件：${target.rel}`)
  if (stat.size > MAX_READ_BYTES) {
    throw new Error(`文件太大（${formatBytes(stat.size)}），read_file 最多读取 2MB，可改用 search_text 定位内容`)
  }
  const buf = await fs.readFile(target.abs)
  if (looksBinary(buf, path.extname(target.abs).toLowerCase())) {
    throw new Error(`不是文本文件，无法按文本读取：${target.rel}`)
  }
  const text = buf.toString('utf8').replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  const total = lines.length
  let start = Number.isInteger(args.start_line) && args.start_line > 0 ? args.start_line : 1
  let end = Number.isInteger(args.end_line) && args.end_line > 0 ? args.end_line : total
  start = Math.min(start, total)
  end = Math.min(Math.max(end, start), total)
  let slice = lines.slice(start - 1, end).join('\n')
  let truncated = false
  if (slice.length > MAX_READ_CHARS) {
    slice = slice.slice(0, MAX_READ_CHARS)
    truncated = true
  }
  const range = start > 1 || end < total ? `，显示第 ${start}–${end} 行` : ''
  const header = `文件：${target.rel}（共 ${total} 行${range}）${truncated ? '（内容过长已截断）' : ''}\n---\n`
  return { content: header + slice, meta: { path: target.abs, lines: total, paths: [] } }
}

async function searchText(root, args) {
  const query = typeof args.query === 'string' ? args.query.trim() : ''
  if (!query) throw new Error('query 不能为空')
  if (query.length > 200) throw new Error('query 太长（最多 200 字符）')
  const target = resolveInRoot(root, args.dir || '.', { allowRoot: true })
  const caseSensitive = args.case_sensitive === true
  const maxResults = clampInt(args.max_results, 1, 60, 20)
  const needle = caseSensitive ? query : query.toLowerCase()
  const hits = []
  let scanned = 0
  let truncated = false

  async function walk(dirAbs, dirRel, depth) {
    if (hits.length >= maxResults || scanned > 5000) {
      truncated = hits.length >= maxResults
      return
    }
    let entries = []
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true })
    } catch {
      return
    }
    entries = entries.filter((e) => !isHiddenOrSkipped(e.name))
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }))
    for (const entry of entries) {
      if (hits.length >= maxResults || scanned > 5000) {
        truncated = hits.length >= maxResults
        return
      }
      const abs = path.join(dirAbs, entry.name)
      const rel = dirRel && dirRel !== '.' ? `${dirRel}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (depth < 6) await walk(abs, rel, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      const ext = path.extname(entry.name).toLowerCase()
      if (BINARY_EXT.has(ext)) continue
      let stat
      try {
        stat = await fs.stat(abs)
      } catch {
        continue
      }
      if (stat.size > MAX_SEARCH_FILE_BYTES) continue
      scanned++
      let text = ''
      try {
        const buf = await fs.readFile(abs)
        if (looksBinary(buf, ext)) continue
        text = buf.toString('utf8')
      } catch {
        continue
      }
      const lines = text.split(/\r?\n/)
      for (let i = 0; i < lines.length; i++) {
        const hay = caseSensitive ? lines[i] : lines[i].toLowerCase()
        if (hay.indexOf(needle) === -1) continue
        hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 240)}`)
        if (hits.length >= maxResults) break
      }
    }
  }

  await walk(target.abs, target.rel, 0)
  if (!hits.length) {
    return { content: `在 ${target.rel} 下没有找到匹配「${query}」的内容`, meta: { count: 0, paths: [] } }
  }
  const tail = truncated ? '\n…（匹配较多，已截断）' : ''
  return {
    content: `在 ${target.rel} 下找到 ${hits.length} 处匹配「${query}」：\n${hits.join('\n')}${tail}`,
    meta: { count: hits.length, paths: [] },
  }
}

async function writeFile(root, args) {
  const target = resolveInRoot(root, args.path)
  if (target.rel === '.') throw new Error('不能覆盖笔记库根目录')
  if (typeof args.content !== 'string') throw new Error('content 必须是字符串')
  const mode = args.mode === 'append' ? 'append' : 'overwrite'
  const buf = Buffer.from(args.content, 'utf8')
  if (buf.length > MAX_WRITE_BYTES) throw new Error('写入内容过大（超过 5MB）')
  let existed = false
  try {
    const stat = await fs.stat(target.abs)
    if (stat.isDirectory()) throw new Error(`目标是文件夹，不能写入：${target.rel}`)
    existed = true
  } catch (err) {
    if (err && /文件夹/.test(err.message)) throw err
  }
  await fs.mkdir(path.dirname(target.abs), { recursive: true })
  if (mode === 'append') await fs.appendFile(target.abs, args.content, 'utf8')
  else await fs.writeFile(target.abs, args.content, 'utf8')
  const lines = args.content.split('\n').length
  const verb = !existed ? '已创建' : mode === 'append' ? '已追加到' : '已覆盖'
  return {
    content: `${verb} ${target.rel}（${lines} 行，${formatBytes(buf.length)}）`,
    meta: { mutated: true, created: !existed, paths: [target.abs] },
  }
}

async function editFile(root, args) {
  const target = resolveInRoot(root, args.path)
  if (typeof args.old_string !== 'string' || !args.old_string.length) {
    throw new Error('old_string 不能为空，且必须与文件中的原文完全一致')
  }
  if (typeof args.new_string !== 'string') throw new Error('new_string 必须是字符串')
  let stat
  try {
    stat = await fs.stat(target.abs)
  } catch {
    throw new Error(`文件不存在：${target.rel}`)
  }
  if (!stat.isFile()) throw new Error(`不是文件：${target.rel}`)
  if (stat.size > MAX_WRITE_BYTES) throw new Error('文件太大，edit_file 无法处理（超过 5MB）')
  const buf = await fs.readFile(target.abs)
  if (looksBinary(buf, path.extname(target.abs).toLowerCase())) {
    throw new Error(`不是文本文件，无法编辑：${target.rel}`)
  }
  const text = buf.toString('utf8')
  const occurrences = text.split(args.old_string).length - 1
  if (occurrences === 0) {
    throw new Error('未找到要替换的文本（old_string 必须和文件内容完全一致，包括空白与缩进）；可先用 read_file 确认原文')
  }
  if (occurrences > 1 && args.replace_all !== true) {
    throw new Error(`old_string 匹配到 ${occurrences} 处，请补充更多上下文使其唯一，或设置 replace_all 为 true`)
  }
  const replaced = args.replace_all === true ? occurrences : 1
  const next =
    args.replace_all === true
      ? text.split(args.old_string).join(args.new_string)
      : text.replace(args.old_string, () => args.new_string)
  await fs.writeFile(target.abs, next, 'utf8')
  return {
    content: `已修改 ${target.rel}：替换 ${replaced} 处`,
    meta: { mutated: true, paths: [target.abs], replaced },
  }
}

async function createFolder(root, args) {
  const target = resolveInRoot(root, args.path)
  if (target.rel === '.') throw new Error('路径不能是笔记库根目录')
  try {
    const stat = await fs.stat(target.abs)
    if (stat.isDirectory()) {
      return { content: `文件夹已存在：${target.rel}`, meta: { mutated: false, paths: [] } }
    }
    throw new Error(`已存在同名文件：${target.rel}`)
  } catch (err) {
    if (err && /已存在同名文件/.test(err.message)) throw err
  }
  await fs.mkdir(target.abs, { recursive: true })
  return {
    content: `已创建文件夹 ${target.rel}`,
    meta: { mutated: true, created: true, paths: [target.abs] },
  }
}

async function renamePath(root, args) {
  const from = resolveInRoot(root, args.from)
  const to = resolveInRoot(root, args.to)
  if (from.rel === '.') throw new Error('不能重命名笔记库根目录')
  if (to.rel === '.') throw new Error('目标路径不能是笔记库根目录')
  if (from.abs === to.abs) return { content: '源路径与目标路径相同，无需重命名', meta: { mutated: false, paths: [] } }
  try {
    await fs.stat(from.abs)
  } catch {
    throw new Error(`源路径不存在：${from.rel}`)
  }
  try {
    await fs.stat(to.abs)
    throw new Error(`目标已存在：${to.rel}`)
  } catch (err) {
    if (err && /目标已存在/.test(err.message)) throw err
  }
  await fs.mkdir(path.dirname(to.abs), { recursive: true })
  await fs.rename(from.abs, to.abs)
  return {
    content: `已重命名：${from.rel} → ${to.rel}`,
    meta: { mutated: true, paths: [from.abs, to.abs], from: from.abs, to: to.abs },
  }
}

async function deletePath(root, args, ctx) {
  const target = resolveInRoot(root, args.path)
  if (target.rel === '.') throw new Error('不能删除笔记库根目录')
  try {
    await fs.stat(target.abs)
  } catch {
    throw new Error(`路径不存在：${target.rel}`)
  }
  if (typeof ctx.trash !== 'function') throw new Error('当前环境不支持移到回收站')
  await ctx.trash(target.abs)
  return {
    content: `已移到回收站：${target.rel}`,
    meta: { mutated: true, deleted: true, paths: [target.abs] },
  }
}

async function openFile(root, args) {
  const target = resolveInRoot(root, args.path)
  let stat
  try {
    stat = await fs.stat(target.abs)
  } catch {
    throw new Error(`文件不存在：${target.rel}`)
  }
  if (!stat.isFile()) throw new Error(`不是文件：${target.rel}`)
  return {
    content: `已在编辑器中打开 ${target.rel}`,
    meta: { openPath: target.abs, paths: [] },
  }
}

/* ------------------------------------------------------------------ */
/* 工具声明                                                            */
/* ------------------------------------------------------------------ */
function shortText(value, max = 40) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

const TOOL_SPECS = [
  {
    name: 'list_files',
    mutates: false,
    label: '查看目录',
    description:
      '列出笔记库内某个目录下的文件与子目录（默认笔记库根目录）。需要了解库里有哪些文件时使用；recursive=true 可递归展开。',
    parameters: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: '相对笔记库根目录的目录路径，省略或 "." 表示根目录' },
        recursive: { type: 'boolean', description: '是否递归列出子目录，默认 false' },
        max_entries: { type: 'integer', description: '最多返回多少项，默认 200，最大 400' },
      },
    },
    summarize: (args) => `查看目录 ${args?.dir || '.'}${args?.recursive ? '（递归）' : ''}`,
  },
  {
    name: 'read_file',
    mutates: false,
    label: '读取文件',
    description:
      '按文本读取笔记库内的文件内容，可选起止行号（从 1 开始，含首尾）。修改文件前应先用它确认原文。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对笔记库根目录的文件路径' },
        start_line: { type: 'integer', description: '起始行号（从 1 开始，可选）' },
        end_line: { type: 'integer', description: '结束行号（含，可选）' },
      },
      required: ['path'],
    },
    summarize: (args) => `读取 ${args?.path || ''}${args?.start_line || args?.end_line ? `（第 ${args.start_line || 1}–${args.end_line || '末'} 行）` : ''}`,
  },
  {
    name: 'search_text',
    mutates: false,
    label: '搜索内容',
    description: '在笔记库的文本文件中按子串搜索（不区分大小写），返回 相对路径:行号: 该行内容。适合找函数定义、关键词出现在哪些文件。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要搜索的文本（子串，不是正则）' },
        dir: { type: 'string', description: '限定搜索的目录（相对笔记库根目录，可选）' },
        case_sensitive: { type: 'boolean', description: '是否区分大小写，默认 false' },
        max_results: { type: 'integer', description: '最多返回多少条匹配，默认 20，最大 60' },
      },
      required: ['query'],
    },
    summarize: (args) => `搜索「${shortText(args?.query, 20)}」${args?.dir ? ` 于 ${args.dir}` : ''}`,
  },
  {
    name: 'write_file',
    mutates: true,
    label: '写入文件',
    description:
      '创建新文件或整篇重写/追加已有文本文件。路径相对笔记库根目录；父目录不存在会自动创建。只想改文件里的一小段时优先用 edit_file。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对笔记库根目录的文件路径（含文件名与扩展名）' },
        content: { type: 'string', description: '要写入的完整文本内容' },
        mode: { type: 'string', enum: ['overwrite', 'append'], description: 'overwrite（默认，整篇覆盖）或 append（追加到末尾）' },
      },
      required: ['path', 'content'],
    },
    summarize: (args) => {
      const lines = typeof args?.content === 'string' ? args.content.split('\n').length : 0
      const mode = args?.mode === 'append' ? '追加到' : '写入'
      return `${mode} ${args?.path || ''}（${lines} 行）`
    },
  },
  {
    name: 'edit_file',
    mutates: true,
    label: '修改文件',
    description:
      '在已有文本文件中做精确替换：把 old_string 换成 new_string。old_string 必须与文件中的原文逐字符一致（含空白与缩进）且唯一；若确实要替换多处，设置 replace_all=true。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对笔记库根目录的文件路径' },
        old_string: { type: 'string', description: '要被替换的原文（必须唯一匹配）' },
        new_string: { type: 'string', description: '替换后的新文本' },
        replace_all: { type: 'boolean', description: '是否替换全部匹配（默认 false，仅允许唯一匹配）' },
      },
      required: ['path', 'old_string', 'new_string'],
    },
    summarize: (args) =>
      `修改 ${args?.path || ''}：「${shortText(args?.old_string, 20)}」→「${shortText(args?.new_string, 20)}」`,
  },
  {
    name: 'create_folder',
    mutates: true,
    label: '新建文件夹',
    description: '在笔记库内创建文件夹（含多级路径）。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对笔记库根目录的文件夹路径' },
      },
      required: ['path'],
    },
    summarize: (args) => `新建文件夹 ${args?.path || ''}`,
  },
  {
    name: 'rename_path',
    mutates: true,
    label: '重命名/移动',
    description: '重命名文件或文件夹，也可以借它移动到另一个目录（to 给完整新路径）。目标已存在时会失败。',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'string', description: '原路径（相对笔记库根目录）' },
        to: { type: 'string', description: '新路径（相对笔记库根目录，可包含新目录）' },
      },
      required: ['from', 'to'],
    },
    summarize: (args) => `重命名 ${args?.from || ''} → ${args?.to || ''}`,
  },
  {
    name: 'delete_path',
    mutates: true,
    label: '移到回收站',
    description: '把文件或文件夹移到系统回收站（可恢复）。删除前建议先向用户确认。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '要删除的路径（相对笔记库根目录）' },
      },
      required: ['path'],
    },
    summarize: (args) => `移到回收站 ${args?.path || ''}`,
  },
  {
    name: 'open_file',
    mutates: false,
    label: '打开文件',
    description: '在 AiNotes 编辑器中打开笔记库内的某个文件，方便用户直接查看或继续编辑。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对笔记库根目录的文件路径' },
      },
      required: ['path'],
    },
    summarize: (args) => `打开 ${args?.path || ''}`,
  },
]

const TOOL_BY_NAME = new Map(TOOL_SPECS.map((spec) => [spec.name, spec]))
const IMPL = {
  list_files: listFiles,
  read_file: readFile,
  search_text: searchText,
  write_file: writeFile,
  edit_file: editFile,
  create_folder: createFolder,
  rename_path: renamePath,
  delete_path: deletePath,
  open_file: openFile,
}

/** 转成 OpenAI / DeepSeek function calling 的 tools 数组 */
function toOpenAITools() {
  return TOOL_SPECS.map((spec) => ({
    type: 'function',
    function: {
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
    },
  }))
}

function specOf(name) {
  return TOOL_BY_NAME.get(name) || null
}

function summarizeTool(name, args) {
  const spec = specOf(name)
  if (!spec) return name
  try {
    return spec.summarize(args || {})
  } catch {
    return spec.label || name
  }
}

/** 解析模型给的 arguments（可能已经是对象，也可能是 JSON 字符串） */
function parseArgs(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return { ok: true, args: raw }
  if (typeof raw !== 'string' || !raw.trim()) return { ok: true, args: {} }
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { ok: true, args: parsed }
    return { ok: false, error: '工具参数必须是 JSON 对象' }
  } catch (err) {
    return { ok: false, error: `工具参数不是合法的 JSON：${err.message}` }
  }
}

/**
 * 执行一个工具。
 * ctx: { root, trash? }；trash 用于 delete_path（主进程传入 shell.trashItem）。
 * 返回 { ok, content, meta }，不抛异常。
 */
async function runTool(name, rawArgs, ctx = {}) {
  const spec = specOf(name)
  if (!spec) return { ok: false, content: `未知工具：${name}`, meta: {} }
  const parsed = parseArgs(rawArgs)
  if (!parsed.ok) return { ok: false, content: parsed.error, meta: {} }
  const impl = IMPL[name]
  try {
    const res = await impl(ctx.root, parsed.args, ctx)
    return { ok: true, content: res.content, meta: res.meta || {} }
  } catch (err) {
    return { ok: false, content: `错误：${err?.message || String(err)}`, meta: {} }
  }
}

module.exports = {
  TOOL_SPECS,
  toOpenAITools,
  specOf,
  summarizeTool,
  parseArgs,
  runTool,
  resolveInRoot,
  MAX_READ_BYTES,
  MAX_WRITE_BYTES,
}
