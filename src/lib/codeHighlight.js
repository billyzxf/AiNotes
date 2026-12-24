import hljs from 'highlight.js/lib/common'

/**
 * 代码块语法高亮：用 highlight.js（common 语言集：Python / Bash / JS / TS / C / C++ /
 * Java / Go / Rust / SQL / JSON / YAML / Markdown / HTML(XML) / CSS 等 37 种常用语言）。
 *
 * 不直接吐 HTML 给编辑器：编辑器里的代码块是活文本（可编辑），所以这里把高亮结果
 * 拆成「字符区间 + 调色桶」的 span 列表，由 typora.js 转成 CodeMirror 的 mark 装饰。
 * AI 回复里的代码块用 highlightToHtml() 直接生成 HTML 片段（同样先转义再拼，安全）。
 */

/* hljs 的 token 类名 → 调色桶（对应 Typora GitHub 浅色主题的几组颜色，见 typoraTheme） */
const BUCKET_BY_TOKEN = {
  keyword: 'kw',
  doctag: 'kw',
  type: 'kw',
  'template-tag': 'kw',
  'template-variable': 'kw',
  'variable.language_': 'kw',
  title: 'fn',
  section: 'fn',
  attr: 'const',
  attribute: 'const',
  literal: 'const',
  meta: 'const',
  number: 'const',
  operator: 'const',
  variable: 'const',
  property: 'const',
  'selector-attr': 'const',
  'selector-class': 'const',
  'selector-id': 'const',
  regexp: 'str',
  string: 'str',
  link: 'str',
  'char.escape_': 'str',
  built_in: 'builtin',
  symbol: 'builtin',
  bullet: 'builtin',
  comment: 'comment',
  code: 'comment',
  formula: 'comment',
  quote: 'comment',
  name: 'tag',
  'selector-tag': 'tag',
  'selector-pseudo': 'tag',
  tag: 'tag',
  addition: 'add',
  deletion: 'del',
  emphasis: 'em',
  strong: 'strong',
}

const PLAIN_LANGS = new Set(['text', 'txt', 'plain', 'plaintext', 'none'])

/** 某些语言在 hljs 里没有内置别名，补几条最常写的 */
const EXTRA_ALIASES = {
  py: 'python',
  py3: 'python',
  python3: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  shellscript: 'bash',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  node: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  yml: 'yaml',
  md: 'markdown',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  h: 'cpp',
  cs: 'csharp',
  golang: 'go',
  rs: 'rust',
  rb: 'ruby',
  kt: 'kotlin',
  html: 'xml',
  htm: 'xml',
  svg: 'xml',
  vue: 'xml',
  jsonc: 'json',
  json5: 'json',
  dockerfile: 'dockerfile',
  makefile: 'makefile',
  ps1: 'powershell',
  pwsh: 'powershell',
  bat: 'dos',
  cmd: 'dos',
}

/** 把代码块围栏上的语言标识（```python、```py、```{.js}）规整成 hljs 认识的名字；不认识返回 '' */
export function resolveLang(info) {
  const raw = String(info || '')
    .trim()
    .split(/[\s,]+/)[0]
    .replace(/^\{?\.?/, '')
    .replace(/\}$/, '')
    .toLowerCase()
  if (!raw || PLAIN_LANGS.has(raw)) return ''
  const name = EXTRA_ALIASES[raw] || raw
  try {
    return hljs.getLanguage(name) ? name : ''
  } catch {
    return ''
  }
}

const ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
  '&#39;': "'",
  '&nbsp;': '\u00a0',
}

function decodeEntities(text) {
  return text.replace(/&(?:amp|lt|gt|quot|#x27|#39|nbsp);/g, (m) => ENTITIES[m] || m)
}

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
}

function bucketOf(classes) {
  for (let i = classes.length - 1; i >= 0; i--) {
    const cls = classes[i]
    if (!cls.startsWith('hljs-')) continue
    const token = cls.slice(5)
    if (BUCKET_BY_TOKEN[token]) return BUCKET_BY_TOKEN[token]
  }
  return ''
}

/**
 * 把 hljs 产出的 HTML（只有 <span class="hljs-*"> 和转义实体）摊平成
 * [{ from, to, bucket }]，偏移对应原始 code；对不上就返回空数组（宁可不染色）。
 */
function flatten(html, codeLength) {
  const spans = []
  const stack = []
  let pos = 0
  let i = 0

  const emit = (text) => {
    if (!text) return
    if (pos + text.length > codeLength) {
      pos = -1
      return
    }
    let bucket = ''
    for (let k = stack.length - 1; k >= 0; k--) {
      const b = bucketOf(stack[k])
      if (b) {
        bucket = b
        break
      }
    }
    if (bucket) {
      const last = spans[spans.length - 1]
      if (last && last.bucket === bucket && last.to === pos) last.to += text.length
      else spans.push({ from: pos, to: pos + text.length, bucket })
    }
    pos += text.length
  }

  while (i < html.length) {
    const lt = html.indexOf('<', i)
    if (lt === -1) {
      emit(decodeEntities(html.slice(i)))
      break
    }
    if (lt > i) emit(decodeEntities(html.slice(i, lt)))
    const gt = html.indexOf('>', lt)
    if (gt === -1) {
      emit(decodeEntities(html.slice(lt)))
      break
    }
    const tag = html.slice(lt + 1, gt)
    if (tag.startsWith('/')) {
      stack.pop()
    } else if (tag.startsWith('span')) {
      const m = /class="([^"]*)"/.exec(tag)
      stack.push(m ? m[1].split(/\s+/).filter(Boolean) : [])
    }
    i = gt + 1
  }

  if (pos !== codeLength) return []
  return spans
}

const cache = new Map()
const CACHE_MAX = 80

function cached(key, make) {
  if (cache.has(key)) {
    const value = cache.get(key)
    // 简单 LRU：命中的挪到末尾
    cache.delete(key)
    cache.set(key, value)
    return value
  }
  const value = make()
  cache.set(key, value)
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value)
  return value
}

/** 高亮代码，返回非重叠的 [{ from, to, bucket }]（偏移是 JS 字符偏移） */
export function tokenizeCode(code, lang) {
  if (!code || !lang) return []
  const name = resolveLang(lang)
  if (!name) return []
  if (code.length > 60000) return []
  return cached(`${name}\u0000${code}`, () => {
    let html
    try {
      html = hljs.highlight(code, { language: name, ignoreIllegals: true }).value
    } catch {
      return []
    }
    return flatten(html, code.length)
  })
}

/** 给 AI 回复等只读场景用：输出带 cm-hl-* 类名的安全 HTML 片段 */
export function highlightToHtml(code, lang) {
  const spans = tokenizeCode(code, lang)
  if (!spans.length) return ''
  let out = ''
  let cursor = 0
  for (const span of spans) {
    if (span.from > cursor) out += escapeHtml(code.slice(cursor, span.from))
    out += `<span class="cm-hl cm-hl-${span.bucket}">${escapeHtml(code.slice(span.from, span.to))}</span>`
    cursor = span.to
  }
  if (cursor < code.length) out += escapeHtml(code.slice(cursor))
  return out
}

/** 测试用：清缓存 */
export function clearHighlightCache() {
  cache.clear()
}
