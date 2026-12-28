/* Mermaid 渲染封装：懒加载 mermaid 本体（体积大，只在文档里真的出现 mermaid 块时才加载），
   按「源码 + 主题」缓存渲染结果，避免每次滚动 / 重绘都重新排版。

   - 只认渲染出的 SVG：securityLevel 用 'strict'，mermaid 会把标签里的 HTML 清洗掉；
     返回值只取 svg 字符串，不注入 script / 事件属性。
   - 语法错误时返回 { ok: false, error }，由调用方显示原始源码与错误信息，不抛异常。 */

const cache = new Map()
const MAX_CACHE = 80

let mermaidPromise = null
let renderSeq = 0
let queue = Promise.resolve()

function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((mod) => mod.default || mod)
  }
  return mermaidPromise
}

export function themeConfigOf(themeKey) {
  const key = String(themeKey || '').toLowerCase()
  const base = { securityLevel: 'strict', startOnLoad: false }
  switch (key) {
    case 'paper':
      return {
        ...base,
        theme: 'base',
        themeVariables: {
          primaryColor: '#f6efdf',
          primaryBorderColor: '#c9b48d',
          primaryTextColor: '#3c352b',
          lineColor: '#a8967a',
          secondaryColor: '#f4eddd',
          tertiaryColor: '#fbf7ee',
          fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif',
          fontSize: '14px',
        },
      }
    case 'mint':
      return {
        ...base,
        theme: 'base',
        themeVariables: {
          primaryColor: '#e6f4ea',
          primaryBorderColor: '#9fc7ab',
          primaryTextColor: '#22322a',
          lineColor: '#7fa98c',
          secondaryColor: '#eef7f0',
          tertiaryColor: '#f5fbf6',
          fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif',
          fontSize: '14px',
        },
      }
    case 'sky':
      return {
        ...base,
        theme: 'base',
        themeVariables: {
          primaryColor: '#e4f0fb',
          primaryBorderColor: '#9dbfdc',
          primaryTextColor: '#1f2c3a',
          lineColor: '#7ea4c4',
          secondaryColor: '#eaf3fb',
          tertiaryColor: '#f4f9fd',
          fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif',
          fontSize: '14px',
        },
      }
    case 'rose':
      return {
        ...base,
        theme: 'base',
        themeVariables: {
          primaryColor: '#fbe9ee',
          primaryBorderColor: '#e0aab8',
          primaryTextColor: '#3a2830',
          lineColor: '#c98c9c',
          secondaryColor: '#f9eef0',
          tertiaryColor: '#fdf6f7',
          fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif',
          fontSize: '14px',
        },
      }
    case 'slate':
      return {
        ...base,
        theme: 'base',
        themeVariables: {
          primaryColor: '#e9edf3',
          primaryBorderColor: '#b7c0cc',
          primaryTextColor: '#232a33',
          lineColor: '#93a0b0',
          secondaryColor: '#eff2f6',
          tertiaryColor: '#f7f8fa',
          fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif',
          fontSize: '14px',
        },
      }
    default:
      return {
        ...base,
        theme: 'default',
        themeVariables: {
          fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif',
          fontSize: '14px',
        },
      }
  }
}

/**
 * 渲染一段 Mermaid 源码。
 * 返回 Promise<{ ok: true, svg: string } | { ok: false, error: string }>
 */
export async function renderMermaid(code, themeKey = 'default') {
  const source = String(code || '').trim()
  if (!source) return { ok: false, error: '空图表' }
  const key = `${themeKey}\u0000${source}`
  if (cache.has(key)) return cache.get(key)

  // mermaid 内部有全局状态，串行排队渲染避免互相干扰
  const task = queue.then(async () => {
    if (cache.has(key)) return cache.get(key)
    try {
      const mermaid = await loadMermaid()
      mermaid.initialize(themeConfigOf(themeKey))
      const id = `ainotes-mmd-${++renderSeq}`
      const { svg } = await mermaid.render(id, source)
      const result = { ok: true, svg: sanitizeSvg(svg) }
      remember(key, result)
      return result
    } catch (err) {
      // mermaid 解析失败时有时会在 body 上残留一个临时节点，清掉
      try {
        const stray = document.getElementById(`dmermaid-${renderSeq}`) || document.getElementById(`ainotes-mmd-${renderSeq}`)
        stray?.remove()
      } catch {
        /* 忽略清理异常 */
      }
      const result = { ok: false, error: cleanMermaidError(err) }
      remember(key, result)
      return result
    }
  })
  queue = task.catch(() => {})
  return task
}

function remember(key, value) {
  if (cache.size >= MAX_CACHE) {
    const first = cache.keys().next().value
    cache.delete(first)
  }
  cache.set(key, value)
}

function cleanMermaidError(err) {
  const raw = err?.message || String(err || '图表语法有误')
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const useful = lines.filter((line) => !/^Parse error on line/i.test(line) && !/^[0-9\s\-^|]+$/.test(line))
  return (useful.slice(0, 3).join(' ') || raw).slice(0, 240)
}

/* 只保留 mermaid 输出的 <svg> 及其内部节点；去掉 <script>、on* 事件属性、javascript: 链接 */
function sanitizeSvg(svg) {
  const text = String(svg || '')
  return text
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
    .replace(/\s(href|xlink:href)\s*=\s*"(?:\s*javascript:)[^"]*"/gi, '')
    .replace(/\s(href|xlink:href)\s*=\s*'(?:\s*javascript:)[^']*'/gi, '')
}

export function clearMermaidCache() {
  cache.clear()
}
