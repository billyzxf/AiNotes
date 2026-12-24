/**
 * DeepSeek Harness（dsh）事件与工具的纯映射逻辑（主进程使用，自测可直接 require）。
 *
 * dsh 的 SDK 通过 stdio JSON-RPC 推送两类消息：
 *   - session.event：会话日志事件（assistant/message、tool/call、tool/result、turn/end …）
 *   - session.status：running / idle
 * 这里只做「把 dsh 的字段翻译成 AiNotes AgentPanel 认识的形状」，不碰进程与 IPC。
 */

'use strict'

const TOOL_META = {
  read: { label: '读取文件', mutates: false },
  read_image: { label: '查看图片', mutates: false },
  write: { label: '写入文件', mutates: true },
  edit: { label: '编辑文件', mutates: true },
  apply_patch: { label: '应用补丁', mutates: true },
  glob: { label: '查找文件', mutates: false },
  grep: { label: '搜索内容', mutates: false },
  web_search: { label: '联网搜索', mutates: false },
  web_fetch: { label: '抓取网页', mutates: false },
  todo_write: { label: '更新待办', mutates: false },
  skill: { label: '加载技能', mutates: false },
  present: { label: '交付文件', mutates: false },
  ask_user_question: { label: '向用户提问', mutates: false },
}

const WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch'])

function clip(value, max = 200) {
  const text = String(value == null ? '' : value)
  if (text.length <= max) return text
  return `${text.slice(0, max)}…`
}

/** 解析工具参数：dsh 的 arguments 是模型原样输出的 JSON 字符串 */
function parseArgs(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** 从补丁文本里找第一个涉及的文件路径（apply_patch 的 input 是 *** Begin Patch 文本） */
function patchPaths(input) {
  const text = String(input || '')
  const out = []
  const re = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm
  let match
  while ((match = re.exec(text)) && out.length < 8) {
    const item = match[1].trim()
    if (item && !out.includes(item)) out.push(item)
  }
  return out
}

function summarizeArgs(name, args) {
  const a = args && typeof args === 'object' ? args : {}
  switch (name) {
    case 'read':
    case 'read_image':
    case 'write':
    case 'edit':
      return clip(a.file_path || '', 120)
    case 'apply_patch': {
      const paths = patchPaths(a.input)
      return clip(paths.join(', ') || '补丁', 120)
    }
    case 'glob':
      return clip(a.pattern || '', 120)
    case 'grep':
      return clip(a.pattern ? `${a.pattern}${a.path ? ` · ${a.path}` : ''}` : '', 120)
    case 'web_search': {
      const list = Array.isArray(a.queries) ? a.queries : a.query ? [a.query] : []
      return clip(list.join(' / '), 120)
    }
    case 'web_fetch':
      return clip(a.url || '', 120)
    case 'todo_write':
      return `${Array.isArray(a.todos) ? a.todos.length : 0} 项待办`
    case 'skill':
      return clip(a.name || '', 80)
    case 'present': {
      const files = Array.isArray(a.files) ? a.files : []
      return clip(files.map((f) => (f && f.path) || f).join(', '), 120)
    }
    case 'ask_user_question': {
      const first = Array.isArray(a.questions) ? a.questions[0] : null
      return clip(first?.question || '', 100)
    }
    default:
      return clip(JSON.stringify(a), 100)
  }
}

/** 工具卡片上展示的标签、摘要、是否写操作 */
function toolMeta(name, args) {
  const base = TOOL_META[name] || { label: name || '工具', mutates: WRITE_TOOLS.has(name) }
  return {
    label: base.label,
    mutates: Boolean(base.mutates),
    summary: summarizeArgs(name, args),
  }
}

/** 把 dsh 的 content 数组（text / reasoning / image / tool-call …）压成纯文本 */
function extractText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
}

/** dsh 的 TokenUsage → AiNotes 的 usage 形状（与 llm.js / UsageBadge 一致） */
function usageFromDsh(raw) {
  const u = raw && typeof raw === 'object' ? raw : {}
  const input = Number(u.inputTokens) || 0
  const cacheRead = Number(u.cacheReadTokens) || 0
  const cacheWrite = Number(u.cacheWriteTokens) || 0
  const output = Number(u.outputTokens) || 0
  const promptTokens = input + cacheRead + cacheWrite
  const total = Number(u.totalTokens) || promptTokens + output
  return {
    promptTokens,
    completionTokens: output,
    totalTokens: total,
    cachedTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    reasoningTokens: Number(u.reasoningTokens) || 0,
    cacheHitRate: promptTokens > 0 ? Math.round((cacheRead / promptTokens) * 1000) / 10 : 0,
    durationMs: 0,
    ttftMs: 0,
    tps: 0,
  }
}

/** turn/end 的结束原因 → 面向用户的错误文案（正常结束返回空串） */
function turnErrorText(reason) {
  const kind = reason && reason.kind
  if (!kind || kind === 'completed') return ''
  if (kind === 'error') {
    const failure = reason.error || {}
    return String(failure.message || failure.code || '模型请求失败')
  }
  if (kind === 'aborted') return '已取消'
  if (kind === 'max-tokens') return ''
  if (kind === 'blocked') return '本轮被阻止，未继续执行'
  if (kind === 'interrupted') return '上一轮被中断'
  return ''
}

/** 审批卡片上的说明：把 dsh 的英文升级原因翻成用户看得懂的话 */
function approvalSummary(reason, toolName) {
  const text = String(reason || '').trim()
  if (!text) return 'AI 请求执行需要确认的操作'
  const match = text.match(/^escalate sandbox to [\w-]+:\s*(.*)$/i)
  if (match) {
    const detail = match[1].trim()
    const label = toolName === 'apply_patch' ? '请求修改笔记库' : '请求写入笔记库'
    return detail ? `${label}：${detail}` : label
  }
  return text
}

/** 写操作成功时，笔记库内被改动的相对路径（用于刷新文件树） */
function mutatedPaths(name, args) {
  const a = args && typeof args === 'object' ? args : {}
  if (name === 'write' || name === 'edit') return a.file_path ? [String(a.file_path)] : []
  if (name === 'apply_patch') return patchPaths(a.input)
  return []
}

/**
 * 新会话但 AiNotes 侧已有旧对话时，把历史压成一段文字带给 dsh。
 * messages 是 OpenAI 形状的数组：system + 历史若干 + 本轮 user；只取中间的历史。
 */
function historyTranscript(messages, limit = 4000) {
  const list = Array.isArray(messages) ? messages : []
  const middle = list.slice(1, Math.max(1, list.length - 1))
  const lines = []
  for (const item of middle) {
    if (!item || (item.role !== 'user' && item.role !== 'assistant')) continue
    const text = String(item.content || '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    lines.push(`${item.role === 'user' ? '用户' : '助手'}：${text.length > 300 ? `${text.slice(0, 300)}…` : text}`)
  }
  if (!lines.length) return ''
  let body = lines.join('\n')
  if (body.length > limit) body = `…${body.slice(-limit)}`
  return `【此前对话（供参考，保持上下文连贯）】\n${body}`
}

module.exports = {
  TOOL_META,
  WRITE_TOOLS,
  clip,
  parseArgs,
  patchPaths,
  summarizeArgs,
  toolMeta,
  extractText,
  usageFromDsh,
  turnErrorText,
  approvalSummary,
  mutatedPaths,
  historyTranscript,
}
