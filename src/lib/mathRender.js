import katex from 'katex'

/* 公式渲染：统一走 KaTeX，编辑器里的块公式/行内公式和 AI 回复里的公式用同一套参数。
   trust: false —— 不执行 \href、\htmlClass 之类的扩展指令，避免笔记里的公式搞出危险输出。 */

export function renderMathHtml(tex, displayMode = false) {
  const source = String(tex || '').trim()
  if (!source) return { ok: false, html: '', error: '空公式' }
  try {
    const html = katex.renderToString(source, {
      displayMode: !!displayMode,
      throwOnError: true,
      strict: 'ignore',
      trust: false,
      output: 'html',
    })
    return { ok: true, html, error: '' }
  } catch (err) {
    return { ok: false, html: '', error: err?.message || '公式语法有误' }
  }
}
