/**
 * 本地联网搜索服务（dsh 的 web_search 后端）
 *
 * 背景：dsh 的 web_search 通过 DeepSeek 服务端搜索（Anthropic Messages 的
 * web_search_20250305 服务端工具）实现，第三方网关大多不支持，会直接失败。
 * 这里的做法是在主进程内起一个只监听 127.0.0.1 的轻量 HTTP 服务，
 * 伪装成 dsh 期望的 Messages 接口：收到搜索请求后实际去抓 Bing 的搜索结果，
 * 再按 dsh 能解析的 `web_search_tool_result` 结构返回。
 *
 * - 不需要额外常驻进程：HTTP 服务就在 AiNotes 主进程里，随应用启动/退出；
 * - 不依赖任何第三方搜索 API Key；
 * - 结果仅用于给模型提供来源链接与摘要，网页正文仍由 dsh 的 web_fetch 抓取。
 */

const http = require('http')

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const DEFAULT_LIMIT = 8
const MAX_QUERY_CHARS = 400
const MAX_BODY_BYTES = 512 * 1024

/** 解码 XML / HTML 实体（Bing RSS 的标题与摘要里会有） */
function decodeEntities(text) {
  return String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
}

/** 去掉标签、脚本、样式并压缩空白 */
function stripHtml(text) {
  return decodeEntities(String(text || ''))
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function clipText(text, max = 360) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

function normalizeUrl(raw) {
  let url = decodeEntities(String(raw || '').trim())
  if (!url) return ''
  // Bing HTML 偶发包一层 /ck/a 跳转：尽量解出 u=a1<base64> 里的真实地址
  if (/bing\.com\/ck\/a/i.test(url)) {
    try {
      const u = new URL(url)
      const enc = u.searchParams.get('u') || ''
      if (enc.startsWith('a1')) {
        const decoded = Buffer.from(enc.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
        if (/^https?:\/\//i.test(decoded)) url = decoded
      }
    } catch {
      /* 保留原地址 */
    }
  }
  if (!/^https?:\/\//i.test(url)) return ''
  // 过滤搜索引擎站内链接（结果页 / 跳转页 / 登录页）与广告跳转
  try {
    const u = new URL(url)
    if (/(^|\.)bing\.com$/i.test(u.hostname) && /^\/(search|ck\/a|account)/i.test(u.pathname)) return ''
    if (/(^|\.)duckduckgo\.com$/i.test(u.hostname)) return ''
  } catch {
    return ''
  }
  return url
}

function dedupeSources(list, limit = DEFAULT_LIMIT) {
  const seen = new Set()
  const out = []
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || !item.url) continue
    const key = item.url.replace(/#.*$/, '')
    if (seen.has(key)) continue
    seen.add(key)
    const source = { url: item.url }
    const title = clipText(item.title, 160)
    if (title) source.title = title
    const snippet = clipText(item.snippet)
    if (snippet) source.snippet = snippet
    if (item.publishedAt) source.publishedAt = clipText(item.publishedAt, 80)
    out.push(source)
    if (out.length >= limit) break
  }
  return out
}

/** 解析 Bing RSS（format=rss）的 XML：<item><title/><link/><description/><pubDate/></item> */
function parseBingRss(xml) {
  const items = []
  const re = /<item\b[^>]*>([\s\S]*?)<\/item>/gi
  let match
  while ((match = re.exec(String(xml || '')))) {
    const block = match[1]
    const pick = (tag) => {
      const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'))
      return m ? m[1] : ''
    }
    const url = normalizeUrl(pick('link'))
    if (!url) continue
    const title = stripHtml(pick('title'))
    const snippet = stripHtml(pick('description'))
    const pub = stripHtml(pick('pubDate'))
    items.push({
      url,
      title: title || url,
      ...(snippet ? { snippet } : {}),
      ...(pub ? { publishedAt: pub } : {}),
    })
  }
  return dedupeSources(items, 20)
}

/** 解析 Bing HTML 搜索结果页：每个 class="b_algo" 块里取 h2 > a 与摘要 p */
function parseBingHtml(html) {
  const text = String(html || '')
  const chunks = text.split(/class="b_algo(?:\s[^"]*)?"/i).slice(1)
  const items = []
  for (const chunk of chunks) {
    const head = chunk.match(/<h2[^>]*>[\s\S]*?<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
    if (!head) continue
    const url = normalizeUrl(head[1])
    if (!url) continue
    const title = stripHtml(head[2])
    let snippet = ''
    const p = chunk.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)
    if (p) snippet = stripHtml(p[1])
    if (!snippet) {
      const cap = chunk.match(/class="b_caption[^"]*"[^>]*>([\s\S]*?)<\/div>/i)
      if (cap) snippet = stripHtml(cap[1])
    }
    items.push({
      url,
      title: title || url,
      ...(snippet ? { snippet } : {}),
    })
  }
  return dedupeSources(items, 20)
}

/** 解析 DuckDuckGo lite 页面（备选，部分网络环境不可达） */
function parseDdgLite(html) {
  const text = String(html || '')
  const items = []
  const re = /<a\b[^>]*class="result-link"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  let match
  const links = []
  while ((match = re.exec(text))) {
    let href = decodeEntities(match[1])
    // DDG lite 的结果链接形如 //duckduckgo.com/l/?uddg=<encodeURIComponent(url)>
    try {
      const parsed = new URL(href, 'https://duckduckgo.com')
      const target = parsed.searchParams.get('uddg')
      if (target) href = target
    } catch {
      /* 保留原值 */
    }
    const url = normalizeUrl(href)
    if (!url) continue
    links.push({ url, title: stripHtml(match[2]) })
  }
  for (const link of links) {
    items.push({ url: link.url, title: link.title || link.url })
  }
  return dedupeSources(items, 20)
}

async function fetchWithTimeout(url, { timeoutMs = 10000, headers = {}, signal } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'user-agent': BROWSER_UA,
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
        ...headers,
      },
      signal: controller.signal,
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.text()
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)
  }
}

