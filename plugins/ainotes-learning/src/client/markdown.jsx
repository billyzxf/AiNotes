import React from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import hljs from 'highlight.js/lib/common'
import { assetUrl } from './api.js'

const REMARK_PLUGINS = [remarkGfm, remarkMath]
const REHYPE_PLUGINS = [[rehypeKatex, { throwOnError: false, strict: 'ignore', trust: false }]]

function joinRelative(notePath, href) {
  if (!href) return null
  let raw = String(href).trim()
  if (!raw || /^(?:[a-z][a-z0-9+.-]*:|#)/i.test(raw)) return null
  raw = raw.split('#')[0].split('?')[0]
  try { raw = decodeURIComponent(raw) } catch {}
  raw = raw.replace(/\\/g, '/')
  const baseDir = notePath.includes('/') ? notePath.slice(0, notePath.lastIndexOf('/')) : ''
  const start = raw.startsWith('/') ? [] : (baseDir ? baseDir.split('/') : [])
  const parts = start.concat(raw.replace(/^\/+/, '').split('/'))
  const out = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!out.length) return null
      out.pop()
    } else out.push(part)
  }
  return out.join('/')
}

function textOf(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return ''
  if (Array.isArray(value)) return value.map(textOf).join('')
  if (React.isValidElement(value)) return textOf(value.props.children)
  return String(value)
}

function CodeBlock({ children }) {
  let codeElement = null
  React.Children.forEach(children, child => {
    if (React.isValidElement(child) && !codeElement) codeElement = child
  })
  if (!codeElement) {
    return React.createElement('pre', { className: 'al-codeblock al-codeblock-plain' },
      React.createElement('code', null, children))
  }
  const className = codeElement.props?.className || ''
  const language = /(?:^|\s)language-([\w+#.-]+)/.exec(className)?.[1] || ''
  const raw = textOf(codeElement.props?.children).replace(/\n$/, '')
  let highlighted = ''
  if (language && hljs.getLanguage(language)) {
    try { highlighted = hljs.highlight(raw, { language, ignoreIllegals: true }).value } catch {}
  }
  return React.createElement('div', { className: 'al-codeblock' },
    React.createElement('div', { className: 'al-codeblock-head' },
      React.createElement('span', null, language || 'code')),
    React.createElement('pre', null,
      highlighted
        ? React.createElement('code', { className: `hljs ${className}`, dangerouslySetInnerHTML: { __html: highlighted } })
        : React.createElement('code', { className: `hljs ${className}` }, raw)))
}

/**
 * Render Markdown with GFM, KaTeX and local images. Raw HTML is deliberately skipped.
 */
export function MarkdownView({ content, vault, notePath, onOpenNote, onOpenLink, className = '' }) {
  const components = React.useMemo(() => ({
    pre: CodeBlock,
    img({ src, alt, ...props }) {
      const raw = typeof src === 'string' ? src : ''
      let resolved = raw
      if (raw && !/^(?:https?:|data:|blob:)/i.test(raw)) {
        const rel = joinRelative(notePath, raw)
        resolved = rel ? assetUrl(vault, rel) : ''
      }
      if (!resolved) return React.createElement('span', { className: 'al-image-missing' }, alt || '图片')
      return React.createElement('img', { ...props, src: resolved, alt: alt || '', loading: 'lazy' })
    },
    a({ href, children, ...props }) {
      const target = typeof href === 'string' ? href : ''
      const external = /^(?:https?:|mailto:)/i.test(target)
      const rel = external ? null : joinRelative(notePath, target)
      return React.createElement('a', {
        ...props,
        href: target || '#',
        onClick(event) {
          event.preventDefault()
          if (external) onOpenLink?.(target)
          else if (rel) onOpenNote?.(rel)
        },
      }, children)
    },
  }), [vault, notePath, onOpenNote, onOpenLink])

  return React.createElement('div', { className: `al-markdown ${className}` },
    React.createElement(ReactMarkdown, {
      remarkPlugins: REMARK_PLUGINS,
      rehypePlugins: REHYPE_PLUGINS,
      components,
      skipHtml: true,
    }, content || ''))
}

export { joinRelative }
