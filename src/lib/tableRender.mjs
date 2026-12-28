/* 表格单元格的行内 HTML 渲染：KaTeX 公式（$...$ 与 $$...$$）+ 代码/粗体/斜体/链接。
   纯函数（KaTeX renderToString 不依赖 DOM），方便自测直接验证公式输出。 */

import { renderMathHtml } from './mathRender.js'
import { scanInlineMath } from './markdownMath.js'
import { cleanLinkHref } from './markdownLinks.mjs'

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 找单元格里的公式片段（先 $$...$$，再扫未重叠的 $...$） */
export function scanCellMath(text) {
  const source = String(text || '')
  const spans = []
  const overlaps = (start, end) => spans.some((s) => start < s.end && end > s.start)
  const ddRe = /\$\$([\s\S]+?)\$\$/g
  let m
  while ((m = ddRe.exec(source))) {
    const tex = m[1].trim()
    if (!tex) continue
    spans.push({ start: m.index, end: m.index + m[0].length, tex, display: true, raw: m[0] })
  }
  for (const item of scanInlineMath(source)) {
    if (overlaps(item.start, item.end)) continue
    spans.push({ ...item, display: false, raw: source.slice(item.start, item.end) })
  }
  return spans.sort((a, b) => a.start - b.start)
}

function renderTextSegment(text) {
  // 先拆行内代码，代码内部不做加粗/链接替换
  const out = []
  const codeRe = /`([^`]+)`/g
  let last = 0
  let m
  const formatPlain = (chunk) => {
    let s = escapeHtml(chunk)
    s = s.replace(/&lt;br\s*\/?&gt;/gi, '<br>')
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_all, label, href) => {
      const clean = cleanLinkHref(href)
      return `<a href="${escapeHtml(clean)}" data-md-href="${escapeHtml(clean)}" class="cm-md-link">${label}</a>`
    })
    s = s
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    return s
  }
  while ((m = codeRe.exec(text))) {
    out.push(formatPlain(text.slice(last, m.index)))
    out.push(`<code>${escapeHtml(m[1])}</code>`)
    last = m.index + m[0].length
  }
  out.push(formatPlain(text.slice(last)))
  return out.join('')
}

export function renderCellInlineHtml(text) {
  const source = String(text || '')
  const math = scanCellMath(source)
  if (!math.length) return renderTextSegment(source)
  const parts = []
  let pos = 0
  for (const span of math) {
    parts.push(renderTextSegment(source.slice(pos, span.start)))
    const res = renderMathHtml(span.tex, span.display)
    if (res.ok) {
      parts.push(
        `<span class="cm-cell-math ${span.display ? 'is-display' : 'is-inline'}">${res.html}</span>`,
      )
    } else {
      parts.push(
        `<span class="cm-cell-math-error" title="${escapeHtml(`公式无法解析：${res.error}`)}">${escapeHtml(span.raw)}</span>`,
      )
    }
    pos = span.end
  }
  parts.push(renderTextSegment(source.slice(pos)))
  return parts.join('')
}
