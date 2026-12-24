const { app, BrowserWindow, ipcMain, dialog, shell, Menu, Tray, protocol, net, screen, clipboard, nativeImage } = require('electron')
const path = require('path')
const fs = require('fs')
const fsp = require('fs/promises')
const { pathToFileURL, fileURLToPath } = require('url')
const crypto = require('crypto')
const secrets = require('./secrets')
const llm = require('./llm')
const agent = require('./agent')
const dsh = require('./dsh')
const dshEvents = require('./dshEvents')
const localSearch = require('./localSearch')
const agentImages = require('./agentImages')
const menu = require('./menu')
const browser = require('./browser')
const vault = require('./vault')
const { restoreWindowBounds } = require('./window-bounds')

/* 自定义协议：渲染进程用 ainotes://asset/?p=<绝对路径> 引用本地图片，
   避免 file:// 在 dev server(http) 下被 Chromium 拦截 */
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'ainotes',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
])

const MD_EXT = new Set(['.md', '.markdown', '.mdx'])
const PDF_EXT = new Set(['.pdf'])
const SKIP_DIRS = new Set(['node_modules', '.git', '.obsidian', '.trash', '$RECYCLE.BIN'])

let win = null
let currentRoot = null
let watcher = null
let watchTimer = null
let vaultIndex = null
const activeRequests = new Map()
const activeAgents = new Map()
/* DeepSeek Harness（dsh）sidecar：一个运行时进程服务所有会话 */
let dshRuntime = null
let dshRuntimeKey = ''
const dshRuns = new Map() // AiNotes 会话 id → 正在执行的 run
/* 本地搜索服务（dsh web_search 的后端）：只监听 127.0.0.1，随主进程存活，不是独立常驻进程 */
let localSearchHandle = null
let localSearchStarting = null
/* 托盘常驻：关闭窗口只隐藏到托盘，右键托盘菜单「退出」才真正退出 */
let tray = null
let isQuitting = false

/* ------------------------------------------------------------------ */
/* 配置                                                                */
/* ------------------------------------------------------------------ */
function configPath() {
  return path.join(app.getPath('userData'), 'config.json')
}

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), 'utf8'))
  } catch {
    return {}
  }
}

function writeConfig(patch) {
  const next = { ...readConfig(), ...patch }
  try {
    fs.mkdirSync(path.dirname(configPath()), { recursive: true })
    fs.writeFileSync(configPath(), JSON.stringify(next, null, 2), 'utf8')
  } catch (err) {
    console.error('write config failed', err)
  }
  if (patch && Object.keys(patch).some((key) => MENU_STATE_KEYS.includes(key))) scheduleMenuRebuild()
  return next
}

/* AI 会话历史：存 userData/sessions.json，和 config.json 分开，整表读写（数据量小） */
function sessionsPath() {
  return path.join(app.getPath('userData'), 'sessions.json')
}

function readSessions() {
  try {
    const raw = JSON.parse(fs.readFileSync(sessionsPath(), 'utf8'))
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.sessions) ? raw.sessions : []
    return list.filter((item) => item && typeof item === 'object' && item.id && item.filePath)
  } catch {
    return []
  }
}

async function writeSessions(list) {
  const target = sessionsPath()
  const tmp = `${target}.tmp`
  try {
    await fsp.mkdir(path.dirname(target), { recursive: true })
    await fsp.writeFile(tmp, JSON.stringify(list), 'utf8')
    await fsp.rename(tmp, target)
  } catch (err) {
    try {
      await fsp.writeFile(target, JSON.stringify(list), 'utf8')
    } catch (err2) {
      console.error('write sessions failed', err, err2)
    }
  }
}

/* AI 连接配置放在 config.json（可以随便读），API Key 放在加密的 secrets.json（永不回传） */
function aiSettings() {
  const cfg = readConfig().ai || {}
  // 兼容旧配置：以前只有一个顶层 temperature 字段
  const rawOptions = { ...(cfg.options && typeof cfg.options === 'object' ? cfg.options : {}) }
  if (typeof cfg.temperature === 'number' && rawOptions.temperature === undefined) {
    rawOptions.temperature = cfg.temperature
  }
  return {
    baseUrl: cfg.baseUrl || llm.DEFAULT_BASE_URL,
    model: cfg.model || llm.DEFAULT_MODEL,
    options: llm.normalizeOptions(rawOptions),
    hasKey: secrets.hasSecret('llmApiKey'),
    encryptionAvailable: secrets.isAvailable(),
    engine: readConfig().agentEngine === 'dsh' ? 'dsh' : 'builtin',
    dshBaseUrl: typeof readConfig().dshBaseUrl === 'string' ? readConfig().dshBaseUrl : '',
    dshSearch: readConfig().dshSearch === 'deepseek' ? 'deepseek' : 'local',
    dsh: (() => {
      const info = dsh.availability(app.getAppPath())
      return { available: info.available, version: info.version, missing: info.missing }
    })(),
  }
}

/* ------------------------------------------------------------------ */
/* 安全：限制写操作在笔记库内                                          */
/* ------------------------------------------------------------------ */
function isInsideRoot(target) {
  if (!currentRoot) return false
  const rel = path.relative(currentRoot, target)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/* ------------------------------------------------------------------ */
/* 文件树                                                              */
/* ------------------------------------------------------------------ */
async function buildTree(dir, depth = 0) {
  if (depth > 12) return []
  let entries = []
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }

  const nodes = []
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      nodes.push({
        name: entry.name,
        path: full,
        type: 'dir',
        children: await buildTree(full, depth + 1),
      })
    } else {
      // 笔记库里所有文件都显示；能打开的类型由渲染端按扩展名分类，其余交给占位页 + 系统默认程序打开
      const ext = path.extname(entry.name).toLowerCase()
      const kind = PDF_EXT.has(ext) ? 'pdf' : MD_EXT.has(ext) ? 'md' : 'other'
      let mtime = 0
      try {
        mtime = (await fsp.stat(full)).mtimeMs
      } catch {}
      nodes.push({ name: entry.name, path: full, type: 'file', mtime, kind })
    }
  }

  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
    return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true })
  })
  return nodes
}

/* ------------------------------------------------------------------ */
/* 全文搜索                                                            */
/* ------------------------------------------------------------------ */
async function searchWorkspace(root, query, limit = 300) {
  const needle = query.toLowerCase()
  const results = []

  async function walk(dir) {
    if (results.length >= limit) return
    let entries = []
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (results.length >= limit) return
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
      } else if (MD_EXT.has(path.extname(entry.name).toLowerCase())) {
        let text = ''
        try {
          text = await fsp.readFile(full, 'utf8')
        } catch {
          continue
        }
        const lines = text.split(/\r?\n/)
        for (let i = 0; i < lines.length; i++) {
          const idx = lines[i].toLowerCase().indexOf(needle)
          if (idx === -1) continue
          results.push({
            path: full,
            name: entry.name,
            rel: path.relative(root, full),
            line: i + 1,
            index: idx,
            text: lines[i].slice(0, 300),
          })
          if (results.length >= limit) return
        }
      }
    }
  }

  await walk(root)
  return results
}

/* ------------------------------------------------------------------ */
/* 目录监听                                                            */
/* ------------------------------------------------------------------ */
function startWatch(root) {
  stopWatch()
  try {
    watcher = fs.watch(root, { recursive: true }, () => {
      if (watchTimer) clearTimeout(watchTimer)
      watchTimer = setTimeout(() => {
        if (win && !win.isDestroyed()) win.webContents.send('workspace:changed')
      }, 400)
    })
  } catch (err) {
    console.warn('watch failed', err.message)
  }
}

function stopWatch() {
  if (watcher) {
    try {
      watcher.close()
    } catch {}
    watcher = null
  }
  if (watchTimer) {
    clearTimeout(watchTimer)
    watchTimer = null
  }
}

/** PDF 批注的侧车文件路径：按 PDF 相对路径哈希命名，重命名/移动后批注不会跟着走（可接受） */
function pdfKeyOf(filePath) {
  const rel = path.relative(currentRoot, filePath).split(path.sep).join('/')
  return crypto.createHash('sha1').update(rel).digest('hex')
}
function pdfAnnotationPath(filePath) {
  return path.join(currentRoot, '.ainotes', 'pdf', `${pdfKeyOf(filePath)}.json`)
}
/** 第一次把批注写入 PDF 之前，备份一份原始文件（只备份一次） */
function pdfBackupPath(filePath) {
  return path.join(currentRoot, '.ainotes', 'pdf', 'backups', `${pdfKeyOf(filePath)}.pdf`)
}

/* ------------------------------------------------------------------ */
/* 图片读取（右键菜单：复制图片 / 另存为 / 打开 / 定位）                  */
/* ------------------------------------------------------------------ */
const IMAGE_MIME = {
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

const IMAGE_MAX_BYTES = 60 * 1024 * 1024
/* 文本文件读取上限：太大的日志/数据文件直接提示用外部程序打开，避免编辑器卡死 */
const TEXT_MAX_BYTES = 12 * 1024 * 1024

/* HTML 沙箱预览（ainotes://doc/...）按扩展名返回 Content-Type */
const DOC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
}

