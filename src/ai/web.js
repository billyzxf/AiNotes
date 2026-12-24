/* 内嵌浏览器的纯逻辑：地址栏输入归一化、搜索引擎、网页 AI 提示词与消息构造。
   这些函数不依赖 DOM / Electron，主进程与渲染进程以及自测都能直接用。 */

export const SEARCH_ENGINES = {
  baidu: { label: '百度', query: 'https://www.baidu.com/s?wd=' },
  bing: { label: '必应', query: 'https://www.bing.com/search?q=' },
  google: { label: 'Google', query: 'https://www.google.com/search?q=' },
}

export const DEFAULT_SEARCH_ENGINE = 'baidu'

const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i
const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/.*)?$/i
const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/
const DOMAIN_RE = /^[a-z0-9\u00a1-\uffff-]+(\.[a-z0-9\u00a1-\uffff-]+)+(:\d+)?([/?#].*)?$/i

/**
 * 把地址栏输入变成可访问的 URL：
 * - 已带协议（http/https/file/about 等）原样返回；
 * - localhost / IP 补 http://；
 * - 看起来像域名（含点、无空格）补 https://；
 * - 其他当搜索词，交给所选搜索引擎。
 */
export function normalizeUrl(input, engine = DEFAULT_SEARCH_ENGINE) {
  const raw = String(input || '').trim()
  if (!raw) return ''
  if (URL_SCHEME_RE.test(raw)) {
    // 单独的 "localhost:3000" 会被当成 scheme，单独处理
    if (!/^(https?|file|about|data|chrome|devtools):/i.test(raw) && LOCAL_HOST_RE.test(raw)) {
      return `http://${raw}`
    }
    return raw
  }
  if (/\s/.test(raw)) {
    const spec = SEARCH_ENGINES[engine] || SEARCH_ENGINES[DEFAULT_SEARCH_ENGINE]
    return `${spec.query}${encodeURIComponent(raw)}`
  }
  if (LOCAL_HOST_RE.test(raw) || IPV4_RE.test(raw)) return `http://${raw}`
  if (DOMAIN_RE.test(raw)) return `https://${raw}`
  const spec = SEARCH_ENGINES[engine] || SEARCH_ENGINES[DEFAULT_SEARCH_ENGINE]
  return `${spec.query}${encodeURIComponent(raw)}`
}

/** 地址栏展示用：去掉协议与末尾斜杠，保留路径 */
export function displayUrl(url) {
  const raw = String(url || '').trim()
  if (!raw) return ''
  try {
    const u = new URL(raw)
    const path = `${u.pathname === '/' ? '' : u.pathname}${u.search}${u.hash}`
    return `${u.host}${path}`
  } catch {
    return raw
  }
}

/** 取主机名（去掉 www.），用于会话副标题 */
export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return displayUrl(url)
  }
}

