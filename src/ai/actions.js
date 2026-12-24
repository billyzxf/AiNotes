/* 三动作协议 + 续写 + 提问。
   移植自 DeepTutor deeptutor/co_writer/edit_agent.py（Apache-2.0）的动作设计：
   每个动作只做一件事，提示词里明确「只输出改写后的正文」，
   这样模型返回的东西可以直接当替换文本用，不需要再解析。 */

import { groundedPrompt } from './grounding.js'

export const EDIT_ACTIONS = {
  rewrite: {
    label: '润色',
    hint: '改善表达、修正语病，不改变原意',
    verb: '润色',
    rule: '保持原意和信息量不变，只改善措辞、修正语病和标点。',
  },
  shorten: {
    label: '缩写',
    hint: '保留核心信息，删掉冗余',
    verb: '精简',
    rule: '保留核心信息与结论，删掉重复、铺垫和可省的修饰，篇幅明显变短。',
  },
  expand: {
    label: '扩写',
    hint: '补充细节、论据、例子',
    verb: '扩写',
    rule: '围绕原文主题补充细节、论据或例子，不引入与原文无关的新主题。',
  },
  continue: {
    label: '续写',
    hint: '顺着选中内容往下写',
    verb: '续写',
    rule: '顺着选中内容继续往下写，衔接自然，不要重复原文已有的句子。',
  },
}

export const EDIT_ACTION_KEYS = Object.keys(EDIT_ACTIONS)

const EDIT_SYSTEM = `你是一位严谨的中文写作编辑。用户会给你一段「选中的原文」以及它周围的「上下文」。
你的任务：{verb}选中的原文。

要求：
1. {rule}
2. 只输出改写后的正文。不要输出解释、客套、引号、代码块围栏或「以下是……」这类前后缀。
3. 保留原文的 Markdown 结构：标题层级、列表、表格、代码块、链接、[[双链]] 都按原样保留。
4. 不要编造原文里没有的事实。
5. 输出必须能直接替换选中的原文。`

const CHAT_SYSTEM = `你是 AiNotes 的 AI 伴读助手，用户正在写 Markdown 笔记。

要求：
1. 用 Markdown 输出，标题、列表、代码块、表格都可以用。
2. 引用笔记原文时，用 > 引用块原样摘录，不要改写引文内容。
3. 原文里没有的信息，明确说不确定，不要编造。
4. 简洁优先，不要客套话。`

/** 编辑动作的消息体：system 说明动作，user 给选区与上下文 */
export function buildEditMessages({ action, selection, text, instruction }) {
  const spec = EDIT_ACTIONS[action] || EDIT_ACTIONS.rewrite
  const system = EDIT_SYSTEM.replace('{verb}', spec.verb).replace('{rule}', spec.rule)
  const user = groundedPrompt({ selection, text })
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]
  if (instruction && instruction.trim()) {
    messages.push({ role: 'user', content: `额外要求：${instruction.trim()}` })
  }
  return messages
}

/** 自由提问：带上选区与上下文，再接上历史对话 */
export function buildChatMessages({ question, selection, text, history = [] }) {
  const messages = [{ role: 'system', content: CHAT_SYSTEM }]
  for (const item of history.slice(-8)) {
    if (item && (item.role === 'user' || item.role === 'assistant') && item.content) {
      messages.push({ role: item.role, content: item.content })
    }
  }
  messages.push({
    role: 'user',
    content: groundedPrompt({ selection, text, question: String(question || '').trim() }),
  })
  return messages
}

/** 清洗模型输出：去掉思考标签和整体包裹的代码围栏，让结果能直接替换原文 */
export function cleanModelText(raw) {
  let out = String(raw ?? '')
  out = out.replace(/<think>[\s\S]*?<\/think>/gi, '')
  out = out.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
  const fenced = /^\s*```[a-zA-Z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/.exec(out)
  if (fenced) out = fenced[1]
  return out.replace(/^\s*\n/, '').replace(/\s+$/, '')
}