/** 按文件头猜图片 MIME（远程图片 / data URL / 没有扩展名时用） */
function sniffImageMime(buf) {
  if (!buf || !buf.length) return ''
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg'
  if (buf.slice(0, 3).toString('latin1') === 'GIF') return 'image/gif'
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  if (buf.slice(0, 2).toString('latin1') === 'BM') return 'image/bmp'
  const head = buf.slice(0, 512).toString('utf8').trimStart().toLowerCase()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml'
  return ''
}

/* HTML 沙箱预览的页面内 helper：
   沙箱 iframe 没有 allow-same-origin，父页面读不到 contentDocument，也就没法知道
   页面内容有多宽、用户选了什么字。这里在返回 HTML 时注入一段很小的脚本，
   它只做两件事：用 postMessage 上报文档尺寸（供「适合宽度」计算）和选中文字（供 AI 助手提问）。
   注意脚本里不能出现 </script> 字样。 */
const DOC_HELPER_JS = `(function(){
  if (window.__ainotesDocHelper) return;
  window.__ainotesDocHelper = true;
  var timer = null;
  var currentZoom = 1;
  function post(type, extra) {
    try {
      var msg = { source: 'ainotes-doc', type: type };
      if (extra) for (var k in extra) msg[k] = extra[k];
      if (window.parent && window.parent !== window) window.parent.postMessage(msg, '*');
    } catch (e) {}
  }
  function naturalContentWidth() {
    var b = document.body;
    if (!b) return 0;
    var z = currentZoom || 1;
    var max = 0;
    var kids = b.children;
    for (var i = 0; i < kids.length; i++) {
      var el = kids[i];
      var tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'TEMPLATE' || tag === 'NOSCRIPT') continue;
      var cs = null;
      try { cs = window.getComputedStyle(el); } catch (e) {}
      if (cs && (cs.position === 'fixed' || cs.display === 'none')) continue;
      var r = el.getBoundingClientRect();
      if (r.width > max) max = r.width;
    }
    if (max <= 0) {
      var d = document.documentElement;
      max = Math.max(b.scrollWidth || 0, d ? d.scrollWidth || 0 : 0);
    }
    return max / z;
  }
  function metrics() {
    var d = document.documentElement;
    var b = document.body;
    post('metrics', {
      innerWidth: window.innerWidth || 0,
      innerHeight: window.innerHeight || 0,
      clientWidth: d ? d.clientWidth : 0,
      clientHeight: d ? d.clientHeight : 0,
      contentWidth: naturalContentWidth(),
      scrollWidth: Math.max(d ? d.scrollWidth : 0, b ? b.scrollWidth : 0),
      scrollHeight: Math.max(d ? d.scrollHeight : 0, b ? b.scrollHeight : 0),
      zoom: currentZoom
    });
  }
  function applyZoom(z) {
    var n = Number(z);
    if (!isFinite(n) || n <= 0) n = 1;
    n = Math.min(3, Math.max(0.5, n));
    currentZoom = n;
    try { document.documentElement.style.zoom = n === 1 ? '' : String(n); } catch (e) {}
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(metrics, 120);
  }
  function reportSelection() {
    var sel = window.getSelection ? window.getSelection() : null;
    var text = sel ? String(sel).slice(0, 4000) : '';
    post('selection', { text: text });
  }
  window.addEventListener('load', metrics);
  window.addEventListener('resize', schedule);
  document.addEventListener('selectionchange', reportSelection);
  window.addEventListener('message', function (e) {
    var d = e.data || {};
    if (d.source !== 'ainotes-parent') return;
    if (d.type === 'metrics') metrics();
    else if (d.type === 'zoom') applyZoom(d.zoom);
  });
  if (document.readyState === 'complete') setTimeout(metrics, 0);
  else window.addEventListener('DOMContentLoaded', schedule);
})();`

function injectDocHelper(html) {
  const tag = `<script data-ainotes-helper="1">${DOC_HELPER_JS}</script>`
  const src = String(html || '')
  const head = /<head\b[^>]*>/i.exec(src)
  if (head) {
    const at = head.index + head[0].length
    return src.slice(0, at) + tag + src.slice(at)
  }
  const root = /<html\b[^>]*>/i.exec(src)
  if (root) {
    const at = root.index + root[0].length
    return src.slice(0, at) + tag + src.slice(at)
  }
  return tag + src
}

/* ------------------------ 图片保存位置（粘贴 / 插入共用） ------------------------ */
let imageSaveMod = null
async function imageSaveRules() {
  if (!imageSaveMod) imageSaveMod = await import('../shared/imageSave.mjs')
  return imageSaveMod
}