/** 页面标识：忽略 hash 与末尾斜杠，用来把同一页面映射到同一个 AI 会话 */
export function pageKey(url) {
  const raw = String(url || '').trim()
  if (!raw) return ''
  try {
    const u = new URL(raw)
    const path = u.pathname.replace(/\/+$/, '') || '/'
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`
  } catch {
    return raw.replace(/#.*$/, '')
  }
}

export function isWebUrl(url) {
  return /^https?:\/\//i.test(String(url || '').trim())
}

/* ------------------------------------------------------------------ */
/* 网页阅读助手（与 PDF 助手同一套引导式设计）                          */
/* ------------------------------------------------------------------ */

export const WEB_AI_MODES = {
  explain: {
    label: '解释',
    hint: '讲清选中的这段内容在说什么、关键概念是什么',
    defaultQuestion: '请解释我在网页上选中的这段内容。',
    rule: `任务：解释用户在网页上选中的这段内容。
要求：
1. 先用 1-2 句话说明它在讲什么、解决什么问题；
2. 再拆开解释关键概念、符号、公式或推理步骤，公式用 LaTeX（$...$ 或 $$...$$）；
3. 必要时结合网页上下文说明它的作用；
4. 不要整段复述原文，简洁清晰。`,
  },
  translate: {
    label: '翻译',
    hint: '把选中的网页内容翻译成中文（中文则译成英文）',
    defaultQuestion: '请翻译我在网页上选中的这段内容。',
    rule: `任务：翻译用户在网页上选中的内容。原文是英文就译成简体中文，原文是中文就译成英文。
要求：
1. 只输出译文，不要加解释或客套；
2. 保留公式、符号、引用编号和段落结构，公式原样保留；
3. 专业术语首次出现时用「中文（English）」标注，之后只用中文。`,
  },
  guide: {
    label: '引导',
    hint: '苏格拉底式提问，一步步引导你自己读懂，不直接给答案',
    defaultQuestion: '请一步步引导我读懂网页上选中的这段内容，先别直接告诉我答案。',
    rule: `任务：用苏格拉底式引导，一步步帮用户自己读懂这段内容。
严格规则（必须遵守）：
1. 绝对不要直接给出完整答案、最终结论、整段翻译或完整推导过程；
2. 先判断这段内容的核心难点，在内部把理解路径拆成 2-4 个小步骤，但不要把完整推导写出来；
3. 第一次回复只用一句话说明大致路线，然后只提出第一个具体、可回答的小问题，或给一个最小的提示；
4. 之后每轮只推进一步：等用户回答后，再根据回答决定下一步问什么；
5. 用户答错时，指出他卡在哪一步，并给一个更小的提示或反问，不要直接说出正确答案；
6. 用户说「还是不懂」时，把当前步骤再拆细，或换一个更具体的例子；
7. 语气像耐心的导师，每次回复保持简短（通常 2-5 句），结尾留下一个问题让用户继续。`,
  },
  summarize: {
    label: '总结本页',
    hint: '用要点总结当前网页的主要内容',
    defaultQuestion: '请总结这个网页的主要内容。',
    rule: `任务：总结当前网页的主要内容。
要求：
1. 先用 1-2 句话概括网页主题；
2. 再用 3-6 条要点列出核心信息（观点、数据、步骤或结论）；
3. 如有重要结论或可执行建议，单独点出来；
4. 只依据提供的网页正文，不编造正文里没有的内容。`,
  },
}

export const WEB_AI_MODE_KEYS = Object.keys(WEB_AI_MODES)

const MAX_PAGE_CHARS = 6000
const MAX_SELECTION_CHARS = 4000

/** 网页正文太长时，优先截取选中内容附近的窗口 */
export function clipWebText(pageText, selection, limit = MAX_PAGE_CHARS) {
  const text = String(pageText || '').replace(/\s+/g, ' ').trim()
  if (text.length <= limit) return text
  const needle = String(selection || '').replace(/\s+/g, ' ').trim().slice(0, 80)
  const index = needle ? text.indexOf(needle) : -1
  if (index < 0) return `${text.slice(0, limit)}…`
  const half = Math.floor(limit / 2)
  const start = Math.max(0, index - half)
  const end = Math.min(text.length, start + limit)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

function baseSystem({ pageTitle, pageUrl }) {
  const name = pageTitle ? `《${pageTitle}》` : '一个网页'
  const urlLine = pageUrl ? `\n网页地址：${pageUrl}` : ''
  return `你是 AiNotes 的网页阅读助手，正在帮助用户阅读${name}。${urlLine}

通用要求：
1. 用 Markdown 输出，数学公式用 LaTeX（行内 $...$，独立公式 $$...$$）；
2. 以用户选中的内容和提供的网页正文为主要依据；正文没有的信息要明确说明是补充背景或推测，不要编造；
3. 引用网页内容时尽量贴合原文表述，不要虚构数据或链接；
4. 简洁清晰，不要客套话；解释概念时优先用直观语言。`
}

/**
 * 构造一次网页 AI 对话的消息体。
 * mode: explain / translate / guide / summarize / chat（默认 chat，自由提问）
 * history: [{ role, content }]，只取最近 8 条
 */
export function buildWebMessages({
  mode = 'chat',
  question,
  selection,
  pageText,
  pageUrl,
  pageTitle,
  history = [],
}) {
  const spec = WEB_AI_MODES[mode]
  const system = spec
    ? `${baseSystem({ pageTitle, pageUrl })}\n\n${spec.rule}`
    : `${baseSystem({ pageTitle, pageUrl })}

任务：回答用户关于这个网页的问题。
要求：
1. 优先依据提供的网页正文与选中内容作答；
2. 问题涉及概念、公式、步骤时，把关键点讲清楚；
3. 不确定的地方明确说不确定。`

  const messages = [{ role: 'system', content: system }]
  for (const item of (Array.isArray(history) ? history : []).slice(-8)) {
    if (item && (item.role === 'user' || item.role === 'assistant') && item.content) {
      messages.push({ role: item.role, content: String(item.content) })
    }
  }

  const selected = String(selection || '').trim().slice(0, MAX_SELECTION_CHARS)
  const page = clipWebText(pageText, selected)
  const ask = String(question || '').trim() || spec?.defaultQuestion || '请帮我理解这个网页。'
  const parts = []
  if (pageTitle || pageUrl) {
    parts.push(`【网页信息】\n标题：${pageTitle || '（未知）'}\n地址：${pageUrl || '（未知）'}`)
  }
  if (page) parts.push(`【网页正文节选】\n${page}`)
  parts.push(`【选中的内容】\n${selected || '（没有选中文字）'}`)
  parts.push(`【用户请求】\n${ask}`)
  messages.push({ role: 'user', content: parts.join('\n\n') })
  return messages
}

/** 面板里展示给用户的那条消息的标签 */
export function webUserLabel(mode, question, selection) {
  const spec = WEB_AI_MODES[mode]
  if (spec) {
    const snippet = String(selection || '').replace(/\s+/g, ' ').trim().slice(0, 36)
    if (mode === 'summarize') return spec.label
    return snippet ? `${spec.label}：${snippet}${snippet.length >= 36 ? '…' : ''}` : spec.label
  }
  return String(question || '提问').slice(0, 80)
}
