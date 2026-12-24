/* 数学公式的纯文本扫描：找出 $$ 块级公式与行内 $...$。
   不依赖 DOM / CodeMirror，方便自测；渲染交给 mathRender.js。
   规则对齐 Typora / Pandoc 的常用写法：
   - 块级：一行以 $$ 开头、以 $$ 结尾，中间可以跨多行；也支持单行 `$$x$$`。
   - 行内：`$...$`，开头 $ 后不能是空白，结尾 $ 前不能是空白，结尾 $ 后不能紧跟数字
     （这样 "$5 到 $10" 不会被误判成公式）。
   - 围栏代码块（``` / ~~~）和 frontmatter 里的 $ 不算公式。 */

/** 计算围栏代码块与 frontmatter 占用的行区间（按行号），供块级与行内扫描共用 */
function scanProtectedLines(lines) {
  const protectedRows = new Set()
  // frontmatter：只在文档最开头
  if (lines.length && lines[0].text.trim() === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].text.trim() === '---' || lines[i].text.trim() === '...') {
        for (let j = 0; j <= i; j++) protectedRows.add(j)
        break
      }
    }
  }
  let fence = null
  for (let i = 0; i < lines.length; i++) {
    if (protectedRows.has(i)) continue
    const trimmed = lines[i].text.trim()
    if (!fence) {
      const m = /^(`{3,}|~{3,})/.exec(trimmed)
      if (m) {
        fence = { char: m[1][0], len: m[1].length, start: i }
        protectedRows.add(i)
      }
    } else {
      protectedRows.add(i)
      const re = new RegExp(`^\\${fence.char}{${fence.len},}\\s*$`)
      if (re.test(trimmed)) fence = null
    }
  }
  return protectedRows
}

function splitLines(text) {
  const out = []
  let start = 0
  for (;;) {
    const idx = text.indexOf('\n', start)
    if (idx === -1) {
      out.push({ text: text.slice(start), from: start, to: text.length })
      break
    }
    out.push({ text: text.slice(start, idx), from: start, to: idx })
    start = idx + 1
  }
  return out
}

/**
 * 找块级公式。返回 [{ from, to, tex }]，from/to 是文档下标区间（含首尾行）。
 */
export function scanMathBlocks(text) {
  const source = String(text || '')
  const lines = splitLines(source)
  const protectedRows = scanProtectedLines(lines)
  const out = []

  for (let i = 0; i < lines.length; i++) {
    if (protectedRows.has(i)) continue
    const line = lines[i]
    const trimmed = line.text.trim()
    if (!trimmed.startsWith('$$')) continue

    const rest = trimmed.slice(2)
    // 单行 $$...$$
    if (rest.length > 2 && rest.endsWith('$$')) {
      const tex = rest.slice(0, -2).trim()
      if (tex) out.push({ from: line.from, to: line.to, tex, single: true })
      continue
    }

    // 多行：找到以 $$ 结尾的那一行
    let close = -1
    for (let j = i + 1; j < lines.length; j++) {
      if (protectedRows.has(j)) break
      if (lines[j].text.trim().endsWith('$$')) {
        close = j
        break
      }
    }
    if (close === -1) continue

    const parts = []
    if (rest.trim()) parts.push(rest.replace(/\$\$$/, ''))
    for (let k = i + 1; k < close; k++) parts.push(lines[k].text)
    const last = lines[close].text.trim()
    const tail = last.slice(0, -2)
    if (tail.trim()) parts.push(tail)
    const tex = parts.join('\n').trim()
    if (!tex) {
      i = close
      continue
    }
    out.push({ from: line.from, to: lines[close].to, tex })
    i = close
  }
  return out
}

const INLINE_MATH_RE = /(?<![\\$])\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g

/**
 * 行内公式是否处于「正在编辑」状态：光标 / 选区落在公式内部就露出源码，
 * 光标停在右定界符之后（刚敲完 $）则视为已写完，立即渲染。
 */
export function isInlineMathActive(ranges, start, end) {
  return ranges.some((range) => range.from <= end - 1 && range.to >= start)
}

/**
 * 文本末尾是否存在尚未闭合的块级公式（`$$` 开了头还没写结尾）。
 * 用于输入 `$$` 回车时自动补上闭合行，以及判断当前 `$$` 行是不是闭合行。
 */
export function hasOpenMathBlock(text) {
  const lines = splitLines(String(text || ''))
  const protectedRows = scanProtectedLines(lines)
  for (let i = 0; i < lines.length; i++) {
    if (protectedRows.has(i)) continue
    const trimmed = lines[i].text.trim()
    if (!trimmed.startsWith('$$')) continue
    const rest = trimmed.slice(2)
    if (rest.length > 2 && rest.endsWith('$$')) continue
    let close = -1
    for (let j = i + 1; j < lines.length; j++) {
      if (protectedRows.has(j)) break
      if (lines[j].text.trim().endsWith('$$')) {
        close = j
        break
      }
    }
    if (close === -1) return true
    i = close
  }
  return false
}

/**
 * 找一行里的行内公式。返回 [{ start, end, tex }]，下标相对这一行。
 */
export function scanInlineMath(lineText) {
  const out = []
  const text = String(lineText || '')
  INLINE_MATH_RE.lastIndex = 0
  let match
  while ((match = INLINE_MATH_RE.exec(text))) {
    const tex = match[1].trim()
    if (!tex) continue
    out.push({ start: match.index, end: match.index + match[0].length, tex })
  }
  return out
}

export { splitLines, scanProtectedLines }
