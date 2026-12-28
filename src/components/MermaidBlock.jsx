import { useEffect, useRef } from 'react'
import { renderMermaid } from '../lib/mermaidRender.js'

/* AI 回复里的 ```mermaid 代码块：渲染成 SVG 图表，解析失败时退回源码并给出提示。 */

function currentTheme() {
  return document.documentElement.getAttribute('data-theme') || 'default'
}

export default function MermaidBlock({ code }) {
  const hostRef = useRef(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let disposed = false
    let token = 0

    const run = async () => {
      const my = ++token
      host.classList.add('is-loading')
      const res = await renderMermaid(code, currentTheme())
      if (disposed || my !== token) return
      host.classList.remove('is-loading')
      if (res.ok) {
        host.classList.remove('is-error')
        host.innerHTML = res.svg
        const svg = host.querySelector('svg')
        if (svg) {
          svg.removeAttribute('height')
          svg.style.maxWidth = '100%'
          svg.style.height = 'auto'
        }
      } else {
        host.classList.add('is-error')
        host.textContent = ''
        const err = document.createElement('div')
        err.className = 'md-mermaid-error'
        err.textContent = `Mermaid 图表暂未渲染：${res.error}`
        host.appendChild(err)
        const pre = document.createElement('pre')
        pre.className = 'md-mermaid-src'
        pre.textContent = code
        host.appendChild(pre)
      }
    }
    run()

    const observer = new MutationObserver(() => run())
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

    return () => {
      disposed = true
      observer.disconnect()
    }
  }, [code])

  return <div className="md-mermaid" ref={hostRef} />
}
