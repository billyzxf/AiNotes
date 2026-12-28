/* Mermaid 围栏代码块的纯文本扫描（不依赖 DOM / CodeMirror / mermaid 本体），
   供编辑器装饰层与自测共用。

   识别的写法：
     ```mermaid
     ...
     ```
   或
     ~~~mermaid
     ...
     ~~~
   代码围栏可以带额外参数（如 ```mermaid title="..."），只要第一个词是 mermaid 就算。
   未闭合的围栏不算（用户正在敲，不要中途抢渲染）。 */

const FENCE_OPEN_RE = /^(\s{0,3})(`{3,}|~{3,})\s*([^\s`]*)(.*)$/

export function isMermaidInfo(info) {
  const first = String(info || '')
    .trim()
    .split(/[\s{]/)[0]
    .toLowerCase()
  return first === 'mermaid'
}

/**
 * 扫描文档里的 mermaid 围栏代码块。
 * 返回 [{ from, to, startLine, endLine, code }]：
 *   from/to    —— 含首行围栏与末行围栏的文档下标区间
 *   startLine/endLine —— 围栏行号（1 起）
 *   code       —— 围栏内部的源码文本
 */
export function scanMermaidBlocks(text) {
  const source = String(text || '')
  const lines = source.split('\n')
  const offsets = []
  let pos = 0
  for (const line of lines) {
    offsets.push(pos)
    pos += line.length + 1
  }

  const out = []
  let i = 0
  while (i < lines.length) {
    const m = FENCE_OPEN_RE.exec(lines[i])
    if (!m) {
      i++
      continue
    }
    const fence = m[2]
    const info = `${m[3]}${m[4] ? ` ${m[4]}` : ''}`.trim()
    const closeRe = new RegExp(`^\\s{0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`)
    let close = -1
    for (let j = i + 1; j < lines.length; j++) {
      if (closeRe.test(lines[j])) {
        close = j
        break
      }
    }
    if (close === -1) {
      i++
      continue
    }
    if (isMermaidInfo(info)) {
      const from = offsets[i]
      const to = offsets[close] + lines[close].length
      out.push({
        from,
        to,
        startLine: i + 1,
        endLine: close + 1,
        code: lines.slice(i + 1, close).join('\n'),
      })
    }
    i = close + 1
  }
  return out
}
