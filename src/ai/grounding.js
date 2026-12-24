/* 伴读的「原文定位」工具。
   移植自 DeepTutor deeptutor/reading/_grounding.py（Apache-2.0）。

   它解决三件事：
   1. 选区在全文里的位置（容忍模型/编辑器带来的空白差异）
   2. 只截选区周围一小段上下文发给模型，而不是整篇笔记
   3. 判断「模型引用的这句话，原文里真的有吗」 */

export const MAX_GROUNDING_CONTEXT_CHARS = 6000

/** 折叠空白，同时为每个输出字符记下它在原文里的下标 */
export function normalizedWithMap(value) {
  const normalized = []
  const sourcePositions = []
  const source = String(value ?? '')
  for (let index = 0; index < source.length; index++) {
    const character = source[index]
    if (/\s/.test(character)) {
      if (normalized.length && normalized[normalized.length - 1] !== ' ') {
        normalized.push(' ')
        sourcePositions.push(index)
      }
      continue
    }
    normalized.push(character)
    sourcePositions.push(index)
  }
  if (normalized.length && normalized[normalized.length - 1] === ' ') {
    normalized.pop()
    sourcePositions.pop()
  }
  return { text: normalized.join(''), positions: sourcePositions }
}

/** 在 text 里找 selection 的位置；先精确匹配，再退到折叠空白后匹配。找不到返回 null */
export function selectionRange(text, selection) {
  const source = String(text ?? '')
  const needle = String(selection ?? '')
  if (!needle) return null

  const exact = source.indexOf(needle)
  if (exact >= 0) return [exact, exact + needle.length]

  const normalizedText = normalizedWithMap(source)
  const normalizedSelection = normalizedWithMap(needle).text
  if (!normalizedSelection) return null
  const found = normalizedText.text.indexOf(normalizedSelection)
  if (found < 0 || found + normalizedSelection.length > normalizedText.positions.length) return null
  const start = normalizedText.positions[found]
  const end = normalizedText.positions[found + normalizedSelection.length - 1] + 1
  return [start, end]
}

const LINE_NUMBER_RE = /^[ \t]*\d{1,4}[ \t]*$/gm
const SPACING_RE = /[\s\-\u00ad\u2010\u2011]+/g

/**
 * 「这句话真是原文说的吗」的比较形式。
 * 校样和法条会在页边编号，抽取时把每行编号单独放一行（"fall short in\n3\ndelivering"），
 * 模型引用时会丢掉编号，还会把被换行拆开的词用连字符接回去（"DeepTu-\n4\ntor"）。
 * 这些都不是文意差异，所以比较前先丢掉纯数字行、空白和连字符。
 */
export function evidenceKey(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(LINE_NUMBER_RE, ' ')
    .replace(SPACING_RE, '')
}

/** 以选区为中心截一段有上限的上下文；选区定位不到就退回开头 */
export function groundingContext(text, selection, maxChars = MAX_GROUNDING_CONTEXT_CHARS) {
  const source = String(text ?? '')
  if (maxChars <= 0) return ''
  const bounds = selection ? selectionRange(source, selection) : null
  if (!bounds || source.length <= maxChars) return source.slice(0, maxChars)
  const [start, end] = bounds
  const midpoint = Math.floor((start + end) / 2)
  let windowStart = Math.max(0, midpoint - Math.floor(maxChars / 2))
  const windowEnd = Math.min(source.length, windowStart + maxChars)
  windowStart = Math.max(0, windowEnd - maxChars)
  return source.slice(windowStart, windowEnd)
}

/** 所有「有依据的伴读」共用的 user 消息体 */
export function groundedPrompt({ selection, text, question }) {
  const payload = {
    selection: selection || '',
    surrounding_context: groundingContext(text, selection),
  }
  if (question) payload.question = question
  return JSON.stringify(payload, null, 2)
}

/** 抽出模型回复里的引文：引用块和中文书名号式的引号 */
export function extractQuotes(markdown) {
  const source = String(markdown ?? '')
  const quotes = []

  const blockRe = /(?:^|\n)(?:>[ \t]?.*(?:\n>[ \t]?.*)*)/g
  let match
  while ((match = blockRe.exec(source))) {
    const body = match[0]
      .split('\n')
      .map((line) => line.replace(/^>[ \t]?/, ''))
      .join('\n')
      .trim()
    if (body) quotes.push(body)
  }

  const inlineRe = /[「“]([^「」“”\n]{4,})[」”]/g
  while ((match = inlineRe.exec(source))) {
    const body = match[1].trim()
    if (body) quotes.push(body)
  }

  return [...new Set(quotes)]
}

/** 这句引文在原文里找得到吗 */
export function verifyQuote(text, quote) {
  const key = evidenceKey(quote)
  if (!key) return true
  return evidenceKey(text).includes(key)
}

/** 逐条核对引文，返回 [{ quote, ok }] */
export function verifyQuotes(text, markdown) {
  return extractQuotes(markdown).map((quote) => ({ quote, ok: verifyQuote(text, quote) }))
}