/** 用户配置的自定义保存目录（可能在笔记库外）：只放行该目录内的图片读取/显示 */
function isInsideCustomImageDir(target) {
  if (!currentRoot) return false
  const cfg = readConfig().imageSave
  if (!cfg || cfg.mode !== 'custom') return false
  const dir = typeof cfg.customDir === 'string' ? cfg.customDir.trim() : ''
  if (!dir || !path.isAbsolute(dir)) return false
  const rel = path.relative(dir, target)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** 对话里粘贴的图片保存在 userData/agent-uploads（不污染笔记库），只放行该目录 */
function agentUploadsDir() {
  return path.join(app.getPath('userData'), 'agent-uploads')
}

function isInsideAgentUploads(target) {
  if (!target) return false
  const dir = agentUploadsDir()
  const abs = path.resolve(String(target))
  const rel = path.relative(dir, abs)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function timestampForImageName(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/** 算出这次图片要写入的目录（按用户配置创建），并给出用于算相对路径的笔记路径 */
async function imageTargetContext(notePath) {
  const rules = await imageSaveRules()
  const cfg = rules.normalizeImageSave(readConfig().imageSave)
  const dir = rules.resolveImageDir(cfg, { root: currentRoot || '', notePath: notePath || '' })
  if (!dir) {
    throw new Error(
      cfg.mode === 'custom'
        ? '还没有选择图片保存目录，请在「图片保存位置」里设置'
        : '还没有打开笔记库，无法保存图片',
    )
  }
  await fsp.mkdir(dir, { recursive: true })
  const noteRef = notePath && isInsideRoot(notePath) ? notePath : path.join(currentRoot || dir, 'note.md')
  return { rules, cfg, dir, noteRef }
}

/** 把图片字节写进配置的保存目录，返回 Markdown 用的相对路径与文件名主干 */
async function saveImageBuffer({ notePath, bytes, mime = '', name = '' }) {
  const rules = await imageSaveRules()
  const buf = Buffer.from(rules.toBytes(bytes))
  if (!buf.length) throw new Error('没有可保存的图片数据')
  if (buf.length > IMAGE_MAX_BYTES) throw new Error('图片太大，超过 60MB')
  const { dir, noteRef } = await imageTargetContext(notePath)
  const ext = rules.extForImage({ mime, name, bytes: buf })
  const stamp = timestampForImageName()
  const fileName = rules.buildImageFileName({
    name,
    ext,
    timestamp: stamp,
    exists: (candidate) => fs.existsSync(path.join(dir, candidate)),
  })
  const target = path.join(dir, fileName)
  await fsp.writeFile(target, buf)
  const rel = rules.relativeImagePath(noteRef, target).split(path.sep).join('/')
  return { rel, name: path.basename(fileName, ext), file: target }
}

/** 把笔记里的图片 src 解析成来源：本地文件（相对笔记目录 / 绝对路径 / ainotes:// / file://）、远程 URL 或 data URL */
function resolveNoteImage(notePath, src) {
  const raw = String(src || '').trim().replace(/^<|>$/g, '')
  if (!raw) return { kind: 'bad', reason: 'empty' }
  if (/^https?:\/\//i.test(raw)) return { kind: 'remote', url: raw }
  if (/^data:/i.test(raw)) return { kind: 'data', url: raw }

  let p = raw
  try {
    p = decodeURIComponent(raw)
  } catch {
    /* 保留原值 */
  }
  if (/^ainotes:\/\//i.test(p)) {
    try {
      p = new URL(p).searchParams.get('p') || ''
    } catch {
      p = ''
    }
  } else if (/^file:\/\//i.test(p)) {
    try {
      p = fileURLToPath(p)
    } catch {
      p = ''
    }
  }
  if (!p) return { kind: 'bad', reason: 'empty' }

  let abs
  if (/^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\')) {
    abs = path.normalize(p)
  } else {
    const base = notePath ? path.dirname(notePath) : currentRoot
    if (!base) return { kind: 'bad', reason: 'empty' }
    abs = path.resolve(base, p)
  }
  return { kind: 'file', absPath: abs }
}

async function readNoteImageBuffer(notePath, src) {
  const target = resolveNoteImage(notePath, src)
  if (!target || target.kind === 'bad') return { ok: false, reason: target?.reason || 'bad' }

  if (target.kind === 'file') {
    if (!isInsideRoot(target.absPath) && !isInsideCustomImageDir(target.absPath)) {
      return { ok: false, reason: 'outside' }
    }
    if (!fs.existsSync(target.absPath)) return { ok: false, reason: 'not-found' }
    const stat = await fsp.stat(target.absPath)
    if (stat.size > IMAGE_MAX_BYTES) return { ok: false, reason: 'too-large' }
    return {
      ok: true,
      kind: 'file',
      absPath: target.absPath,
      buffer: await fsp.readFile(target.absPath),
    }
  }

  if (target.kind === 'remote') {
    try {
      const resp = await net.fetch(target.url)
      if (!resp.ok) return { ok: false, reason: 'fetch' }
      const ab = await resp.arrayBuffer()
      if (ab.byteLength > IMAGE_MAX_BYTES) return { ok: false, reason: 'too-large' }
      return { ok: true, kind: 'remote', url: target.url, buffer: Buffer.from(ab) }
    } catch {
      return { ok: false, reason: 'fetch' }
    }
  }

  const match = /^data:([^;,]+)?(;base64)?,(.*)$/is.exec(target.url)
  if (!match) return { ok: false, reason: 'bad' }
  const buffer = match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8')
  if (buffer.length > IMAGE_MAX_BYTES) return { ok: false, reason: 'too-large' }
  return { ok: true, kind: 'data', buffer }
}

function imageErrorText(reason) {
  return (
    {
      'not-found': '找不到图片文件',
      outside: '图片不在当前笔记库内，无法读取',
      empty: '图片路径为空',
      fetch: '网络图片下载失败',
      'too-large': '图片文件太大',
      bad: '无法识别图片地址',
    }[reason] || '无法读取图片'
  )
}

/* ------------------------------------------------------------------ */
/* DeepSeek Harness（dsh）运行时与事件桥接                              */
/* ------------------------------------------------------------------ */
/* dsh 走 Anthropic 兼容 Messages 接口（POST <根>/v1/messages，x-api-key 鉴权）：
   - DeepSeek 官方：https://api.deepseek.com/anthropic
   - 第三方网关（new-api / one-api 等）：按「当前 OpenAI 接口地址去掉 /v1」推断为根地址
   - 也可在 AI 设置里单独填写 dsh 接口地址覆盖（settings.dshBaseUrl） */
function dshBaseUrl(baseUrl, override) {
  return dsh.resolveMessagesBaseUrl(baseUrl, override)
}

/** 启动（或复用）本地搜索服务；返回 { url: 'http://127.0.0.1:<port>/v1', ... } */
async function ensureLocalSearchServer() {
  if (localSearchHandle) return localSearchHandle
  if (!localSearchStarting) {
    localSearchStarting = localSearch
      .createLocalSearchServer({
        log: (...args) => {
          if (process.env.AINOTES_DEBUG_SEARCH) console.log('[local-search]', ...args)
        },
      })
      .then((handle) => {
        localSearchHandle = handle
        return handle
      })
      .finally(() => {
        localSearchStarting = null
      })
  }
  return localSearchStarting
}

function stopLocalSearchServer() {
  const handle = localSearchHandle
  localSearchHandle = null
  if (!handle) return
  try {
    handle.close()
  } catch {}
}

/** 读取并校验本轮粘贴的图片附件（只允许 userData/agent-uploads 里的文件） */
function loadImageAttachments(list) {
  const out = []
  for (const item of Array.isArray(list) ? list : []) {
    const filePath = typeof item?.path === 'string' ? item.path : ''
    if (!filePath || !isInsideAgentUploads(filePath)) {
      throw new Error('图片附件路径无效，请重新粘贴')
    }
    let buffer
    try {
      buffer = fs.readFileSync(filePath)
    } catch {
      throw new Error('图片附件已不存在，请重新粘贴')
    }
    if (!buffer.length) throw new Error('图片内容为空，请重新粘贴')
    if (buffer.length > agentImages.MAX_IMAGE_BYTES) {
      throw new Error(
        `图片太大（${agentImages.formatBytes(buffer.length)}），单张不超过 ${agentImages.formatBytes(agentImages.MAX_IMAGE_BYTES)}`,
      )
    }
    const mimeType = agentImages.sniffMime(buffer) || agentImages.normalizeMime(item.mime)
    if (!mimeType) throw new Error('不支持的图片格式（仅支持 PNG / JPEG / WebP / GIF）')
    out.push({
      buffer,
      mimeType,
      name: String(item.name || path.basename(filePath)).slice(0, 120),
    })
    if (out.length >= agentImages.MAX_IMAGES_PER_MESSAGE) break
  }
  return out
}

/**
 * 写一份运行时模型目录覆盖补丁：dsh 默认目录只认官方两个模型名，
 * 第三方网关的自定义模型名（如 deepseek-v4.1-flash-1214）会被当成纯文本模型，
 * 粘贴的图片会被替换成 "[image omitted ...]"；这里按当前模型名动态声明图片输入能力。
 */
function writeModelCatalogPatch(homeDir, model) {
  const file = path.join(homeDir, 'model.patch.yml')
  const id = JSON.stringify(String(model || 'deepseek-chat'))
  const content = [
    '# 由 AiNotes 运行时生成：把当前模型声明为支持图片输入（vision）',
    '- id: llm-deepseek',
    '  config:',
    '    models:',
    `      - id: ${id}`,
    `        name: ${id}`,
    '        contextWindow: 1048576',
    '        inputModalities: [text, image]',
    '        systemPromptUpdate: in-history',
    '        toolUpdate: addition-only',
    '',
  ].join('\n')
  try {
    fs.writeFileSync(file, content, 'utf8')
    return file
  } catch {
    return ''
  }
}

async function ensureDshRuntime(settings, apiKey) {
  const info = dsh.availability(app.getAppPath())
  if (!info.available) {
    throw new Error(`未找到内置的 dsh 运行时（缺少 ${info.missing.join('、')}），请确认安装目录完整`)
  }
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(settings.baseUrl || '')
  const keyForEnv = apiKey || (isLocal ? 'sk-local' : '')
  if (!keyForEnv) throw new Error('还没有配置 API Key，先在 AI 设置里填一个')
  const baseUrl = dshBaseUrl(settings.baseUrl, settings.dshBaseUrl)
  // 联网搜索后端：默认走本地搜索服务（不依赖网关是否支持 DeepSeek 服务端搜索）
  const searchMode = settings.dshSearch === 'deepseek' ? 'deepseek' : 'local'
  let searchBaseUrl
  if (searchMode === 'deepseek') {
    searchBaseUrl = dsh.withV1(baseUrl)
  } else {
    const local = await ensureLocalSearchServer()
    searchBaseUrl = local.url
  }
  const identity = [currentRoot, settings.model, baseUrl, keyForEnv, searchMode, searchBaseUrl].join('|')
  if (dshRuntime && dshRuntimeKey === identity) {
    await dshRuntime.start()
    return dshRuntime
  }
  if (dshRuntime) {
    const old = dshRuntime
    dshRuntime = null
    dshRuntimeKey = ''
    try {
      await old.shutdown()
    } catch {}
  }
  const homeDir = path.join(app.getPath('userData'), 'dsh-home')
  try {
    fs.mkdirSync(homeDir, { recursive: true })
  } catch {}
  const modelPatch = writeModelCatalogPatch(homeDir, settings.model)
  const patches = [info.patch, modelPatch].filter(Boolean)
  const rt = new dsh.DshRuntime({
    nodeExe: info.nodeExe,
    dshBin: info.dshBin,
    patch: patches,
    homeDir,
    cwd: currentRoot,
    apiKey: keyForEnv,
    model: settings.model,
    baseUrl,
    searchBaseUrl,
    onNotification: (method, params) => handleDshNotification(rt, method, params),
    onRequest: (method, params, respond) => handleDshRequest(rt, method, params, respond),
    onExit: () => handleDshExit(rt),
  })
  dshRuntime = rt
  dshRuntimeKey = identity
  try {
    await rt.start()
  } catch (err) {
    if (dshRuntime === rt) {
      dshRuntime = null
      dshRuntimeKey = ''
    }
    try {
      rt.kill()
    } catch {}
    throw err
  }
  return rt
}

function resetDshRuntime() {
  const rt = dshRuntime
  dshRuntime = null
  dshRuntimeKey = ''
  if (!rt) return
  try {
    rt.kill()
  } catch {}
}

function handleDshExit(rt) {
  if (dshRuntime === rt) {
    dshRuntime = null
    dshRuntimeKey = ''
  }
  for (const run of [...dshRuns.values()]) {
    if (run.rt !== rt) continue
    if (!run.aborted && !run.error) run.error = 'dsh 运行时意外退出，请重试'
    finishDshRun(run)
  }
}

function finishDshRun(run) {
  if (run.done) return
  run.done = true
  if (dshRuns.get(run.sessionId) === run) dshRuns.delete(run.sessionId)
  for (const [approvalId, resolveApproval] of run.pending) {
    run.pending.delete(approvalId)
    try {
      resolveApproval(false)
    } catch {}
  }
  const result = {
    ok: !run.aborted && !run.error,
    aborted: Boolean(run.aborted),
    error: run.error || '',
    usage: run.usage || null,
  }
  run.emit({ type: 'done', ...result })
  run.resolve?.(result)
}

function handleDshNotification(rt, method, params) {
  if (method === 'session.event') {
    const run = dshRuns.get(String(params.sessionId || ''))
    if (!run || run.rt !== rt) return
    translateDshEvent(run, params.event || {})
    return
  }
  if (method === 'session.status') {
    const run = dshRuns.get(String(params.sessionId || ''))
    if (!run || run.rt !== rt) return
    if (params.status === 'idle') finishDshRun(run)
  }
}

function handleDshRequest(rt, method, params, respond) {
  if (method === 'approval/request') {
    const run = dshRuns.get(String(params.sessionId || ''))
    if (!run || run.rt !== rt) {
      respond({ outcome: 'rejected' })
      return
    }
    const approvalId = `ap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    run.pending.set(approvalId, (allow) => {
      respond({ outcome: allow ? 'allowed-once' : 'rejected' })
    })
    run.emit({
      type: 'approval-request',
      callId: params.callId || '',
      approvalId,
      name: params.toolName || 'tool',
      args: {},
      summary: dshEvents.approvalSummary(params.reason, params.toolName),
    })
    return
  }
  if (method === 'user-question/ask') {
    respond({ cancelled: true })
    return
  }
  respond(undefined, { code: -32601, message: `unsupported method: ${method}` })
}

/** 把 dsh 的会话日志事件翻译成 AgentPanel 认识的 agent:event */
function translateDshEvent(run, ev) {
  const now = Date.now()
  if (ev.type === 'step/start') {
    run.stepStart = now
    return
  }
  if (ev.type === 'assistant/message') {
    const data = ev.data || {}
    const text = dshEvents.extractText(data.message?.content)
    if (text) run.emit({ type: 'text-delta', delta: text })
    if (data.usage) {
      const usage = dshEvents.usageFromDsh(data.usage)
      const durationMs = run.stepStart ? Math.max(1, now - run.stepStart) : 0
      if (durationMs) {
        usage.durationMs = durationMs
        usage.tps = usage.completionTokens ? Math.round((usage.completionTokens / (durationMs / 1000)) * 10) / 10 : 0
      }
      run.usage = llm.mergeUsage(run.usage, usage)
      run.emit({ type: 'usage', usage: run.usage })
    }
    return
  }
  if (ev.type === 'tool/call') {
    const data = ev.data || {}
    const callId = String(data.callId || '')
    const name = String(data.name || '')
    const args = dshEvents.parseArgs(data.arguments)
    const meta = dshEvents.toolMeta(name, args)
    run.tools.set(callId, { name, args, meta })
    run.emit({
      type: 'tool-start',
      callId,
      name,
      label: meta.label,
      args,
      summary: meta.summary,
      mutates: meta.mutates,
      needsApproval: false,
    })
    return
  }
  if (ev.type === 'tool/result') {
    const data = ev.data || {}
    const msg = data.message || {}
    const callId = String(msg.toolCallId || data.callId || '')
    const known = run.tools.get(callId) || {}
    const name = known.name || ''
    const meta = known.meta || dshEvents.toolMeta(name, known.args || {})
    const output = dshEvents.extractText(msg.content)
    const ok = !msg.isError
    const mutated = ok && Boolean(meta.mutates)
    const sandboxDenied = !ok && /\[sandbox: .*denied/i.test(output)
    run.emit({
      type: 'tool-result',
      callId,
      name,
      label: meta.label,
      summary: sandboxDenied ? `${meta.summary}（只读模式已拦截，下一步会请求你确认）` : meta.summary,
      ok,
      denied: false,
      output: dshEvents.clip(output, 8000),
      mutated,
      paths: mutated ? dshEvents.mutatedPaths(name, known.args || {}) : [],
      openPath: '',
    })
    return
  }
  if (ev.type === 'turn/end') {
    const err = dshEvents.turnErrorText(ev.data?.reason)
    if (err && !run.aborted) run.error = err
  }
}

async function runDshAgent(payload, settings, apiKey) {
  const id = payload.id
  if (!currentRoot) return { ok: false, error: '还没有打开笔记库' }
  const sessionId =
    String(payload.sessionId || '').trim() ||
    `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
  const list = Array.isArray(payload.messages) ? payload.messages : []
  let images = []
  try {
    images = loadImageAttachments(payload.images)
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
  const promptText =
    String(payload.dshPrompt || '').trim() ||
    String(list[list.length - 1]?.content || '').trim() ||
    (images.length ? '请查看我附带的图片。' : '')
  if (!promptText) return { ok: false, error: '没有可发送的内容' }
  if (dshRuns.has(sessionId)) return { ok: false, error: '这个会话正在执行中，请等它完成或点击停止' }

  let rt
  try {
    rt = await ensureDshRuntime(settings, apiKey)
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }

  const emit = (ev) => send('agent:event', { id, ...ev })
  const controller = new AbortController()
  const run = {
    id,
    sessionId,
    rt,
    emit,
    usage: null,
    error: '',
    aborted: false,
    done: false,
    pending: new Map(),
    tools: new Map(),
    stepStart: 0,
    controller,
    dsh: true,
  }
  const finished = new Promise((resolve) => {
    run.resolve = resolve
  })
  dshRuns.set(sessionId, run)
  activeAgents.set(id, run)
  controller.signal.addEventListener('abort', () => {
    run.aborted = true
    for (const [approvalId, resolveApproval] of run.pending) {
      run.pending.delete(approvalId)
      try {
        resolveApproval(false)
      } catch {}
    }
    // dsh 没有取消轮次的 RPC：停止 = 结束运行时进程，下次请求重新拉起并 resume 会话
    try {
      rt.kill()
    } catch {}
  })

  ;(async () => {
    try {
      const { resumed } = await rt.ensureSession(sessionId)
      if (run.aborted || run.done) return
      const preset = payload.autoApprove === true ? 'workspace-write' : 'readonly-ask'
      await rt.setPermission(sessionId, preset)
      if (run.aborted || run.done) return
      const blocks = []
      if (!resumed) {
        const transcript = dshEvents.historyTranscript(list)
        if (transcript) blocks.push({ type: 'text', text: transcript })
      }
      blocks.push({ type: 'text', text: promptText })
      for (const image of images) blocks.push(agentImages.toDshImageBlock(image))
      await rt.sendPrompt(sessionId, blocks)
    } catch (err) {
      if (run.done) return
      if (!run.aborted) run.error = err?.message || String(err)
      finishDshRun(run)
    }
  })()

  try {
    return await finished
  } finally {
    activeAgents.delete(id)
  }
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */
function registerIpc() {
  ipcMain.handle('app:getConfig', () => readConfig())
  ipcMain.handle('app:setConfig', (_e, patch) => writeConfig(patch || {}))
  ipcMain.handle('sessions:load', () => readSessions())
  ipcMain.handle('sessions:save', async (_e, list) => {
    await writeSessions(Array.isArray(list) ? list.slice(0, 500) : [])
    return { ok: true }
  })

  ipcMain.handle('workspace:choose', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: '选择笔记库文件夹',
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: '选择此文件夹',
    })
    if (res.canceled || !res.filePaths.length) return null
    const root = res.filePaths[0]
    resetDshRuntime()
    currentRoot = root
    vaultIndex = null
    writeConfig({ lastWorkspace: root })
    startWatch(root)
    return { root, tree: await buildTree(root) }
  })

  ipcMain.handle('workspace:open', async (_e, root) => {
    if (!root || !fs.existsSync(root)) return null
    resetDshRuntime()
    currentRoot = root
    vaultIndex = null
    writeConfig({ lastWorkspace: root })
    startWatch(root)
    return { root, tree: await buildTree(root) }
  })

  ipcMain.handle('workspace:tree', async () => {
    if (!currentRoot) return []
    return buildTree(currentRoot)
  })

  ipcMain.handle('fs:read', async (_e, filePath) => {
    const stat = await fsp.stat(filePath)
    if (stat.size > TEXT_MAX_BYTES) {
      const err = new Error(`文件过大（${(stat.size / 1024 / 1024).toFixed(1)} MB），请用系统默认程序打开`)
      err.code = 'TOO_LARGE'
      throw err
    }
    const content = await fsp.readFile(filePath, 'utf8')
    return { content, mtime: stat.mtimeMs }
  })

  /* 图片预览：读文件字节转 data URL（只放行笔记库内） */
  ipcMain.handle('fs:readImage', async (_e, filePath) => {
    if (!isInsideRoot(filePath)) throw new Error('拒绝读取笔记库以外的路径')
    let stat
    try {
      stat = await fsp.stat(filePath)
    } catch {
      throw new Error('文件不存在')
    }
    if (stat.size > IMAGE_MAX_BYTES) throw new Error('图片超过 60MB，无法预览')
    const buf = await fsp.readFile(filePath)
    const ext = path.extname(filePath).toLowerCase()
    const mime = IMAGE_MIME[ext] || sniffImageMime(buf)
    if (!mime) throw new Error('无法识别该图片格式')
    return {
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
      size: buf.length,
      mime,
    }
  })

  ipcMain.handle('fs:write', async (_e, filePath, content) => {
    if (!isInsideRoot(filePath)) throw new Error('拒绝写入笔记库以外的路径')
    await fsp.mkdir(path.dirname(filePath), { recursive: true })
    await fsp.writeFile(filePath, content, 'utf8')
    return { mtime: (await fsp.stat(filePath)).mtimeMs }
  })

  ipcMain.handle('fs:create', async (_e, { dir, name, isDir }) => {
    if (!isInsideRoot(dir) && dir !== currentRoot) throw new Error('非法目录')
    const full = path.join(dir, name)
    if (fs.existsSync(full)) throw new Error('同名文件已存在')
    if (isDir) {
      await fsp.mkdir(full, { recursive: true })
    } else {
      await fsp.mkdir(path.dirname(full), { recursive: true })
      const title = name.replace(/\.(md|markdown|mdx|txt)$/i, '')
      await fsp.writeFile(full, `# ${title}\n\n`, 'utf8')
    }
    return full
  })

  ipcMain.handle('fs:rename', async (_e, { from, name }) => {
    if (!isInsideRoot(from)) throw new Error('非法路径')
    const to = path.join(path.dirname(from), name)
    if (fs.existsSync(to) && to !== from) throw new Error('目标名称已存在')
    await fsp.rename(from, to)
    return to
  })

  ipcMain.handle('fs:trash', async (_e, target) => {
    if (!isInsideRoot(target)) throw new Error('非法路径')
    await shell.trashItem(target)
    return true
  })

  ipcMain.handle('fs:reveal', async (_e, target) => {
    shell.showItemInFolder(target)
    return true
  })

  ipcMain.handle('search:workspace', async (_e, query) => {
    if (!currentRoot || !query) return []
    return searchWorkspace(currentRoot, query)
  })

  ipcMain.handle('app:openExternal', async (_e, url) => {
    // 只放行 http(s)/mailto，避免把 file:// 之类的地址丢给系统处理
    if (typeof url !== 'string' || !/^(https?:\/\/|mailto:)/i.test(url)) return false
    await shell.openExternal(url)
    return true
  })

  /* 用系统默认程序打开笔记库里的文件（不支持的类型一键外部打开 / 图片 / HTML） */
  ipcMain.handle('app:openPath', async (_e, target) => {
    if (typeof target !== 'string' || !target) return { ok: false, error: '路径为空' }
    if (!isInsideRoot(target)) return { ok: false, error: '只能打开笔记库内的文件' }
    if (!fs.existsSync(target)) return { ok: false, error: '文件不存在' }
    try {
      const failure = await shell.openPath(target)
      return failure ? { ok: false, error: failure } : { ok: true }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  })

  /* ------------------------------ AI ------------------------------ */
  ipcMain.handle('ai:getSettings', () => aiSettings())
  ipcMain.handle('ai:setSettings', (_e, patch) => {
    const current = readConfig().ai || {}
    const next = { ...current }
    if (typeof patch?.baseUrl === 'string') next.baseUrl = patch.baseUrl.trim()
    if (typeof patch?.model === 'string') next.model = patch.model.trim()
    const currentOptions = {
      ...(current.options && typeof current.options === 'object' ? current.options : {}),
    }
    if (typeof current.temperature === 'number' && currentOptions.temperature === undefined) {
      currentOptions.temperature = current.temperature
    }
    if (patch?.options && typeof patch.options === 'object') {
      next.options = llm.normalizeOptions({ ...currentOptions, ...patch.options })
      delete next.temperature
    } else if (typeof patch?.temperature === 'number') {
      next.options = llm.normalizeOptions({ ...currentOptions, temperature: patch.temperature })
      delete next.temperature
    }
    const extra = {}
    if (patch?.engine === 'dsh' || patch?.engine === 'builtin') extra.agentEngine = patch.engine
    if (typeof patch?.dshBaseUrl === 'string') {
      const nextDshBaseUrl = patch.dshBaseUrl.trim()
      extra.dshBaseUrl = nextDshBaseUrl
      if (nextDshBaseUrl !== (readConfig().dshBaseUrl || '')) {
        // 接口地址变了：下次调用时按新地址重建 dsh 运行时
        resetDshRuntime()
      }
    }
    if (patch?.dshSearch === 'local' || patch?.dshSearch === 'deepseek') {
      extra.dshSearch = patch.dshSearch
      if (patch.dshSearch !== (readConfig().dshSearch === 'deepseek' ? 'deepseek' : 'local')) {
        resetDshRuntime()
      }
    }
    writeConfig({ ai: next, ...extra })
    // 从 dsh 切回内置引擎时结束常驻的 dsh 运行时（切到 dsh 由渲染端 warmup 触发）
    if (extra.agentEngine === 'builtin') resetDshRuntime()
    return aiSettings()
  })
  ipcMain.handle('ai:setKey', (_e, key) => {
    secrets.setSecret('llmApiKey', key)
    return aiSettings()
  })
  ipcMain.handle('ai:clearKey', () => {
    secrets.clearSecret('llmApiKey')
    return aiSettings()
  })
  ipcMain.handle('ai:test', async (_e, override) => {
    const settings = aiSettings()
    const baseUrl = override?.baseUrl || settings.baseUrl
    const apiKey = secrets.getSecret('llmApiKey')
    try {
      const res = await llm.testConnection({ baseUrl, apiKey })
      return { ok: true, models: res.models }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  })
  ipcMain.handle('ai:chat', async (_e, payload) => {
    const id = payload?.id
    if (!id) return { ok: false, error: '缺少请求 id' }
    const messages = Array.isArray(payload.messages) ? payload.messages : []
    if (!messages.length) return { ok: false, error: '没有可发送的消息' }

    const settings = aiSettings()
    const apiKey = secrets.getSecret('llmApiKey')
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(settings.baseUrl)
    if (!apiKey && !isLocal) {
      return { ok: false, error: '还没有配置 API Key，先在 AI 设置里填一个' }
    }

    const controller = new AbortController()
    activeRequests.set(id, controller)
    try {
      const options = { ...settings.options }
      if (typeof payload.temperature === 'number') options.temperature = payload.temperature
      const result = await llm.chatStream({
        baseUrl: settings.baseUrl,
        apiKey,
        model: settings.model,
        messages,
        options,
        signal: controller.signal,
        onDelta: (delta) => send('ai:chunk', { id, delta }),
      })
      send('ai:done', {
        id,
        ok: result.ok,
        aborted: result.aborted,
        usage: result.usage || null,
      })
      return { ok: result.ok, aborted: result.aborted, usage: result.usage || null }
    } catch (err) {
      const message = err?.name === 'AbortError' ? '已取消' : err?.message || String(err)
      send('ai:done', { id, ok: false, error: message })
      return { ok: false, error: message }
    } finally {
      activeRequests.delete(id)
    }
  })
  ipcMain.handle('ai:abort', (_e, id) => {
    const controller = activeRequests.get(id)
    if (controller) controller.abort()
    return Boolean(controller)
  })

  /* ---------------------- AI 文件助手（Agent） ---------------------- */
  // 与 ai:chat 的区别：带 tools，主进程里跑多轮「模型 → 工具 → 模型」循环，
  // 工具只允许操作当前笔记库内的文件；写操作会发 approval-request 事件等用户点允许。
  ipcMain.handle('agent:run', async (_e, payload) => {
    const id = payload?.id
    if (!id) return { ok: false, error: '缺少请求 id' }
    const settings = aiSettings()
    const apiKey = secrets.getSecret('llmApiKey')
    // 引擎二选一：dsh（DeepSeek Harness sidecar）或内置轻量 Agent 循环
    if (settings.engine === 'dsh') return await runDshAgent(payload, settings, apiKey)
    const messages = Array.isArray(payload.messages) ? payload.messages : []
    if (!messages.length) return { ok: false, error: '没有可发送的消息' }
    let images = []
    try {
      images = loadImageAttachments(payload.images)
    } catch (err) {
      return { ok: false, error: err?.message || String(err) }
    }
    if (images.length) {
      // OpenAI 兼容接口的多模态格式：把本轮 user 消息的 content 换成 [text, image_url...]
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]?.role !== 'user') continue
        const text = typeof messages[i].content === 'string' ? messages[i].content : ''
        messages[i] = {
          ...messages[i],
          content: [
            { type: 'text', text: text || '请查看我附带的图片。' },
            ...images.map((image) => agentImages.toOpenAIImagePart(image)),
          ],
        }
        break
      }
    }
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(settings.baseUrl)
    if (!apiKey && !isLocal) {
      return { ok: false, error: '还没有配置 API Key，先在 AI 设置里填一个' }
    }
    if (!currentRoot) return { ok: false, error: '还没有打开笔记库' }

    const controller = new AbortController()
    const pending = new Map()
    activeAgents.set(id, { controller, pending })
    const emit = (ev) => send('agent:event', { id, ...ev })
    const requestApproval = (approvalId) =>
      new Promise((resolve) => {
        pending.set(approvalId, resolve)
      })

    let result
    try {
      result = await agent.runAgent({
        baseUrl: settings.baseUrl,
        apiKey,
        model: settings.model,
        options: settings.options,
        messages,
        signal: controller.signal,
        autoApprove: payload.autoApprove === true,
        root: currentRoot,
        trash: async (target) => {
          await shell.trashItem(target)
        },
        emit,
        requestApproval,
      })
    } catch (err) {
      result = { ok: false, error: err?.message || String(err) }
    } finally {
      activeAgents.delete(id)
    }
    send('agent:event', {
      id,
      type: 'done',
      ok: Boolean(result.ok),
      aborted: Boolean(result.aborted),
      error: result.error || '',
      usage: result.usage || null,
    })
    return {
      ok: Boolean(result.ok),
      aborted: Boolean(result.aborted),
      error: result.error || '',
      usage: result.usage || null,
    }
  })
  ipcMain.handle('agent:approve', (_e, payload) => {
    const approvalId = payload?.approvalId
    if (!approvalId) return false
    for (const run of activeAgents.values()) {
      const resolve = run.pending.get(approvalId)
      if (resolve) {
        run.pending.delete(approvalId)
        resolve(Boolean(payload.allow))
        return true
      }
    }
    return false
  })
  ipcMain.handle('agent:abort', (_e, id) => {
    const run = activeAgents.get(id)
    if (!run) return false
    run.controller.abort()
    for (const [approvalId, resolve] of run.pending) {
      run.pending.delete(approvalId)
      resolve(false)
    }
    return true
  })
  /* 预热 dsh 运行时：选中 dsh 引擎并打开笔记库后后台启动，首条消息不用等冷启动 */
  ipcMain.handle('agent:saveImage', async (_e, payload) => {
    try {
      const raw = payload?.bytes
      let buffer = null
      if (Buffer.isBuffer(raw)) buffer = raw
      else if (raw instanceof ArrayBuffer) buffer = Buffer.from(raw)
      else if (ArrayBuffer.isView(raw)) buffer = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
      if (!buffer || !buffer.length) return { ok: false, error: '图片内容为空' }
      if (buffer.length > agentImages.MAX_IMAGE_BYTES) {
        return {
          ok: false,
          error: `图片太大（${agentImages.formatBytes(buffer.length)}），单张不超过 ${agentImages.formatBytes(agentImages.MAX_IMAGE_BYTES)}`,
        }
      }
      const sniffed = agentImages.sniffMime(buffer)
      const declared = agentImages.normalizeMime(payload?.mime)
      if (!sniffed || (declared && declared !== sniffed)) {
        return { ok: false, error: '不支持的图片格式（仅支持 PNG / JPEG / WebP / GIF）' }
      }
      const dir = agentUploadsDir()
      await fsp.mkdir(dir, { recursive: true })
      const displayName = String(payload?.name || '粘贴图片')
        .replace(/[\\/:*?"<>|]/g, '_')
        .slice(0, 80)
      const fileName = `${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}.${agentImages.extForMime(sniffed)}`
      const target = path.join(dir, fileName)
      await fsp.writeFile(target, buffer)
      return { ok: true, path: target, name: displayName, mime: sniffed, size: buffer.length }
    } catch (err) {
      return { ok: false, error: err?.message || String(err) }
    }
  })
  ipcMain.handle('agent:warmup', async () => {
    const settings = aiSettings()
    if (settings.engine !== 'dsh') return { ok: true, skipped: true }
    if (!currentRoot) return { ok: false, error: '还没有打开笔记库' }
    try {
      const apiKey = secrets.getSecret('llmApiKey')
      await ensureDshRuntime(settings, apiKey)
      return { ok: true, running: true }
    } catch (err) {
      return { ok: false, error: err?.message || String(err) }
    }
  })
  ipcMain.handle('agent:status', () => {
    const settings = aiSettings()
    return {
      engine: settings.engine,
      available: settings.dsh.available,
      version: settings.dsh.version,
      running: Boolean(dshRuntime && dshRuntime.isAlive()),
      starting: Boolean(dshRuntime && dshRuntime.isStarting()),
    }
  })

  /* ------------------------------ PDF ------------------------------ */
  // 批注侧车文件放在笔记库的 .ainotes/pdf/<hash>.json（隐藏目录，文件树和索引都会跳过）
  ipcMain.handle('pdf:readFile', async (_e, filePath) => {
    if (!isInsideRoot(filePath)) throw new Error('拒绝读取笔记库以外的路径')
    return await fsp.readFile(filePath)
  })
  ipcMain.handle('pdf:getAnnotations', async (_e, filePath) => {
    if (!currentRoot || !isInsideRoot(filePath)) return []
    try {
      const raw = await fsp.readFile(pdfAnnotationPath(filePath), 'utf8')
      const data = JSON.parse(raw)
      return Array.isArray(data) ? data : []
    } catch {
      return []
    }
  })
  ipcMain.handle('pdf:setAnnotations', async (_e, payload) => {
    const filePath = payload?.filePath
    if (!currentRoot || !isInsideRoot(filePath)) throw new Error('非法路径')
    const list = Array.isArray(payload?.annotations) ? payload.annotations : []
    if (list.length > 5000) throw new Error('批注数量过多')
    const target = pdfAnnotationPath(filePath)
    await fsp.mkdir(path.dirname(target), { recursive: true })
    const tmp = `${target}.${process.pid}.tmp`
    await fsp.writeFile(tmp, JSON.stringify(list, null, 2), 'utf8')
    await fsp.rename(tmp, target)
    return true
  })
  // 渲染端用 pdf-lib 把划线/笔记写成 PDF 注解后，把整份字节交回来原子替换。
  // 写入前首次备份原文件到 .ainotes/pdf/backups/<hash>.pdf，文件被其他阅读器占用时报友好错误。
  ipcMain.handle('pdf:writeFile', async (_e, payload) => {
    const filePath = payload?.filePath
    if (!currentRoot || !isInsideRoot(filePath)) throw new Error('非法路径')
    if (path.extname(filePath).toLowerCase() !== '.pdf') throw new Error('只能写入 PDF 文件')
    let bytes = payload?.bytes
    if (bytes instanceof Uint8Array) bytes = Buffer.from(bytes)
    else if (Array.isArray(bytes)) bytes = Buffer.from(bytes)
    else if (typeof bytes === 'string') bytes = Buffer.from(bytes, 'base64')
    else throw new Error('缺少 PDF 内容')
    if (!bytes.length) throw new Error('PDF 内容为空')
    if (bytes.length > 300 * 1024 * 1024) throw new Error('PDF 文件过大（超过 300MB）')
    const backup = pdfBackupPath(filePath)
    await fsp.mkdir(path.dirname(backup), { recursive: true })
    try {
      await fsp.access(backup)
    } catch {
      await fsp.copyFile(filePath, backup)
    }
    const tmp = `${filePath}.${process.pid}.tmp`
    await fsp.writeFile(tmp, bytes)
    try {
      await fsp.rename(tmp, filePath)
    } catch (err) {
      await fsp.unlink(tmp).catch(() => {})
      throw new Error(`PDF 可能正被其他程序占用，写入失败：${err.message}`)
    }
    return { size: bytes.length }
  })

  /* ---------------------------- 笔记库语义 ---------------------------- */
  ipcMain.handle('vault:scan', async () => {
    vaultIndex = await vault.buildIndex(currentRoot)
    return {
      notes: vault.noteList(vaultIndex),
      tags: vault.collectTags(vaultIndex),
    }
  })
  ipcMain.handle('vault:backlinks', async (_e, filePath) => {
    if (!currentRoot || !filePath) return []
    if (!vaultIndex || vaultIndex.root !== currentRoot) {
      vaultIndex = await vault.buildIndex(currentRoot)
    }
    return vault.backlinks(vaultIndex, filePath)
  })
  ipcMain.handle('vault:notesByTag', async (_e, tag) => {
    if (!currentRoot) return []
    if (!vaultIndex || vaultIndex.root !== currentRoot) {
      vaultIndex = await vault.buildIndex(currentRoot)
    }
    return vault.notesByTag(vaultIndex, tag)
  })
  ipcMain.handle('vault:createFromLink', async (_e, ref) => {
    if (!currentRoot) throw new Error('还没有打开笔记库')
    const title = String(ref || '').trim()
    if (!title) throw new Error('链接目标为空')
    const created = vault.createNote(currentRoot, title, `# ${title}\n\n`)
    vaultIndex = null
    return created
  })

  /* --------------------------- 剪贴板 --------------------------- */
  ipcMain.handle('clipboard:readText', () => clipboard.readText())
  ipcMain.handle('clipboard:writeText', (_e, text) => {
    clipboard.writeText(String(text ?? ''))
    return true
  })

  /* ------------------- 图片操作（右键菜单） ------------------- */
  // 复制图片到系统剪贴板：PNG/JPEG 由 nativeImage 直接解码写入；
  // SVG/WebP 等原生解不了的格式返回 unsupported，由渲染进程用 canvas 转 PNG 再调 image:copyPng。
  ipcMain.handle('image:copyFromNote', async (_e, payload) => {
    const res = await readNoteImageBuffer(payload?.notePath, payload?.src)
    if (!res.ok) return res
    try {
      const img = nativeImage.createFromBuffer(res.buffer)
      if (img.isEmpty()) return { ok: false, reason: 'unsupported' }
      clipboard.writeImage(img)
      const size = img.getSize()
      return { ok: true, width: size.width, height: size.height }
    } catch {
      return { ok: false, reason: 'unsupported' }
    }
  })

  ipcMain.handle('image:readDataUrl', async (_e, payload) => {
    const res = await readNoteImageBuffer(payload?.notePath, payload?.src)
    if (!res.ok) throw new Error(imageErrorText(res.reason))
    let mime = ''
    if (res.kind === 'file') mime = IMAGE_MIME[path.extname(res.absPath).toLowerCase()] || ''
    if (!mime) mime = sniffImageMime(res.buffer)
    return {
      dataUrl: `data:${mime || 'application/octet-stream'};base64,${res.buffer.toString('base64')}`,
      size: res.buffer.length,
    }
  })

  ipcMain.handle('image:copyPng', (_e, bytes) => {
    try {
      let buf
      if (Buffer.isBuffer(bytes)) buf = bytes
      else if (bytes instanceof ArrayBuffer) buf = Buffer.from(new Uint8Array(bytes))
      else if (ArrayBuffer.isView(bytes)) buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      else buf = Buffer.from(bytes || [])
      const img = nativeImage.createFromBuffer(buf)
      if (img.isEmpty()) return { ok: false, error: '图片解码失败' }
      clipboard.writeImage(img)
      const size = img.getSize()
      return { ok: true, width: size.width, height: size.height }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  })

  ipcMain.handle('image:saveAs', async (_e, payload) => {
    const res = await readNoteImageBuffer(payload?.notePath, payload?.src)
    if (!res.ok) throw new Error(imageErrorText(res.reason))
    let name = 'image.png'
    if (res.kind === 'file') name = path.basename(res.absPath)
    else if (res.kind === 'remote') {
      try {
        name = decodeURIComponent(new URL(res.url).pathname.split('/').pop() || '') || name
      } catch {
        /* 保持默认文件名 */
      }
    }
    let defaultDir = ''
    try {
      defaultDir = app.getPath('pictures')
      if (!defaultDir || !fs.existsSync(defaultDir)) defaultDir = app.getPath('home')
    } catch {
      defaultDir = app.getPath('home')
    }
    const picked = await dialog.showSaveDialog(win, {
      title: '保存图片',
      defaultPath: path.join(defaultDir || '', name),
    })
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }
    await fsp.writeFile(picked.filePath, res.buffer)
    return { ok: true, path: picked.filePath }
  })

  ipcMain.handle('image:open', async (_e, payload) => {
    const res = await readNoteImageBuffer(payload?.notePath, payload?.src)
    if (!res.ok) throw new Error(imageErrorText(res.reason))
    if (res.kind !== 'file') throw new Error('只能打开笔记库里的本地图片')
    const err = await shell.openPath(res.absPath)
    if (err) throw new Error(err)
    return true
  })

  ipcMain.handle('image:reveal', async (_e, payload) => {
    const res = await readNoteImageBuffer(payload?.notePath, payload?.src)
    if (!res.ok) throw new Error(imageErrorText(res.reason))
    if (res.kind !== 'file') throw new Error('只能定位笔记库里的本地图片')
    shell.showItemInFolder(res.absPath)
    return true
  })

  // 保存位置设置：粘贴 / 插入图片存到哪里（默认笔记同目录 assets/，可改子目录、库根目录或固定目录）
  ipcMain.handle('image:getSaveSettings', async () => {
    const rules = await imageSaveRules()
    return rules.normalizeImageSave(readConfig().imageSave)
  })

  ipcMain.handle('image:setSaveSettings', async (_e, patch) => {
    const rules = await imageSaveRules()
    const base = rules.normalizeImageSave(readConfig().imageSave)
    const raw = patch && typeof patch === 'object' ? patch : {}
    const next = rules.normalizeImageSave({ ...base, ...raw })
    if (next.mode === 'custom' && !rules.isAbsoluteDir(next.customDir)) {
      throw new Error('请选择一个有效的保存目录')
    }
    if (next.mode === 'note-subdir' || next.mode === 'root-dir') {
      const sub = rules.cleanRelDir(raw.subdir ?? base.subdir)
      if (!sub) throw new Error('请填写子文件夹名称，例如 images')
      next.subdir = sub
    }
    writeConfig({ imageSave: next })
    return next
  })

  ipcMain.handle('image:chooseSaveDir', async () => {
    const rules = await imageSaveRules()
    const cfg = rules.normalizeImageSave(readConfig().imageSave)
    const res = await dialog.showOpenDialog(win, {
      title: '选择图片保存文件夹',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: cfg.customDir || currentRoot || undefined,
    })
    if (res.canceled || !res.filePaths.length) return null
    return res.filePaths[0]
  })

  // 粘贴图片（Ctrl+V）：渲染进程把剪贴板图片字节传过来，存进配置目录并返回相对路径
  ipcMain.handle('asset:saveImage', async (_e, payload) => {
    const saved = await saveImageBuffer({
      notePath: payload?.notePath,
      bytes: payload?.bytes,
      mime: payload?.mime,
      name: payload?.name,
    })
    return { rel: saved.rel, name: saved.name }
  })

  // 右键「粘贴」时没有文本：尝试把系统剪贴板里的图片（截图 / 复制的图片）存成文件
  ipcMain.handle('image:pasteFromClipboard', async (_e, notePath) => {
    let img = null
    try {
      img = clipboard.readImage()
    } catch {
      img = null
    }
    if (!img || img.isEmpty()) return null
    const png = img.toPNG()
    if (!png || !png.length) return null
    const saved = await saveImageBuffer({ notePath, bytes: png, mime: 'image/png', name: '' })
    const size = img.getSize()
    return { rel: saved.rel, name: saved.name, width: size.width, height: size.height }
  })

  // 插入图像：选一张图，复制到配置的图片目录，返回相对路径
  ipcMain.handle('asset:pickImage', async (_e, notePath) => {
    if (!currentRoot) throw new Error('还没有打开笔记库')
    const picked = await dialog.showOpenDialog(win, {
      title: '选择要插入的图片',
      properties: ['openFile'],
      filters: [
        { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'] },
      ],
    })
    if (picked.canceled || !picked.filePaths.length) return null
    const srcFile = picked.filePaths[0]
    const rules = await imageSaveRules()
    const { dir, noteRef } = await imageTargetContext(notePath)
    // 选中的文件已经在目标目录里：直接引用，不再复制
    if (path.resolve(path.dirname(srcFile)) === path.resolve(dir)) {
      const ext = path.extname(srcFile)
      return { rel: rules.relativeImagePath(noteRef, srcFile), name: path.basename(srcFile, ext) }
    }
    const saved = await saveImageBuffer({
      notePath,
      bytes: await fsp.readFile(srcFile),
      mime: IMAGE_MIME[path.extname(srcFile).toLowerCase()] || '',
      name: path.basename(srcFile, path.extname(srcFile)),
    })
    return { rel: saved.rel, name: saved.name }
  })
}

/* ------------------------------------------------------------------ */
/* 菜单                                                                */
/* ------------------------------------------------------------------ */
function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

/* 这些配置项变化时重建菜单，让勾选 / 单选 / 当前值跟着界面状态走 */
const MENU_STATE_KEYS = [
  'theme',
  'mode',
  'fontSize',
  'codeZoom',
  'htmlZoom',
  'sidebarOpen',
  'sidebarTab',
  'dockOpen',
  'dockTab',
  'agentPanelOpen',
  'agentEngine',
  'webSearchEngine',
]
let menuRebuildTimer = null
function scheduleMenuRebuild() {
  if (!app.isReady()) return
  if (menuRebuildTimer) return
  menuRebuildTimer = setTimeout(() => {
    menuRebuildTimer = null
    try {
      buildMenu()
    } catch (err) {
      console.error('rebuild menu failed', err)
    }
  }, 60)
}

function showAboutDialog() {
  if (!win || win.isDestroyed()) return
  const info = dsh.availability(app.getAppPath())
  const cfg = readConfig()
  const engineLabel =
    cfg.agentEngine === 'dsh'
      ? `DeepSeek Harness（dsh${info.version ? ` ${info.version}` : ''}）`
      : '内置 Agent'
  dialog.showMessageBox(win, {
    type: 'info',
    title: '关于 AiNotes',
    message: `AiNotes ${app.getVersion()}`,
    detail: [
      '纯本地 Markdown 双模式笔记应用',
      '',
      `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
      `Agent 引擎：${engineLabel}`,
      `配置目录：${app.getPath('userData')}`,
      currentRoot ? `当前笔记库：${currentRoot}` : '当前未打开笔记库',
    ].join('\n'),
    buttons: ['确定'],
    noLink: true,
  })
}

function buildMenu() {
  const cfg = readConfig()
  const template = menu.buildMenuTemplate({
    state: {
      engine: cfg.agentEngine === 'dsh' ? 'dsh' : 'builtin',
      dshVersion: dsh.availability(app.getAppPath()).version,
      mode: cfg.mode,
      fontSize: cfg.fontSize,
      codeZoom: cfg.codeZoom,
      htmlZoom: cfg.htmlZoom,
      sidebarOpen: cfg.sidebarOpen,
      sidebarTab: cfg.sidebarTab,
      dockOpen: cfg.dockOpen,
      dockTab: cfg.dockTab,
      searchEngine: cfg.webSearchEngine,
      theme: cfg.theme,
      hasRoot: Boolean(currentRoot),
    },
    send,
    showAbout: showAboutDialog,
    openPath: () => {
      if (currentRoot) shell.openPath(currentRoot)
    },
    openConfigDir: () => shell.openPath(app.getPath('userData')),
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/* ------------------------------------------------------------------ */
/* 窗口                                                                */
/* ------------------------------------------------------------------ */
function saveWindowBounds() {
  if (!win || win.isDestroyed()) return
  // getNormalBounds 拿的是「还原后」的尺寸，最大化时也不会把屏幕尺寸存进去
  const bounds = win.getNormalBounds()
  writeConfig({
    windowBounds: {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      maximized: win.isMaximized(),
    },
  })
}

function createTray() {
  if (tray) return
  try {
    const iconPath = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png')
    let icon = nativeImage.createFromPath(iconPath)
    if (icon.isEmpty()) icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png'))
    tray = new Tray(icon)
    tray.setToolTip('AiNotes')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '打开 AiNotes', click: showMainWindow },
        { label: '隐藏到托盘', click: hideMainWindow },
        { type: 'separator' },
        {
          label: '退出 AiNotes',
          click: () => {
            isQuitting = true
            app.quit()
          },
        },
      ]),
    )
    // Windows 单击托盘图标即打开主窗口，双击同样处理
    tray.on('click', showMainWindow)
    tray.on('double-click', showMainWindow)
  } catch (err) {
    tray = null
    console.error('create tray failed', err)
  }
}

function showMainWindow() {
  if (!win || win.isDestroyed()) {
    createWindow()
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function hideMainWindow() {
  if (win && !win.isDestroyed()) win.hide()
}

function createWindow() {
  const saved = readConfig().windowBounds
  const displays = screen.getAllDisplays().map((display) => ({ workArea: display.workArea }))
  const restored = restoreWindowBounds(saved, displays)

  win = new BrowserWindow({
    x: restored ? restored.x : undefined,
    y: restored ? restored.y : undefined,
    width: restored ? restored.width : 1280,
    height: restored ? restored.height : 820,
    minWidth: 720,
    minHeight: 480,
    backgroundColor: '#ffffff',
    title: 'AiNotes',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  })

  if (saved && saved.maximized) win.maximize()

  // 内嵌浏览器（WebContentsView）挂在主窗口上，IPC 在内部注册
  browser.setupBrowser(win, send)

  let boundsTimer = null
  const scheduleSave = () => {
    if (boundsTimer) clearTimeout(boundsTimer)
    boundsTimer = setTimeout(saveWindowBounds, 400)
  }
  win.on('resize', scheduleSave)
  win.on('move', scheduleSave)
  win.on('close', (event) => {
    if (boundsTimer) clearTimeout(boundsTimer)
    saveWindowBounds()
    // 关闭窗口不退出应用：隐藏到右下角托盘，托盘点击图标可重新打开
    if (!isQuitting) {
      event.preventDefault()
      win.hide()
    }
  })

  win.once('ready-to-show', () => win.show())

  // 渲染进程崩溃时记录日志并自动重新加载，避免整个界面突然消失
  let crashCount = 0
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[renderer gone]', JSON.stringify(details))
    try {
      fs.appendFileSync(
        path.join(app.getPath('userData'), 'crash.log'),
        `${new Date().toISOString()} ${JSON.stringify(details)}\n`,
      )
    } catch {}
    if (isQuitting || !win || win.isDestroyed() || details.reason === 'clean-exit') return
    if (crashCount >= 5) return
    crashCount += 1
    setTimeout(() => {
      if (!isQuitting && win && !win.isDestroyed()) win.webContents.reload()
    }, 800)
  })

  // 开发期把渲染进程的报错打到终端
  if (process.env.AINOTES_SHOT || process.env.VITE_DEV_SERVER_URL) {
    win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 2) console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`)
    })
  }

  // 开发验证用：强制指定打开的笔记库与文件
  if (process.env.AINOTES_SHOT_FILE) {
    const patch = { lastFile: path.normalize(process.env.AINOTES_SHOT_FILE) }
    if (process.env.AINOTES_SHOT_ROOT) patch.lastWorkspace = path.normalize(process.env.AINOTES_SHOT_ROOT)
    writeConfig(patch)
  }

  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    win.loadURL(devUrl)
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }

  win.on('closed', () => {
    win = null
  })

  // 开发验证用：给一个路径就把界面截图存下来再退出
  if (process.env.AINOTES_SHOT) {
    win.webContents.once('did-finish-load', async () => {
      const delay = Number(process.env.AINOTES_SHOT_DELAY || 2500)
      await new Promise((r) => setTimeout(r, delay))
      if (process.env.AINOTES_SHOT_MENU) {
        send('menu', process.env.AINOTES_SHOT_MENU)
        await new Promise((r) => setTimeout(r, 900))
      }
      // 开发验证用：在渲染进程里跑一段脚本（点按钮、选文字等），跑完再截图
      if (process.env.AINOTES_SHOT_EVAL_FILE) {
        try {
          const code = fs.readFileSync(process.env.AINOTES_SHOT_EVAL_FILE, 'utf8')
          const result = await win.webContents.executeJavaScript(code, true)
          console.log('[eval]', typeof result === 'string' ? result : JSON.stringify(result))
        } catch (err) {
          console.log('[eval failed]', err.message)
        }
      }
      try {
        const img = await win.webContents.capturePage()
        fs.writeFileSync(process.env.AINOTES_SHOT, img.toPNG())
        console.log('screenshot saved:', process.env.AINOTES_SHOT)
      } catch (err) {
        console.error('screenshot failed', err)
      }
      app.quit()
    })
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // 再次从桌面 / 开始菜单启动时，唤起已常驻在托盘的窗口而不是另开一个进程
  app.on('second-instance', () => showMainWindow())

  app.whenReady().then(async () => {
  await vault.init()

  protocol.handle('ainotes', async (request) => {
    try {
      const url = new URL(request.url)
      // HTML 沙箱预览：ainotes://doc/<相对笔记库路径>，相对资源（css/js/图片）按同目录解析
      if (url.host === 'doc') {
        if (!currentRoot) return new Response('Not found', { status: 404 })
        let rel = url.pathname || ''
        try {
          rel = decodeURIComponent(rel)
        } catch {
          /* 保留原值 */
        }
        rel = rel.replace(/^\/+/, '')
        if (!rel) return new Response('Not found', { status: 404 })
        const target = path.resolve(currentRoot, rel)
        if (!isInsideRoot(target)) return new Response('Forbidden', { status: 403 })
        let stat
        try {
          stat = await fsp.stat(target)
        } catch {
          return new Response('Not found', { status: 404 })
        }
        if (!stat.isFile()) return new Response('Not found', { status: 404 })
        if (stat.size > 100 * 1024 * 1024) return new Response('Too large', { status: 413 })
        const data = await fsp.readFile(target)
        const mime = DOC_MIME[path.extname(target).toLowerCase()] || 'application/octet-stream'
        if (mime.startsWith('text/html')) {
          const html = injectDocHelper(data.toString('utf8'))
          return new Response(Buffer.from(html, 'utf8'), {
            status: 200,
            headers: { 'content-type': mime, 'cache-control': 'no-store' },
          })
        }
        return new Response(new Uint8Array(data), {
          status: 200,
          headers: { 'content-type': mime, 'cache-control': 'no-store' },
        })
      }
      const target = url.searchParams.get('p') || ''
      if (!target) return new Response('Not found', { status: 404 })
      if (
        currentRoot &&
        !isInsideRoot(target) &&
        !isInsideCustomImageDir(target) &&
        !isInsideAgentUploads(target)
      ) {
        return new Response('Forbidden', { status: 403 })
      }
      if (!fs.existsSync(target)) return new Response('Not found', { status: 404 })
      return net.fetch(pathToFileURL(target).toString())
    } catch (err) {
      return new Response(`Bad request: ${err.message}`, { status: 400 })
    }
  })

  registerIpc()
  buildMenu()
  createWindow()
  createTray()

  app.on('activate', () => {
    showMainWindow()
  })
})

app.on('window-all-closed', () => {
  stopWatch()
  // 有托盘时保持后台常驻；只有明确退出（托盘菜单 / 菜单栏退出）才结束进程
  if (isQuitting) return
  if (!tray && process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  isQuitting = true
  // 退出时结束 dsh sidecar，避免留下孤儿 node 进程
  const rt = dshRuntime
  dshRuntime = null
  dshRuntimeKey = ''
  if (rt) {
    try {
      rt.kill()
    } catch {}
  }
  stopLocalSearchServer()
})

app.on('will-quit', () => {
  if (tray) {
    try {
      tray.destroy()
    } catch {}
    tray = null
  }
})
}
