const { net } = require('electron')

/* OpenAI 兼容的流式客户端。
   DeepSeek / 通义千问 / Kimi / 硅基流动 / Ollama 都走同一套 /chat/completions 协议，
   换服务只改 baseUrl 和 model，代码不用动。 */

const DEFAULT_BASE_URL = 'https://api.deepseek.com'
const DEFAULT_MODEL = 'deepseek-chat'

/* 生成参数默认值（AI 设置里展示的参考建议也以这些为准） */
const DEFAULT_OPTIONS = {
  temperature: 0.7,
  top_p: 1,
  max_tokens: 0,
  presence_penalty: 0,
  frequency_penalty: 0,
  stop: [],
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/** 归一化生成参数：夹到合法范围、清掉非法值；stop 最多 4 个（字符串按逗号/换行拆分） */
function normalizeOptions(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const stopRaw = Array.isArray(src.stop)
    ? src.stop
    : typeof src.stop === 'string'
      ? src.stop.split(/[\n,，]/)
      : []
  const stop = stopRaw
    .map((item) => String(item).trim())
    .filter(Boolean)
    .slice(0, 4)
  const round2 = (v) => Math.round(v * 100) / 100
  return {
    temperature: round2(clampNumber(src.temperature, 0, 2, DEFAULT_OPTIONS.temperature)),
    top_p: round2(clampNumber(src.top_p, 0, 1, DEFAULT_OPTIONS.top_p)),
    max_tokens: Math.round(clampNumber(src.max_tokens, 0, 200000, DEFAULT_OPTIONS.max_tokens)),
    presence_penalty: round2(
      clampNumber(src.presence_penalty, -2, 2, DEFAULT_OPTIONS.presence_penalty),
    ),
    frequency_penalty: round2(
      clampNumber(src.frequency_penalty, -2, 2, DEFAULT_OPTIONS.frequency_penalty),
    ),
    stop,
  }
}

/** 把生成参数写进请求体：默认值不额外发送，避免个别服务不认这些字段 */
function applyOptions(body, raw) {
  const options = normalizeOptions(raw)
  body.temperature = options.temperature
  if (options.top_p < 1) body.top_p = options.top_p
  if (options.max_tokens > 0) body.max_tokens = options.max_tokens
  if (options.presence_penalty !== 0) body.presence_penalty = options.presence_penalty
  if (options.frequency_penalty !== 0) body.frequency_penalty = options.frequency_penalty
  if (options.stop.length) body.stop = options.stop
  return body
}

function countOf(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * 把不同服务返回的 usage 归一化，并附上本次耗时。
 * 兼容 OpenAI（prompt_tokens_details.cached_tokens / completion_tokens_details.reasoning_tokens）
 * 与 DeepSeek（prompt_cache_hit_tokens / prompt_cache_miss_tokens）。
 * 没有任何 token 信息时返回 null（例如服务不支持 stream_options）。
 */
function normalizeUsage(raw, timings = {}) {
  if (!raw || typeof raw !== 'object') return null
  const promptTokens = countOf(raw.prompt_tokens ?? raw.input_tokens)
  const completionTokens = countOf(raw.completion_tokens ?? raw.output_tokens)
  const totalTokens = countOf(raw.total_tokens) || promptTokens + completionTokens
  if (!promptTokens && !completionTokens && !totalTokens) return null
  const missTokens = countOf(raw.prompt_cache_miss_tokens)
  let cachedTokens = countOf(
    raw.prompt_tokens_details?.cached_tokens ?? raw.prompt_cache_hit_tokens ?? raw.cached_tokens,
  )
  if (!cachedTokens && missTokens && promptTokens) cachedTokens = Math.max(0, promptTokens - missTokens)
  if (promptTokens) cachedTokens = Math.min(cachedTokens, promptTokens)
  const cacheWriteTokens = countOf(
    raw.prompt_tokens_details?.cache_write_tokens ??
      raw.cache_creation_input_tokens ??
      raw.cache_write_tokens,
  )
  const reasoningTokens = countOf(
    raw.completion_tokens_details?.reasoning_tokens ?? raw.reasoning_tokens,
  )
  const durationMs = Math.max(0, Math.round(countOf(timings.durationMs)))
  const ttftMs = Math.min(durationMs, Math.max(0, Math.round(countOf(timings.ttftMs))))
  const genMs = Math.max(0, durationMs - ttftMs)
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    cachedTokens,
    cacheWriteTokens,
    reasoningTokens,
    cacheHitRate: promptTokens > 0 ? Math.round((cachedTokens / promptTokens) * 1000) / 10 : 0,
    durationMs,
    ttftMs,
    tps:
      completionTokens && genMs > 0
        ? Math.round((completionTokens / (genMs / 1000)) * 10) / 10
        : 0,
  }
}

/** 合并多次模型调用的用量（Agent 一轮里可能有多步工具循环） */
function mergeUsage(a, b) {
  if (!a) return b ? { ...b } : null
  if (!b) return { ...a }
  const promptTokens = (a.promptTokens || 0) + (b.promptTokens || 0)
  const completionTokens = (a.completionTokens || 0) + (b.completionTokens || 0)
  const cachedTokens = (a.cachedTokens || 0) + (b.cachedTokens || 0)
  const durationMs = (a.durationMs || 0) + (b.durationMs || 0)
  const ttftMs = a.ttftMs || b.ttftMs || 0
  const genMs = Math.max(0, durationMs - ttftMs)
  return {
    promptTokens,
    completionTokens,
    totalTokens: (a.totalTokens || 0) + (b.totalTokens || 0),
    cachedTokens,
    cacheWriteTokens: (a.cacheWriteTokens || 0) + (b.cacheWriteTokens || 0),
    reasoningTokens: (a.reasoningTokens || 0) + (b.reasoningTokens || 0),
    cacheHitRate: promptTokens > 0 ? Math.round((cachedTokens / promptTokens) * 1000) / 10 : 0,
    durationMs,
    ttftMs,
    tps:
      completionTokens && genMs > 0
        ? Math.round((completionTokens / (genMs / 1000)) * 10) / 10
        : 0,
  }
}

function fetchImpl() {
  // net.fetch 会遵循系统代理设置，比全局 fetch 更适合桌面环境
  if (net && typeof net.fetch === 'function') return net.fetch.bind(net)
  if (typeof fetch === 'function') return fetch
  throw new Error('当前运行环境没有可用的 HTTP 客户端')
}

/** 把用户填的 baseUrl 归一化成完整的 chat/completions 地址 */
function endpointOf(baseUrl) {
  let base = String(baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
  if (!base) base = DEFAULT_BASE_URL
  if (/\/chat\/completions$/i.test(base)) return base
  if (!/\/v\d+(?:beta\d*)?$/i.test(base)) base += '/v1'
  return `${base}/chat/completions`
}

function modelsEndpointOf(baseUrl) {
  let base = String(baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
  if (!base) base = DEFAULT_BASE_URL
  base = base.replace(/\/chat\/completions$/i, '')
  if (!/\/v\d+(?:beta\d*)?$/i.test(base)) base += '/v1'
  return `${base}/models`
}

function authHeaders(apiKey) {
  const headers = { 'Content-Type': 'application/json' }
  const key = String(apiKey || '').trim()
  // Ollama 等本地服务不需要 key，此时不要发空的 Authorization 头
  if (key) headers.Authorization = `Bearer ${key}`
  return headers
}

function errorText(status, body) {
  let detail = ''
  try {
    const parsed = JSON.parse(body)
    detail = parsed?.error?.message || parsed?.message || ''
  } catch {
    detail = String(body || '').slice(0, 300)
  }
  const hint =
    status === 401 || status === 403
      ? '（API Key 无效或无权限）'
      : status === 404
        ? '（接口地址不对，检查 baseUrl 是否需要 /v1）'
        : status === 429
          ? '（请求过于频繁或额度用尽）'
          : ''
  return `HTTP ${status}${hint}${detail ? `：${detail}` : ''}`
}

/**
 * 发起一次流式对话。onDelta 每收到一小段文本就回调一次。
 * 支持 OpenAI 兼容的 function calling：传入 tools 时，流里的 delta.tool_calls 会被按 index
 * 拼成完整的 { id, name, arguments } 列表随结果返回（arguments 可能是分片到达的 JSON 字符串）。
 * 返回 { ok, text, aborted, finishReason, toolCalls }；失败时抛错，由调用方转成界面提示。
 */
async function chatStream({
  baseUrl,
  apiKey,
  model,
  messages,
  options,
  temperature,
  tools,
  toolChoice,
  signal,
  onDelta,
}) {
  const startedAt = Date.now()
  const body = {
    model: model || DEFAULT_MODEL,
    messages,
    stream: true,
    // 让服务在流末尾补一个带 usage 的 chunk；不支持的服务通常会忽略
    stream_options: { include_usage: true },
  }
  const rawOptions = { ...(options && typeof options === 'object' ? options : {}) }
  if (typeof temperature === 'number' && Number.isFinite(temperature)) {
    rawOptions.temperature = temperature
  }
  applyOptions(body, rawOptions)
  if (Array.isArray(tools) && tools.length) {
    body.tools = tools
    if (toolChoice) body.tool_choice = toolChoice
  }

  const res = await fetchImpl()(endpointOf(baseUrl), {
    method: 'POST',
    headers: authHeaders(apiKey),
    body: JSON.stringify(body),
    signal,
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(errorText(res.status, text))
  }
  if (!res.body) throw new Error('服务没有返回可读的响应流')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''
  let finishReason = ''
  let rawUsage = null
  let ttftMs = 0
  const toolMap = new Map()

  const handleToolCalls = (calls) => {
    for (const call of calls) {
      if (!call) continue
      const index = typeof call.index === 'number' ? call.index : 0
      let current = toolMap.get(index)
      if (!current) {
        current = { id: '', type: 'function', name: '', arguments: '' }
        toolMap.set(index, current)
      }
      if (call.id) current.id = call.id
      if (call.type) current.type = call.type
      const fn = call.function || {}
      if (typeof fn.name === 'string' && fn.name) {
        // 少数服务每个分片都重发完整 name，只有确实不同时才当分片拼接
        current.name = current.name && current.name !== fn.name ? current.name + fn.name : fn.name
      }
      if (typeof fn.arguments === 'string') current.arguments += fn.arguments
      else if (fn.arguments && typeof fn.arguments === 'object') {
        current.arguments = JSON.stringify(fn.arguments)
      }
    }
  }

  const collectToolCalls = () =>
    [...toolMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([index, item]) => ({
        id: item.id || `call_${index}`,
        type: 'function',
        name: item.name,
        arguments: item.arguments,
      }))

  const consume = (line) => {
    const trimmed = line.replace(/\r$/, '')
    if (!trimmed || !trimmed.startsWith('data:')) return false
    const payload = trimmed.slice(5).trim()
    if (payload === '[DONE]') return true
    let json
    try {
      json = JSON.parse(payload)
    } catch {
      return false
    }
    if (json.error) throw new Error(json.error.message || '模型返回错误')
    // 末尾的 usage chunk 通常 choices 为空，要先收下来
    if (json.usage) rawUsage = json.usage
    const choice = json.choices && json.choices[0]
    if (!choice) return false
    if (choice.finish_reason) finishReason = choice.finish_reason
    const piece = choice.delta || choice.message || {}
    const delta = piece.content ?? (choice.message && choice.message.content) ?? ''
    if (delta) {
      if (!ttftMs) ttftMs = Date.now() - startedAt
      full += delta
      if (onDelta) onDelta(delta)
    }
    if (Array.isArray(piece.tool_calls)) {
      if (!ttftMs) ttftMs = Date.now() - startedAt
      handleToolCalls(piece.tool_calls)
    }
    return false
  }

  const finish = (ok, aborted) => {
    const durationMs = Date.now() - startedAt
    return {
      ok,
      text: full,
      aborted,
      finishReason,
      toolCalls: collectToolCalls(),
      usage: normalizeUsage(rawUsage, { durationMs, ttftMs: ttftMs || durationMs }),
    }
  }

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 1)
        if (consume(line)) return finish(true, false)
      }
    }
    // 收尾：有些服务最后一行不带换行
    if (buffer.trim()) consume(buffer)
  } catch (err) {
    if (signal && signal.aborted) return finish(false, true)
    throw err
  }

  return finish(true, false)
}

/** 测试连接：列一下模型，失败就把原因带回去 */
async function testConnection({ baseUrl, apiKey }) {
  const res = await fetchImpl()(modelsEndpointOf(baseUrl), {
    method: 'GET',
    headers: authHeaders(apiKey),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(errorText(res.status, text))
  }
  const json = await res.json().catch(() => ({}))
  const models = Array.isArray(json?.data) ? json.data.map((m) => m.id).filter(Boolean) : []
  return { models: models.slice(0, 200) }
}

module.exports = {
  chatStream,
  testConnection,
  endpointOf,
  modelsEndpointOf,
  normalizeOptions,
  applyOptions,
  normalizeUsage,
  mergeUsage,
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  DEFAULT_OPTIONS,
}
