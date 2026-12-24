/* AI 文件助手的提示词与消息构造。
   和 PDF 阅读助手一样提供「解释 / 翻译 / 引导」三种快捷动作，但这里是面向
   所有文件类型的通用 Agent：模型可以调用工具读写、创建、重命名、删除笔记库内的文件。
   工具本身在 electron/agentTools.js 定义，这里负责把角色、规则、当前文件上下文讲清楚。 */

export const AGENT_MODES = {
  explain: {
    label: '解释',
    hint: '讲清选中内容在说什么、关键概念、逻辑或代码在做什么',
    defaultQuestion: '请解释我选中的这段内容。',
    rule: `任务：解释用户选中的这段内容。
要求：
1. 先用 1-2 句话说明它整体在讲什么、解决什么问题（代码的话说明输入输出与作用）；
2. 再逐点拆开关键概念、符号、公式、逻辑步骤或代码结构，公式用 LaTeX（$...$ 或 $$...$$）；
3. 必要时补一句它在当前文件里的作用；
4. 不要整段复述原文，简洁清晰。`,
  },
  translate: {
    label: '翻译',
    hint: '把选中的内容翻译成中文（中文则译成英文），保留代码与术语',
    defaultQuestion: '请翻译我选中的这段内容。',
    rule: `任务：翻译用户选中的内容。原文是英文就译成简体中文，原文是中文就译成英文。
要求：
1. 只输出译文，不要加解释或客套；代码、命令、标识符保持原样不翻译；
2. 保留公式、符号、引用编号和段落结构；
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
  rewrite: {
    label: '润色',
    hint: '改善选中内容的表达与语病，不改变原意（AI 会用 edit_file 修改，需你确认）',
    defaultQuestion: '请润色我选中的这段内容。',
    rule: `任务：润色用户选中的 Markdown 内容。
要求：
1. 保持原意和信息量不变，只改善措辞、修正语病和标点；
2. 保留原有 Markdown 结构（标题层级、列表、表格、代码块、链接、[[双链]] 都按原样保留）；
3. 用 edit_file 把文件中的选中原文替换为润色后的文本：old_string 必须与选中原文逐字一致且唯一，new_string 是改写后的文本；如果原文不唯一或找不到，就直接在回复里给出改写结果并说明需要手动替换；
4. 不要修改选区以外的内容。`,
  },
  shorten: {
    label: '缩写',
    hint: '保留核心信息、删掉冗余（AI 会用 edit_file 修改，需你确认）',
    defaultQuestion: '请精简我选中的这段内容。',
    rule: `任务：精简用户选中的 Markdown 内容。
要求：
1. 保留核心信息与结论，删掉重复、铺垫和可省的修饰，篇幅明显变短；
2. 保留原有 Markdown 结构（标题层级、列表、表格、代码块、链接、[[双链]] 都按原样保留）；
3. 用 edit_file 把文件中的选中原文替换为精简后的文本：old_string 必须与选中原文逐字一致且唯一，new_string 是改写后的文本；如果原文不唯一或找不到，就直接在回复里给出改写结果并说明需要手动替换；
4. 不要修改选区以外的内容。`,
  },
  expand: {
    label: '扩写',
    hint: '补充细节、论据或例子（AI 会用 edit_file 修改，需你确认）',
    defaultQuestion: '请扩写我选中的这段内容。',
    rule: `任务：扩写用户选中的 Markdown 内容。
要求：
1. 围绕原文主题补充细节、论据或例子，不引入与原文无关的新主题，不编造事实；
2. 保留原有 Markdown 结构（标题层级、列表、表格、代码块、链接、[[双链]] 都按原样保留）；
3. 用 edit_file 把文件中的选中原文替换为扩写后的文本：old_string 必须与选中原文逐字一致且唯一，new_string 是改写后的文本；如果原文不唯一或找不到，就直接在回复里给出改写结果并说明需要手动替换；
4. 不要修改选区以外的内容。`,
  },
  continue: {
    label: '续写',
    hint: '顺着选中内容或当前文件末尾继续往下写（AI 会修改文件，需你确认）',
    defaultQuestion: '请顺着我选中的内容继续往下写；没有选中时，顺着当前文件末尾继续写。',
    rule: `任务：顺着用户选中的内容（没有选中时顺着当前文件末尾）继续往下写。
要求：
1. 衔接自然，不重复原文已有的句子，保持原有风格与 Markdown 结构；
2. 选中了内容时用 edit_file：old_string 为选中的原文，new_string 为「选中原文 + 换行 + 续写内容」；
3. 没有选中内容时用 write_file（mode 设为 "append"）把续写内容追加到当前文件末尾；
4. 只写合理的续写段落，不要改动原文其它部分。`,
  },
}

export const AGENT_MODE_KEYS = ['explain', 'translate', 'guide']
/* Markdown 专用的写作类快捷动作：走工具修改文件，同样需要用户审批 */
export const MD_WRITE_MODE_KEYS = ['rewrite', 'shorten', 'expand', 'continue']

const MAX_CONTEXT_CHARS = 8000
const MAX_SELECTION_CHARS = 4000

/** 当前文件内容太长时，优先保留选区附近的窗口 */
export function clipFileContext(content, selection, limit = MAX_CONTEXT_CHARS) {
  const text = String(content || '')
  if (text.length <= limit) return { text, truncated: false }
  const needle = String(selection || '').trim().slice(0, 80)
  const index = needle ? text.indexOf(needle) : -1
  const start = index >= 0 ? Math.max(0, index - Math.floor(limit * 0.35)) : 0
  const slice = text.slice(start, start + limit)
  const prefix = start > 0 ? '…' : ''
  const suffix = start + limit < text.length ? '…' : ''
  return { text: `${prefix}${slice}${suffix}`, truncated: true }
}

function fileKindHint(kind) {
  if (kind === 'image') {
    return '注意：当前文件是图片，你无法直接查看图像像素内容；可以回答与文件名、格式、文件管理相关的问题，或调用工具处理库内其他文本文件。涉及图片画面内容时请如实说明你看不到图像。'
  }
  if (kind === 'other') {
    return '注意：当前文件是应用无法直接预览的类型（如 Word / Excel / 压缩包等二进制文件），read_file 读不了它；你可以帮用户重命名、移动、删除、用系统方式打开，或处理库内其他文本文件。'
  }
  return ''
}

export function buildAgentSystem({ file, mode = 'chat' } = {}) {
  const name = file?.relPath || file?.path || '当前文件'
  const kindLabel = file?.kindLabel || '文件'
  const modeSpec = AGENT_MODES[mode]
  const extraHint = fileKindHint(file?.kind)
  return `你是 AiNotes 的 AI 文件助手，运行在用户的本地笔记库中。用户当前打开的文件是《${name}》（${kindLabel}）。
你既能回答关于当前文件与选中内容的问题，也能调用工具在笔记库内查找、创建、修改、整理文件。

工具使用规则：
1. 回答当前文件或选中内容的问题时优先直接回答；需要其他文件内容、或不确定文件是否存在时，先调用 list_files / read_file / search_text，不要臆造文件内容或路径。
2. 修改或管理文件必须调用工具：局部修改用 edit_file（old_string 必须与原文完全一致且唯一），新建或整篇重写用 write_file，建目录用 create_folder，重命名/移动用 rename_path，删除用 delete_path，想给用户看某个文件用 open_file。
3. 所有路径使用相对笔记库根目录的路径（用 / 分隔），不要使用绝对路径，不要访问 .ainotes 或笔记库之外的位置。
4. 写操作会先弹给用户确认；若工具返回「用户拒绝了该操作」，不要重试，可以询问原因或给出替代建议。
5. 只有工具返回成功后才能说操作已完成；失败时根据错误信息修正参数，仍失败就向用户说明。
6. 修改代码或文稿时保持原有风格与无关内容不变，修改尽量小而精确。
7. 用中文回答（用户用其他语言时跟随用户），用 Markdown 输出，数学公式用 LaTeX（$...$ 或 $$...$$）。回答文件相关问题时尽量指出涉及的文件路径或行号。
${extraHint ? `\n${extraHint}` : ''}${modeSpec ? `\n\n${modeSpec.rule}` : ''}`
}

/**
 * 构造一次 Agent 对话的初始消息（system + 最近历史 + 本轮 user）。
 * file: { path, relPath, kind, kindLabel, content }，content 只对文本类文件有值。
 * history: [{ role, content }]
 */
export function buildAgentMessages({
  question,
  mode = 'chat',
  selection = '',
  file = {},
  history = [],
}) {
  const spec = AGENT_MODES[mode]
  const messages = [{ role: 'system', content: buildAgentSystem({ file, mode }) }]

  for (const item of (Array.isArray(history) ? history : []).slice(-10)) {
    if (item && (item.role === 'user' || item.role === 'assistant') && item.content) {
      messages.push({ role: item.role, content: String(item.content) })
    }
  }

  const selected = String(selection || '').trim().slice(0, MAX_SELECTION_CHARS)
  const content = String(file?.content || '')
  const isText = content && file?.kind !== 'image' && file?.kind !== 'pdf' && file?.kind !== 'other'
  const ask = String(question || '').trim() || spec?.defaultQuestion || '请帮我看看当前内容。'

  const parts = []
  const header = `【当前文件】${file?.relPath || file?.path || '（未知）'}${file?.kindLabel ? `（${file.kindLabel}）` : ''}`
  parts.push(header)
  if (isText) {
    const clipped = clipFileContext(content, selected)
    parts.push(
      `【当前文件内容${clipped.truncated ? '（节选，完整内容可用 read_file 读取）' : ''}】\n${clipped.text}`,
    )
  }
  if (selected) parts.push(`【选中的内容】\n${selected}`)
  parts.push(`【用户请求】\n${ask}`)
  messages.push({ role: 'user', content: parts.join('\n\n') })
  return messages
}

/**
 * dsh 引擎（DeepSeek Harness）的提示词：dsh 自己有完整的系统提示与工具规范，
 * 这里只把「当前文件 / 选中的内容 / 用户请求 / 快捷动作的额外要求」讲清楚。
 * 文件内容不整段塞进来——dsh 有 read / grep 工具，按需读取即可。
 */
export function buildDshPrompt({ question, mode = 'chat', selection = '', file = {}, imageCount = 0 } = {}) {
  const spec = AGENT_MODES[mode]
  const selected = String(selection || '').trim().slice(0, MAX_SELECTION_CHARS)
  const count = Number(imageCount) > 0 ? Math.floor(Number(imageCount)) : 0
  const parts = []
  parts.push(
    `【当前文件】${file?.relPath || file?.path || '（未知）'}${file?.kindLabel ? `（${file.kindLabel}）` : ''}`,
  )
  if (selected) parts.push(`【选中的内容】\n${selected}`)
  const ask =
    String(question || '').trim() ||
    spec?.defaultQuestion ||
    (count ? '请查看我附带的图片并回答。' : '请帮我看看当前内容。')
  parts.push(`【用户请求】\n${ask}`)
  if (count) {
    parts.push(
      `【附带图片】本轮用户附带了 ${count} 张图片（已作为图片内容直接附在这条消息里），请先查看图片，再结合图片内容回答；不要忽略图片。`,
    )
  }
  if (spec?.rule) parts.push(`【补充要求】\n${spec.rule}`)
  return parts.join('\n\n')
}
