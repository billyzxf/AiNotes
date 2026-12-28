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
      // data-tex / data-display：点进公式或序列化单元格时用来还原 $...$ / $$...$$ 源码
      parts.push(
        `<span class="cm-cell-math ${span.display ? 'is-display' : 'is-inline'}" data-tex="${escapeHtml(span.tex)}" data-display="${span.display ? '1' : '0'}">${res.html}</span>`,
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

/* 把「渲染态单元格 DOM」还原成 Markdown 源码：加粗 / 斜体 / 删除线 / 行内代码 / 链接 /
   KaTeX 公式都从对应元素还原，其它节点按纯文本拼接。纯函数（只依赖 nodeType / nodeName /
   childNodes / getAttribute / textContent），方便自测在无 DOM 环境里验证。 */
export function serializeCellMarkdown(cell) {
  if (!cell) return ''
  const walkList = (nodes) => {
    let out = ''
    for (const node of Array.from(nodes || [])) out += walkNode(node)
    return out
  }
  const walkNode = (node) => {
    if (!node) return ''
    if (node.nodeType === 3) return node.nodeValue || ''
    if (node.nodeType !== 1) return ''
    const tag = String(node.nodeName || node.tagName || '').toUpperCase()
    if (tag === 'BR') return ' '
    const cls = node.getAttribute?.('class') || ''
    if (tag === 'SPAN' && /(^|\s)cm-cell-math(\s|$)/.test(cls)) {
      const tex = node.getAttribute('data-tex') || ''
      if (!tex) return walkList(node.childNodes)
      return node.getAttribute('data-display') === '1' ? `$$${tex}$$` : `$${tex}$`
    }
    if (tag === 'SPAN' && /(^|\s)cm-cell-math-error(\s|$)/.test(cls)) {
      return node.textContent || ''
    }
    if (tag === 'CODE') return `\`${node.textContent || ''}\``
    if (tag === 'STRONG' || tag === 'B') {
      const inner = walkList(node.childNodes)
      return inner ? `**${inner}**` : ''
    }
    if (tag === 'EM' || tag === 'I') {
      const inner = walkList(node.childNodes)
      return inner ? `*${inner}*` : ''
    }
    if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') {
      const inner = walkList(node.childNodes)
      return inner ? `~~${inner}~~` : ''
    }
    if (tag === 'A') {
      const href = node.getAttribute?.('data-md-href') || node.getAttribute?.('href') || ''
      const label = walkList(node.childNodes)
      return href ? `[${label}](${href})` : label
    }
    return walkList(node.childNodes)
  }
  return walkList(cell.childNodes)
    .replace(/\u00a0/g, ' ')
    .replace(/\s*\r?\n\s*/g, ' ')
    .trim()
}