/**
 * 实际搜索：Bing RSS → Bing HTML → DuckDuckGo lite，逐个兜底。
 * 返回 [{ url, title, snippet, publishedAt? }]
 */
async function searchWeb(query, { limit = DEFAULT_LIMIT, timeoutMs = 9000, signal, log = () => {} } = {}) {
  const q = String(query || '').trim().slice(0, MAX_QUERY_CHARS)
  if (!q) return []
  const encoded = encodeURIComponent(q)

  try {
    const xml = await fetchWithTimeout(`https://www.bing.com/search?format=rss&q=${encoded}&count=${limit}`, {
      timeoutMs,
      headers: { accept: 'application/rss+xml,application/xml,text/xml,*/*' },
      signal,
    })
    const list = parseBingRss(xml)
    if (list.length) return list.slice(0, limit)
    log('bing rss empty', q)
  } catch (err) {
    log('bing rss failed', err?.message || String(err))
  }

  try {
    const html = await fetchWithTimeout(`https://cn.bing.com/search?q=${encoded}&count=${limit}`, {
      timeoutMs,
      headers: { accept: 'text/html,application/xhtml+xml' },
      signal,
    })
    const list = parseBingHtml(html)
    if (list.length) return list.slice(0, limit)
    log('bing html empty', q)
  } catch (err) {
    log('bing html failed', err?.message || String(err))
  }

  try {
    const html = await fetchWithTimeout(`https://lite.duckduckgo.com/lite/?q=${encoded}`, {
      timeoutMs,
      headers: { accept: 'text/html,application/xhtml+xml' },
      signal,
    })
    const list = parseDdgLite(html)
    if (list.length) return list.slice(0, limit)
  } catch (err) {
    log('ddg failed', err?.message || String(err))
  }

  return []
}

/** 从 dsh 发出的 Messages 请求体里取出查询词 */
function extractSearchQuery(body) {
  const content = body?.messages?.[0]?.content
  let full = ''
  if (Array.isArray(content)) {
    full = content
      .map((block) => (block && typeof block === 'object' ? block.text || '' : String(block || '')))
      .filter(Boolean)
      .join('\n')
  } else if (typeof content === 'string') {
    full = content
  }
  const m = full.match(/Perform a web search for the query:\s*([\s\S]+)$/i)
  const q = (m ? m[1] : full).replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_CHARS)
  return q
}

