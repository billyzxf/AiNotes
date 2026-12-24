import hljs from 'highlight.js/lib/common'

/**
 * 代码块语法高亮：用 highlight.js（common 语言集：Python / Bash / JS / TS / C / C++ /
 * Java / Go / Rust / SQL / JSON / YAML / Markdown / HTML(XML) / CSS 等 36 种常用语言）。
 * 额外注册了两个 Godot 语言：gdscript（.gd）与 tscn（.tscn / .tres，INI 风格场景文本），共 38 种。
 *
 * 不直接吐 HTML 给编辑器：编辑器里的代码块是活文本（可编辑），所以这里把高亮结果
 * 拆成「字符区间 + 调色桶」的 span 列表，由 typora.js / cm.js 转成 CodeMirror 的 mark 装饰。
 * AI 回复里的代码块用 highlightToHtml() 直接生成 HTML 片段（同样先转义再拼，安全）。
 *
 * 调色桶与具体颜色分开：桶名定义在这里，颜色是 styles.css 里的 --hl-* CSS 变量
 * （默认「素白」主题对齐 VS Code Light+：关键字蓝、类名青、函数棕黄、字符串红棕、注释绿），
 * 切换主题时颜色跟着主题变量走，不用改任何高亮逻辑。
 */

/* hljs 的 token 类名 → 调色桶（对应 styles.css 里的 --hl-* 变量） */
const BUCKET_BY_TOKEN = {
  keyword: 'kw',
  control: 'control',
  doctag: 'kw',
  'template-tag': 'kw',
  'template-variable': 'kw',
  type: 'type',
  title: 'fn',
  section: 'attr',
  attr: 'attr',
  attribute: 'attr',
  literal: 'kw',
  meta: 'meta',
  number: 'const',
  operator: 'op',
  variable: 'var',
  property: 'var',
  params: 'var',
  'variable.language_': 'var',
  'selector-attr': 'attr',
  'selector-class': 'type',
  'selector-id': 'fn',
  regexp: 'str',
  string: 'str',
  link: 'str',
  'char.escape_': 'str',
  built_in: 'builtin',
  symbol: 'const',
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

/* 控制流关键字（if / for / return / in …）单独走紫色桶，和 VS Code Light+ 一致 */
const CONTROL_RE =
  /^(?:if|elif|else|for|while|match|when|break|continue|pass|return|try|except|finally|raise|with|yield|await|defer|in|is|as|not|and|or|do|then|fi|done|esac|case|switch|default|loop|until|unless|throw|catch|select|foreach)$/

const PLAIN_LANGS = new Set(['text', 'txt', 'plain', 'plaintext', 'none'])

/* ------------------------------------------------------------------ */
/* Godot 语言定义（highlight.js common 里没有 gdscript / tscn）          */
/* ------------------------------------------------------------------ */
function gdscript(hljs) {
  const TYPES =
    /\b(?:bool|int|float|String|StringName|Vector2|Vector2i|Vector3|Vector3i|Vector4|Vector4i|Rect2|Rect2i|Transform2D|Transform3D|Plane|Quaternion|AABB|Basis|Projection|Color|NodePath|RID|Object|Callable|Signal|Dictionary|Array|Packed[A-Za-z0-9]*Array|Variant|void)\b/
  const STRING_MODES = [
    { className: 'string', begin: /r?"""/, end: /"""/, contains: [hljs.BACKSLASH_ESCAPE] },
    { className: 'string', begin: /r?'''/, end: /'''/, contains: [hljs.BACKSLASH_ESCAPE] },
    {
      className: 'string',
      begin: /r?"/,
      end: /"/,
      illegal: /\n/,
      contains: [hljs.BACKSLASH_ESCAPE],
    },
    {
      className: 'string',
      begin: /r?'/,
      end: /'/,
      illegal: /\n/,
      contains: [hljs.BACKSLASH_ESCAPE],
    },
  ]
  return {
    name: 'GDScript',
    aliases: ['gd'],
    case_insensitive: false,
    keywords: {
      keyword:
        'func class class_name extends var const enum signal static breakpoint preload load assert setget onready export tool public private async',
      control:
        'if elif else for while match when break continue pass return in is as not and or yield await defer',
      literal: 'true false null PI TAU INF NAN',
      built_in:
        'print printerr printraw prints printt print_debug push_error push_warning str len range abs min max clamp clampf clampi lerp lerp_angle move_toward sqrt pow floor ceil round sign sin cos tan deg_to_rad rad_to_deg is_instance_valid typeof weakref',
    },
    contains: [
      hljs.HASH_COMMENT_MODE,
      ...STRING_MODES,
      hljs.C_NUMBER_MODE,
      { className: 'meta', begin: /@[A-Za-z_]\w*/ },
      {
        begin: [/\b(?:func|signal)\b/, /\s+/, /[A-Za-z_]\w*/],
        beginScope: { 1: 'keyword', 3: 'title.function' },
      },
      {
        begin: [/\b(?:class_name|class)\b/, /\s+/, /[A-Za-z_]\w*/],
        beginScope: { 1: 'keyword', 3: 'title.class_' },
      },
      { className: 'variable', begin: /\$(?:"[^"]*"|[A-Za-z_]\w*(?:\/[A-Za-z_]\w*)*)|%[A-Za-z_]\w*/ },
      { className: 'type', begin: TYPES },
    ],
  }
}

function tscn(hljs) {
  const TYPES =
    /\b(?:Vector[234]i?|Rect2i?|Transform[23]D|Plane|Quaternion|AABB|Basis|Projection|Color|NodePath|RID|Object|Callable|Signal|StringName|Dictionary|Array|Packed[A-Za-z0-9]*Array|ExtResource|SubResource|Variant)\b/
  return {
    name: 'Godot Scene',
    aliases: ['godot', 'tres', 'escn'],
    case_insensitive: false,
    contains: [
      { className: 'comment', begin: /;/, end: /$/ },
      { className: 'comment', begin: /#/, end: /$/ },
      { className: 'keyword', begin: /^\[[A-Za-z_]+/ },
      { className: 'attr', begin: /[A-Za-z_][\w\-./]*(?=[ \t]*=)/ },
      { className: 'string', begin: /"/, end: /"/, contains: [hljs.BACKSLASH_ESCAPE] },
      { className: 'string', begin: /&"/, end: /"/, contains: [hljs.BACKSLASH_ESCAPE] },
      hljs.C_NUMBER_MODE,
      { className: 'type', begin: TYPES },
      { className: 'literal', begin: /\b(?:true|false|null|inf|nan)\b/ },
    ],
  }
}

if (!hljs.getLanguage('gdscript')) hljs.registerLanguage('gdscript', gdscript)
if (!hljs.getLanguage('tscn')) hljs.registerLanguage('tscn', tscn)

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
  gd: 'gdscript',
  gdscript: 'gdscript',
  godot: 'gdscript',
  tscn: 'tscn',
  tres: 'tscn',
  escn: 'tscn',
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
  // hljs 的类名 token 是「hljs-title class_」/「hljs-title function_」，
  // 类名归到 type（青色），函数名归到 fn（棕黄）
  if (classes.some((c) => /^class_+$/.test(c))) return 'type'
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
    if ((bucket === 'kw' || bucket === 'control') && CONTROL_RE.test(text)) bucket = 'control'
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
