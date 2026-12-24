import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  LearningError,
  addAnnotation,
  appendExcerpt,
  assertVault,
  createFolder,
  createNote,
  deletePath,
  deleteAnnotation,
  fetchWebArticle,
  listAnnotations,
  overview,
  readNote,
  readPdfText,
  renamePath,
  resolveInVault,
  saveNote,
  scanVault,
  searchVault,
  updateAnnotation,
} from './lib/core.js'
import { createAssistantService } from './lib/assistant.js'

export const name = 'ainotes-learning'
export const inject = ['webServer', 'tools', 'systemPrompt', 'agents', 'agentDefaultModel', 'approval']

const ROUTE_PREFIX = '/ainotes-api'
const MAX_RPC_BYTES = 12 * 1024 * 1024
const IMAGE_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.svg', 'image/svg+xml'],
  ['.bmp', 'image/bmp'],
  ['.ico', 'image/x-icon'],
  ['.avif', 'image/avif'],
])

function defaultVault(ctx, config) {
  const configured = typeof config?.vaultRoot === 'string' ? config.vaultRoot.trim() : ''
  if (configured) {
    try { return assertVault(configured) } catch { /* fall through to a discoverable root */ }
  }
  const working = ctx.get('workingDirectory')
  const candidate = working?.defaultDirectory
  if (typeof candidate === 'string' && candidate.trim()) {
    try { return assertVault(candidate) } catch { /* ignore */ }
  }
  try { return assertVault(process.cwd()) } catch { return process.cwd() }
}

function setCommonHeaders(res) {
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('referrer-policy', 'no-referrer')
}

function sendJson(res, status, payload) {
  if (res.writableEnded) return
  setCommonHeaders(res)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(payload))
}

async function readJsonBody(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_RPC_BYTES) throw new LearningError('请求内容过大', 'TOO_LARGE', 413)
    chunks.push(chunk)
  }
  if (total === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new LearningError('请求不是有效的 JSON', 'BAD_JSON')
  }
}

function schemaObject(properties = {}, required = []) {
  return {
    type: 'object',
    properties,
    ...(required.length ? { required } : {}),
    additionalProperties: false,
  }
}

function defineReadTool(ctx, definition) {
  ctx.tools.register({
    ...definition,
    host: 'independent',
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: definition.renderText(value) }],
    },
  })
}

