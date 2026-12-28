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

/* 甘特图默认按 mermaid 临时容器的 offsetWidth（≈ 整窗宽度）算 viewBox，缩进阅读栏后
   字就变得非常小；改为由调用方传入实际容器宽度，让 viewBox 与显示宽度一致（不再缩放），
   同时把字号 / 行高调大到和其它图型协调。 */
export const GANTT_DEFAULT_WIDTH = 820
export const GANTT_MIN_WIDTH = 360
export const GANTT_MAX_WIDTH = 1600

export function clampGanttWidth(width) {
  const n = Number(width)
  if (!Number.isFinite(n) || n <= 0) return GANTT_DEFAULT_WIDTH
  return Math.max(GANTT_MIN_WIDTH, Math.min(GANTT_MAX_WIDTH, Math.round(n)))
}

/** 源码是否是甘特图（宽度只影响 gantt，其它图型不按宽度分缓存） */
export function isGanttSource(source) {
  const text = String(source || '')
  return /^\s*(?:---[\s\S]*?---\s*)?gantt\b/i.test(text)
}

export function themeConfigOf(themeKey, width) {
  const key = String(themeKey || '').toLowerCase()
  const base = {
    securityLevel: 'strict',
    startOnLoad: false,
    gantt: {
      useWidth: clampGanttWidth(width),
      barHeight: 26,
      barGap: 8,
      topPadding: 46,
      leftPadding: 88,
      rightPadding: 88,
      gridLineStartPadding: 35,
      fontSize: 14,
      sectionFontSize: 14,
    },
  }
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
 * width 只对甘特图生效（按容器宽度排版，避免被缩得过小）。
 * 返回 Promise<{ ok: true, svg: string } | { ok: false, error: string }>
 */
export async function renderMermaid(code, themeKey = 'default', width) {
  const source = String(code || '').trim()
  if (!source) return { ok: false, error: '空图表' }
  const gantt = isGanttSource(source)
  const w = gantt ? clampGanttWidth(width) : 0
  const key = gantt ? `${themeKey}\u0000${w}\u0000${source}` : `${themeKey}\u0000${source}`
  if (cache.has(key)) return cache.get(key)

  // mermaid 内部有全局状态，串行排队渲染避免互相干扰
  const task = queue.then(async () => {
    if (cache.has(key)) return cache.get(key)
    try {
      const mermaid = await loadMermaid()
      mermaid.initialize(themeConfigOf(themeKey, gantt ? w : undefined))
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

/* 甘特图横轴刻度：mermaid 把刻度字号硬编码成 10px、也不会避让，窄宽度下日期标签会挤成一团。
   这里在 SVG 挂进文档后把字号提到 12px，并按实际包围盒隐藏与上一个重叠的标签（刻度线保留）。 */
export function refineGanttAxis(svg) {
  if (!svg || svg.getAttribute?.('aria-roledescription') !== 'gantt') return
  if (typeof svg.querySelectorAll !== 'function') return
  const grids = Array.from(svg.querySelectorAll('.grid'))
  for (const grid of grids) {
    const texts = Array.from(grid.querySelectorAll('.tick text'))
    if (texts.length < 2) continue
    for (const t of texts) {
      t.setAttribute('font-size', '12')
      t.style.display = ''
    }
    let lastRight = -Infinity
    for (const t of texts) {
      let rect
      try {
        rect = t.getBoundingClientRect()
      } catch {
        return
      }
      if (!rect.width) continue
      if (rect.left < lastRight + 6) {
        t.style.display = 'none'
        continue
      }
      lastRight = rect.right
    }
  }
}
