/* PDF 阅读助手的提示词与消息构造。
   参考 DeepTutor（HKUDS/DeepTutor）的引导式学习（Guided Learning）设计：
   「解释 / 翻译 / 引导」三种动作各有独立的系统提示，其中「引导」用苏格拉底式提问，
   一次只推进一步、不直接给答案，让用户自己把推导走完。 */

export const PDF_AI_MODES = {
  explain: {
    label: '解释',
    hint: '讲清这段内容在说什么、关键概念和公式',
    defaultQuestion: '请解释我选中的这段内容。',
    rule: `任务：解释用户选中的这段内容。
要求：
1. 先用 1-2 句话说明它在讲什么、解决什么问题；
2. 再拆开解释关键概念、符号、公式或推理步骤，公式用 LaTeX（$...$ 或 $$...$$）；
3. 必要时补一句它在上下文/整篇论文里的作用；
4. 不要整段复述原文，简洁清晰。`,
  },
  translate: {
    label: '翻译',
    hint: '把选中的内容翻译成中文（中文则译成英文）',
    defaultQuestion: '请翻译我选中的这段内容。',
    rule: `任务：翻译用户选中的内容。原文是英文就译成简体中文，原文是中文就译成英文。
要求：
1. 只输出译文，不要加解释或客套；
2. 保留公式、符号、引用编号和段落结构，公式原样保留；
3. 专业术语首次出现时用「中文（English）」标注，之后只用中文。`,
  },
  guide: {
    label: '引导',
    hint: '苏格拉底式提问，一步步引导你自己读懂，不直接给答案',
    defaultQuestion: '请一步步引导我读懂我选中的这段内容，先别直接告诉我答案。',
    rule: `任务：用苏格拉底式引导，一步步帮用户自己读懂这段内容。
严格规则（必须遵守）：
1. 绝对不要直接给出完整答案、最终结论、整段翻译或完整推导过程；
2. 先判断这段内容的核心难点，在内部把理解路径拆成 2-4 个小步骤，但不要把完整推导写出来；
3. 第一次回复只用一句话说明大致路线，然后只提出第一个具体、可回答的小问题，或给一个最小的提示；
4. 之后每轮只推进一步：等用户回答后，再根据回答决定下一步问什么；
5. 用户答错时，指出他卡在哪一步，并给一个更小的提示或反问，不要直接说出正确答案；
6. 用户说「还是不懂」时，把当前步骤再拆细，或换一个更具体的例子；
7. 语气像耐心的导师，每次回复保持简短（通常 2-5 句），结尾留下一个问题让用户继续。`,
  },
}

export const PDF_AI_MODE_KEYS = Object.keys(PDF_AI_MODES)

const MAX_PAGE_CHARS = 6000
const MAX_SELECTION_CHARS = 4000

/** 页面文字太长时，优先截取选中内容附近的窗口 */
export function clipPageText(pageText, selection, limit = MAX_PAGE_CHARS) {
  const text = String(pageText || '').replace(/\s+/g, ' ').trim()
  if (text.length <= limit) return text
  const needle = String(selection || '').replace(/\s+/g, ' ').trim().slice(0, 80)
  const index = needle ? text.indexOf(needle) : -1
  if (index < 0) return `${text.slice(0, limit)}…`
  const half = Math.floor(limit / 2)
  const start = Math.max(0, index - half)
  const end = Math.min(text.length, start + limit)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < text.length ? '…' : ''
  return `${prefix}${text.slice(start, end)}${suffix}`
}

function baseSystem({ fileName, pageNumber, totalPages }) {
  const name = fileName ? `《${fileName}》` : '一份 PDF 文档'
  const pageInfo = pageNumber ? `当前在第 ${pageNumber} 页${totalPages ? ` / 共 ${totalPages} 页` : ''}` : ''
  return `你是 AiNotes 的 PDF 阅读助手，正在帮助用户阅读 ${name}${pageInfo ? `，${pageInfo}` : ''}。

通用要求：
1. 用 Markdown 输出，数学公式用 LaTeX（行内 $...$，独立公式 $$...$$）；
2. 以用户选中的内容和提供的页面原文为主要依据；原文没有的信息要明确说明是补充背景或推测，不要编造；
3. 简洁清晰，不要客套话；解释概念时优先用直观语言。`
}

/**
 * 构造一次 PDF 对话的消息体。
 * mode: explain / translate / guide / chat（默认 chat，自由提问）
 * history: [{ role, content }]，只取最近 8 条
 */
export function buildPdfMessages({
  mode = 'chat',
  question,
  selection,
  pageText,
  pageNumber,
  totalPages,
  fileName,
  history = [],
}) {
  const spec = PDF_AI_MODES[mode]
  const system = spec
    ? `${baseSystem({ fileName, pageNumber, totalPages })}\n\n${spec.rule}`
    : `${baseSystem({ fileName, pageNumber, totalPages })}

任务：回答用户关于这份 PDF 的问题。
要求：
1. 优先依据提供的页面原文与选中内容作答；
2. 问题涉及公式、推导时，把关键步骤写清楚；
3. 不确定的地方明确说不确定。`

  const messages = [{ role: 'system', content: system }]
  for (const item of (Array.isArray(history) ? history : []).slice(-8)) {
    if (item && (item.role === 'user' || item.role === 'assistant') && item.content) {
      messages.push({ role: item.role, content: String(item.content) })
    }
  }

  const selected = String(selection || '').trim().slice(0, MAX_SELECTION_CHARS)
  const page = clipPageText(pageText, selected)
  const ask = String(question || '').trim() || spec?.defaultQuestion || '请帮我理解这部分内容。'
  const parts = []
  if (page) parts.push(`【页面原文】\n${page}`)
  parts.push(`【选中的内容】\n${selected || '（没有选中文字）'}`)
  parts.push(`【用户请求】\n${ask}`)
  messages.push({ role: 'user', content: parts.join('\n\n') })
  return messages
}

/** 面板上给用户看的那条消息的标签 */
export function pdfUserLabel(mode, question, selection) {
  const spec = PDF_AI_MODES[mode]
  if (spec) {
    const snippet = String(selection || '').replace(/\s+/g, ' ').trim().slice(0, 36)
    return snippet ? `${spec.label}：${snippet}${snippet.length >= 36 ? '…' : ''}` : spec.label
  }
  return String(question || '提问').slice(0, 80)
}