/** 构造 dsh 的 mapAnthropicResponse 能解析的 Messages 响应（web_search_tool_result 块） */
function buildAnthropicSearchResponse(query, sources) {
  const list = Array.isArray(sources) ? sources : []
  return {
    id: `msg_local_search_${Date.now().toString(36)}`,
    type: 'message',
    role: 'assistant',
    model: 'local-search',
    content: [
      {
        type: 'web_search_tool_result',
        tool_use_id: `srvtoolu_local_${Date.now().toString(36)}`,
        content: list
          .filter((item) => item && item.url)
          .map((item) => ({
            type: 'web_search_result',
            url: item.url,
            title: item.title || item.url,
            ...(item.snippet ? { snippet: item.snippet } : {}),
            ...(item.publishedAt ? { page_age: item.publishedAt } : {}),
          })),
      },
    ],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  }
}

/**
 * 启动本地搜索 HTTP 服务。
 * @param {object} [opts]
 * @param {(query:string, ctx:{signal:AbortSignal, limit:number}) => Promise<Array>} [opts.search] 搜索实现（测试可注入）
 * @param {(msg:string, detail?:any) => void} [opts.log]
 * @returns {Promise<{ url:string, port:number, server:import('http').Server, close:()=>Promise<void> }>}
 */
function createLocalSearchServer({ search = searchWeb, log = () => {} } = {}) {
  const cache = new Map() // query → { at, sources }
  const CACHE_TTL = 10 * 60 * 1000
  const cacheGet = (q) => {
    const key = q.toLowerCase()
    const entry = cache.get(key)
    if (!entry) return null
    if (Date.now() - entry.at > CACHE_TTL) {
      cache.delete(key)
      return null
    }
    return entry.sources
  }
  const cacheSet = (q, sources) => {
    if (cache.size > 200) cache.clear()
    cache.set(q.toLowerCase(), { at: Date.now(), sources })
  }

  const handleSearch = async (req, res, rawBody) => {
    let body
    try {
      body = JSON.parse(rawBody || '{}')
    } catch {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'invalid JSON body' } }))
      return
    }
    const query = extractSearchQuery(body)
    if (!query) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'missing search query' } }))
      return
    }
    try {
      let sources = cacheGet(query)
      if (!sources) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 28000)
        // 只有客户端提前断开（响应还没写完就关闭）才取消搜索；
        // 不能监听 req 的 close——请求体读完后它就会触发，导致搜索被立刻中断
        res.on('close', () => {
          if (!res.writableEnded) controller.abort()
        })
        try {
          sources = await search(query, { signal: controller.signal, limit: DEFAULT_LIMIT })
        } finally {
          clearTimeout(timer)
        }
        sources = Array.isArray(sources) ? sources : []
        if (sources.length) cacheSet(query, sources)
      }
      log('search ok', query, sources.length)
      const payload = buildAnthropicSearchResponse(query, sources)
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(payload))
    } catch (err) {
      const message = `本地搜索失败：${err?.message || String(err)}`
      log('search error', query, message)
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message } }))
    }
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, service: 'ainotes-local-search' }))
      return
    }
    if (req.method === 'POST' && /\/messages\/?$/i.test(url.pathname)) {
      const chunks = []
      let size = 0
      let tooLarge = false
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > MAX_BODY_BYTES) {
          tooLarge = true
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (tooLarge) {
          res.writeHead(413, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ type: 'error', error: { message: 'request body too large' } }))
          return
        }
        handleSearch(req, res, Buffer.concat(chunks).toString('utf8'))
      })
      return
    }
    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ type: 'error', error: { message: 'not found' } }))
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      if (!port) {
        reject(new Error('local search server failed to bind a port'))
        return
      }
      resolve({
        url: `http://127.0.0.1:${port}/v1`,
        port,
        server,
        close: () =>
          new Promise((done) => {
            try {
              server.close(() => done())
            } catch {
              done()
            }
          }),
      })
    })
  })
}

module.exports = {
  BROWSER_UA,
  DEFAULT_LIMIT,
  decodeEntities,
  stripHtml,
  clipText,
  normalizeUrl,
  dedupeSources,
  parseBingRss,
  parseBingHtml,
  parseDdgLite,
  searchWeb,
  extractSearchQuery,
  buildAnthropicSearchResponse,
  createLocalSearchServer,
}
