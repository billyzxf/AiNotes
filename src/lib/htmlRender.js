import { resolveAsset } from './asset.js'

/* Markdown 里的内联 HTML 渲染（参考 Typora）：<img>、<details>、<center>、<font>、<video> 等
   都能真正显示出来。为了避免笔记里的恶意/意外 HTML 搞破坏，这里做白名单清洗：
   - 只保留排版类标签，script / style / iframe / form 之类直接丢弃；
   - 所有 on* 事件属性都去掉，javascript: 链接去掉；
   - style 只保留排版相关属性，去掉 url() / expression() 之类；
   - 图片、视频的相对路径统一走 resolveAsset（ainotes://）。 */

const ALLOWED_TAGS = new Set([
  'a', 'abbr', 'audio', 'b', 'bdi', 'blockquote', 'br', 'caption', 'center', 'cite', 'code', 'col',
  'colgroup', 'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'font',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre',
  'q', 'rp', 'rt', 'ruby', 's', 'samp', 'section', 'small', 'source', 'span', 'strike', 'strong',
  'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time', 'tr', 'tt', 'u',
  'ul', 'var', 'video', 'wbr',
])

const DROP_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form', 'input', 'button',
  'select', 'textarea', 'option', 'template', 'noscript', 'svg', 'math', 'canvas', 'dialog', 'frame',
  'frameset', 'applet',
])

const GLOBAL_ATTRS = new Set(['style', 'title', 'align', 'valign', 'dir', 'lang'])

const TAG_ATTRS = {
  img: new Set(['src', 'alt', 'width', 'height', 'loading']),
  a: new Set(['href', 'target', 'rel']),
  details: new Set(['open']),
  td: new Set(['colspan', 'rowspan', 'width', 'height', 'bgcolor']),
  th: new Set(['colspan', 'rowspan', 'width', 'height', 'bgcolor']),
  table: new Set(['border', 'cellpadding', 'cellspacing', 'width', 'height', 'bgcolor']),
  ol: new Set(['start', 'type', 'reversed']),
  ul: new Set(['type']),
  li: new Set(['value']),
  video: new Set(['src', 'poster', 'controls', 'width', 'height', 'loop', 'muted', 'preload']),
  audio: new Set(['src', 'controls', 'loop', 'muted', 'preload']),
  source: new Set(['src', 'type', 'media']),
  font: new Set(['color', 'face', 'size']),
  col: new Set(['span', 'width']),
  colgroup: new Set(['span', 'width']),
  time: new Set(['datetime']),
}

const BOOL_ATTRS = new Set(['controls', 'loop', 'muted', 'open', 'reversed'])

const STYLE_PROPS = new Set([
  'color', 'background', 'background-color', 'font', 'font-size', 'font-weight', 'font-style',
  'font-family', 'text-align', 'text-decoration', 'text-indent', 'line-height', 'letter-spacing',
  'white-space', 'vertical-align', 'display', 'width', 'height', 'max-width', 'max-height',
  'min-width', 'margin', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right', 'padding',
  'padding-top', 'padding-bottom', 'padding-left', 'padding-right', 'border', 'border-top',
  'border-bottom', 'border-left', 'border-right', 'border-radius', 'border-collapse', 'border-color',
  'border-width', 'border-style', 'float', 'opacity', 'overflow', 'overflow-x', 'overflow-y',
  'list-style', 'list-style-type', 'box-shadow', 'text-shadow', 'filter',
])