export function apply(ctx, config = {}) {
  let activeVault = defaultVault(ctx, config)
  const assistant = createAssistantService(ctx)

  const useVault = (candidate) => {
    if (candidate !== undefined && candidate !== null && candidate !== '') {
      const checked = assertVault(candidate)
      if (checked !== activeVault) activeVault = checked
    }
    return assertVault(activeVault)
  }

  const rpc = {
    state(args = {}) {
      const vault = useVault(args.vault)
      const scanned = scanVault(vault)
      return {
        ...scanned,
        annotations: listAnnotations(vault),
      }
    },
    readNote(args = {}) {
      return readNote(useVault(args.vault), args.path)
    },
    createNote(args = {}) {
      return createNote(useVault(args.vault), args.path, args.content)
    },
    createFolder(args = {}) {
      return createFolder(useVault(args.vault), args.path)
    },
    renamePath(args = {}) {
      return renamePath(useVault(args.vault), args.from, args.to)
    },
    deletePath(args = {}) {
      return deletePath(useVault(args.vault), args.path)
    },
    saveNote(args = {}) {
      return saveNote(useVault(args.vault), args.path, args.content, args.expectedMtimeMs)
    },
    addPdfAnnotation(args = {}) {
      const vault = useVault(args.vault)
      return addAnnotation(vault, args.path, args.annotation)
    },
    updatePdfAnnotation(args = {}) {
      const vault = useVault(args.vault)
      return updateAnnotation(vault, args.path, args.id, args.patch)
    },
    deletePdfAnnotation(args = {}) {
      const vault = useVault(args.vault)
      return deleteAnnotation(vault, args.path, args.id)
    },
    appendExcerpt(args = {}) {
      return appendExcerpt(useVault(args.vault), args.target, args.text, args.source, args.note)
    },
    async fetchWeb(args = {}) {
      return fetchWebArticle(args.url)
    },
    async assistantAsk(args = {}) {
      return assistant.ask(useVault(args.vault), args.prompt)
    },
    assistantStatus(args = {}) {
      return assistant.status(useVault(args.vault))
    },
    assistantHistory(args = {}) {
      return assistant.history(useVault(args.vault))
    },
    assistantCancel(args = {}) {
      return assistant.cancel(useVault(args.vault))
    },
    async assistantReset(args = {}) {
      return assistant.reset(useVault(args.vault))
    },
  }

  const serveFile = (req, res, url) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error: { message: 'Method not allowed' } })
      return
    }
    const vault = useVault(url.searchParams.get('vault') || undefined)
    const { abs, rel } = resolveInVault(vault, url.searchParams.get('path') || '')
    const ext = path.extname(rel).toLowerCase()
    const contentType = ext === '.pdf' ? 'application/pdf' : IMAGE_TYPES.get(ext)
    if (!contentType) {
      sendJson(res, 415, { ok: false, error: { message: '文件类型不支持通过此接口读取' } })
      return
    }
    let stat
    try { stat = fs.statSync(abs) } catch {
      sendJson(res, 404, { ok: false, error: { message: '文件不存在' } })
      return
    }
    if (!stat.isFile()) {
      sendJson(res, 404, { ok: false, error: { message: '目标不是文件' } })
      return
    }
    setCommonHeaders(res)
    res.statusCode = 200
    res.setHeader('content-type', contentType)
    res.setHeader('content-length', String(stat.size))
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    const stream = fs.createReadStream(abs)
    stream.on('error', () => { if (!res.writableEnded) res.destroy() })
    stream.pipe(res)
  }

  const handle = async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (url.pathname === `${ROUTE_PREFIX}/file`) {
        serveFile(req, res, url)
        return
      }
      if (url.pathname !== `${ROUTE_PREFIX}/rpc`) {
        sendJson(res, 404, { ok: false, error: { message: 'Not found' } })
        return
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: { message: 'Method not allowed' } })
        return
      }
      const body = await readJsonBody(req)
      const method = typeof body?.method === 'string' ? body.method : ''
      if (!Object.prototype.hasOwnProperty.call(rpc, method)) {
        throw new LearningError(`未知方法：${method || '(empty)'}`, 'UNKNOWN_METHOD', 404)
      }
      const value = await rpc[method](body.args && typeof body.args === 'object' ? body.args : {})
      sendJson(res, 200, { ok: true, value })
    } catch (error) {
      const status = Number(error?.status) || 500
      sendJson(res, status, {
        ok: false,
        error: {
          message: error?.message || String(error),
          code: error?.code || 'INTERNAL_ERROR',
        },
      })
      if (status >= 500) {
        try { ctx.logger?.warn?.('ainotes-learning rpc failed', error) } catch {}
      }
    }
  }

  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler: handle }),
    'ainotes-learning: web routes',
  )

  ctx.effect(
    () => ctx.on('agent/assistant-stream', payload => assistant.onStream(payload)),
    'ainotes-learning: assistant stream',
  )
  ctx.effect(() => () => { void assistant.dispose() }, 'ainotes-learning: assistant agents')

  /* --------------------------------------------------------------------- */
  /* Model-facing read-only learning tools                                  */
  /* --------------------------------------------------------------------- */

  defineReadTool(ctx, {
    name: 'learning_overview',
    description: '查看 AiNotes 学习工作台当前笔记库的概览：笔记文件、PDF、批注数量、最近批注。回答“我的笔记库有什么/我的划线有哪些”或开始跨文档任务时先调用。',
    parameters: schemaObject(),
    async execute() {
      return overview(activeVault)
    },
    renderText(value) {
      const out = [
        `笔记库：${value.vault}`,
        `Markdown ${value.counts.notes} 篇，PDF ${value.counts.pdfs} 份，PDF 批注 ${value.counts.annotations} 条。`,
        'Markdown 文件：',
        ...value.notes.slice(0, 80).map(item => `- ${item.path}`),
        value.notes.length > 80 ? `… 其余 ${value.notes.length - 80} 篇未列出` : '',
        'PDF 文件：',
        ...value.pdfs.slice(0, 80).map(item => `- ${item.path}${value.annotationCounts[item.path] ? `（${value.annotationCounts[item.path]} 条批注）` : ''}`),
        value.pdfs.length > 80 ? `… 其余 ${value.pdfs.length - 80} 份未列出` : '',
        value.recentAnnotations.length ? '最近批注：' : '最近批注：暂无',
        ...value.recentAnnotations.map(item => `- ${item.path} 第 ${item.page} 页：${String(item.text).slice(0, 160)}${item.note ? `（笔记：${String(item.note).slice(0, 120)}）` : ''}`),
      ]
      return out.filter(Boolean).join('\n')
    },
  })

  defineReadTool(ctx, {
    name: 'learning_search',
    description: '在 AiNotes 学习笔记库里按关键字搜索 Markdown 文件名/正文和 PDF 批注。返回路径、命中类型、页码（批注）与摘要；不搜索 PDF 正文（PDF 正文请用 learning_read_pdf 读取）。',
    parameters: schemaObject({
      query: { type: 'string', description: '要查找的关键字或短语。' },
      limit: { type: 'integer', description: '最多返回多少条命中，1–50，默认 20。' },
    }, ['query']),
    async execute(args = {}) {
      return searchVault(activeVault, args.query, args.limit)
    },
    renderText(value) {
      if (!value.query) return '搜索关键字为空。'
      if (!value.hits.length) return `在 ${value.vault} 中没有找到“${value.query}”。`
      const lines = [`在 ${value.vault} 搜索“${value.query}”共 ${value.hits.length}${value.truncated ? '+' : ''} 条：`]
      for (const hit of value.hits) {
        if (hit.kind === 'annotation') lines.push(`- [批注] ${hit.path} 第 ${hit.page} 页：${hit.snippet || ''}`)
        else if (hit.match === 'title') lines.push(`- [${hit.kind === 'pdf' ? 'PDF' : '笔记'}标题] ${hit.path}`)
        else lines.push(`- [笔记正文] ${hit.path}：${hit.snippet || ''}`)
      }
      if (value.truncated) lines.push('（已达返回上限，可缩小关键字或继续询问）')
      return lines.join('\n')
    },
  })

  defineReadTool(ctx, {
    name: 'learning_annotations',
    description: '读取 AiNotes 学习工作台里的 PDF 划线批注，可选按某个 PDF 的相对路径过滤。每条返回页码、原文、用户备注、颜色和 id。',
    parameters: schemaObject({
      path: { type: 'string', description: '可选；笔记库内 PDF 的相对路径（正斜杠）。省略则返回全部 PDF 的批注。' },
    }),
    async execute(args = {}) {
      const annotations = listAnnotations(activeVault, args.path || undefined)
      return { vault: activeVault, count: annotations.length, annotations }
    },
    renderText(value) {
      if (!value.annotations.length) return value.count === 0 ? '当前没有 PDF 批注。' : '没有匹配的批注。'
      const lines = [`共 ${value.count} 条 PDF 批注：`]
      for (const item of value.annotations.slice(0, 120)) {
        lines.push(`- id=${item.id} · ${item.path || ''} 第 ${item.page} 页 · ${item.color}：${String(item.text).replace(/\s+/g, ' ').slice(0, 220)}${item.note ? `\n  用户笔记：${String(item.note).slice(0, 300)}` : ''}`)
      }
      if (value.annotations.length > 120) lines.push(`… 其余 ${value.annotations.length - 120} 条未列出。`)
      return lines.join('\n')
    },
  })

  defineReadTool(ctx, {
    name: 'learning_read_pdf',
    description: '按页读取笔记库内某个 PDF 的文本，例如阅读一本书的某一节。返回页码范围、总页数和逐页文字。单次最多 16 页或约 36000 字；需要更多页时继续指定 startPage。',
    parameters: schemaObject({
      path: { type: 'string', description: '笔记库内 PDF 的相对路径，使用正斜杠。' },
      startPage: { type: 'integer', description: '起始页，从 1 开始，默认 1。' },
      endPage: { type: 'integer', description: '结束页（含）；默认从 startPage 起最多 4 页。' },
    }, ['path']),
    async execute(args = {}) {
      return readPdfText(activeVault, args.path, args.startPage, args.endPage)
    },
    renderText(value) {
      const head = `PDF：${value.path}｜第 ${value.startPage}–${value.endPage} 页，共 ${value.numPages} 页`
      const body = value.pages.map(page => `\n--- 第 ${page.page} 页 ---\n${page.text || '（这一页没有可提取的文字，可能是扫描图片）'}`).join('\n')
      const tail = value.truncated ? '\n（结果已截断，请用 startPage 继续读取后续页面。）' : ''
      return head + '\n' + body + tail
    },
  })

  ctx.systemPrompt.section({
    name: 'ainotes:learning',
    order: 950,
    text: () => [
      '你是 AiNotes 学习工作台里的学习助手。',
      `当前学习笔记库：${activeVault}`,
      '- 当用户问到自己的笔记、书或划线，或需要跨文档学习时，先用 learning_overview / learning_search / learning_annotations；需要 PDF 正文时用 learning_read_pdf 按页读取。',
      '- 引用时给出文件路径；来自 PDF 的引用再给出页码。没有读过的页面不要编造。',
      '- 修改或新建 Markdown 笔记使用 DSH 自带的文件工具：先读原文、保留用户已有内容，再作有针对性的修改。',
      '- 用户从学习工作台插入的引用会携带文件名、页码或 URL；可结合它回答，但需要注意上下文可能被截断。',
    ].join('\n'),
  })
}
