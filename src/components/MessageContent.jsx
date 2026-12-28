import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import { highlightToHtml } from '../lib/codeHighlight.js'
import MermaidBlock from './MermaidBlock.jsx'

/* AI 回复用 Markdown 渲染：模型输出天然是 Markdown，直接当富文本看比看源码舒服。
   remark-math + rehype-katex 让 $...$ / $$...$$ 公式按 KaTeX 排版，和编辑器里保持一致。 */

function isBlockCode(className, children) {
  return /language-/.test(className || '') || String(children).includes('\n')
}

const remarkPlugins = [remarkGfm, remarkMath]
const rehypePlugins = [[rehypeKatex, { strict: 'ignore', throwOnError: false, trust: false }]]

export default function MessageContent({ content, onOpenExternal }) {
  return (
    <div className="md-body">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={{
          a({ href, children, ...props }) {
            return (
              <a
                href={href}
                {...props}
                onClick={(event) => {
                  event.preventDefault()
                  if (href) onOpenExternal?.(href)
                }}
              >
                {children}
              </a>
            )
          },
          code({ className, children, ...props }) {
            if (isBlockCode(className, children)) {
              const raw = String(children ?? '').replace(/\n$/, '')
              const lang = /language-([\w+#.-]+)/.exec(className || '')?.[1] || ''
              if (lang.toLowerCase() === 'mermaid') {
                return <MermaidBlock code={raw} />
              }
              const html = highlightToHtml(raw, lang)
              if (html) {
                return (
                  <code
                    className={className}
                    {...props}
                    dangerouslySetInnerHTML={{ __html: html }}
                  />
                )
              }
              return (
                <code className={className} {...props}>
                  {children}
                </code>
              )
            }
            return (
              <code className="md-inline-code" {...props}>
                {children}
              </code>
            )
          },
          table({ children, ...props }) {
            return (
              <div className="md-table-wrap">
                <table {...props}>{children}</table>
              </div>
            )
          },
        }}
      >
        {content || ''}
      </ReactMarkdown>
    </div>
  )
}