const DISPLAY_VALUES = new Set(['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'none', 'table', 'table-cell'])

export function isSafeHref(href) {
  const value = String(href || '').trim()
  if (!value) return false
  if (/^(https?:|mailto:)/i.test(value)) return true
  // 允许笔记内的相对链接与标题锚点（#标题、./a.md），拒绝 javascript:/vbscript:/file:/data: 等危险协议
  if (/^(javascript|vbscript|file|data):/i.test(value)) return false
  return value.startsWith('#') || !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)
}

export function isSafeAssetUrl(src) {
  const value = String(src || '').trim()
  if (!value) return false
  if (/^(javascript:|vbscript:|file:)/i.test(value)) return false
  if (/^data:/i.test(value)) return /^data:image\//i.test(value) || /^data:video\//i.test(value) || /^data:audio\//i.test(value)
  return true
}

/** 只保留排版相关 CSS，并挡掉 url()/expression() 这类外链或脚本入口 */
export function sanitizeStyle(styleText) {
  const kept = []
  for (const part of String(styleText || '').split(';')) {
    const idx = part.indexOf(':')
    if (idx <= 0) continue
    const prop = part.slice(0, idx).trim().toLowerCase()
    let value = part.slice(idx + 1).trim()
    if (!STYLE_PROPS.has(prop) || !value) continue
    if (/expression\s*\(|javascript:|@import|behavior\s*:|-moz-binding/i.test(value)) continue
    // 样式里一律不允许 url()：背景图请用 <img>，避免从笔记里偷偷外链加载资源
    if (/url\s*\(/i.test(value)) continue
    if (prop === 'display' && !DISPLAY_VALUES.has(value.toLowerCase())) continue
    if (prop === 'position') continue
    kept.push(`${prop}: ${value}`)
  }
  return kept.join('; ')
}

function cleanAttributes(el, tag) {
  const allowed = TAG_ATTRS[tag]
  for (const attr of [...el.attributes]) {
    const name = attr.name.toLowerCase()
    if (name.startsWith('on')) {
      el.removeAttribute(attr.name)
      continue
    }
    if (name === 'style') {
      const clean = sanitizeStyle(attr.value)
      if (clean) el.setAttribute('style', clean)
      else el.removeAttribute('style')
      continue
    }
    if (name === 'src' || name === 'poster') {
      const value = attr.value.trim()
      if (!isSafeAssetUrl(value)) {
        el.removeAttribute(attr.name)
        continue
      }
      // 保留原始地址，图片右键菜单（复制 / 另存为 / 定位）需要
      if (tag === 'img' && name === 'src') el.setAttribute('data-src', value)
      el.setAttribute(attr.name, resolveAsset(value))
      continue
    }
    if (name === 'href') {
      if (!isSafeHref(attr.value)) {
        el.removeAttribute('href')
        continue
      }
      el.setAttribute('href', attr.value.trim())
      el.setAttribute('target', '_blank')
      el.setAttribute('rel', 'noopener noreferrer')
      continue
    }
    if (BOOL_ATTRS.has(name)) continue
    const ok = GLOBAL_ATTRS.has(name) || (allowed && allowed.has(name))
    if (!ok) {
      el.removeAttribute(attr.name)
      continue
    }
  }
}

function sanitizeTree(parent) {
  for (const node of [...parent.childNodes]) {
    if (node.nodeType === 3) continue // 文本节点
    if (node.nodeType !== 1) {
      node.remove()
      continue
    }
    const tag = node.tagName.toLowerCase()
    if (DROP_TAGS.has(tag)) {
      node.remove()
      continue
    }
    if (!ALLOWED_TAGS.has(tag)) {
      // 不认识的标签：去掉外壳，保留清洗后的子节点
      sanitizeTree(node)
      const fragment = parent.ownerDocument.createDocumentFragment()
      while (node.firstChild) fragment.appendChild(node.firstChild)
      parent.replaceChild(fragment, node)
      continue
    }
    cleanAttributes(node, tag)
    sanitizeTree(node)
  }
}

/**
 * 把一段 HTML 清洗后返回 DocumentFragment，可直接 appendChild 到页面。
 * 用 <template> 当解析容器：内容在插入前是惰性的，图片/事件不会提前触发。
 */
export function renderHtml(html) {
  const template = document.createElement('template')
  template.innerHTML = String(html || '')
  sanitizeTree(template.content)
  return template.content
}

/** 给渲染后的 HTML 容器挂上链接点击：只把 http(s)/mailto 交给系统浏览器 */
export function bindHtmlLinks(root, onOpenExternal) {
  root.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (!link || !root.contains(link)) return
    event.preventDefault()
    event.stopPropagation()
    const href = link.getAttribute('href') || ''
    if (isSafeHref(href)) onOpenExternal?.(href)
  })
}
