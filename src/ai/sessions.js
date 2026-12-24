/* AI 会话历史的纯逻辑（渲染进程与自测共用）。
   会话持久化在 userData/sessions.json（主进程读写），结构：
   {
     id, title, workspaceRoot, filePath, relPath,
     kind: 'agent' | 'pdf' | 'web',
     createdAt, updatedAt, messages, usage, followMode
   }
   - messages 存「界面上看到的消息」：user 带 label/content，assistant 在 agent 会话里是 blocks
     （text / tool），在 pdf 会话里是 content 字符串；
   - 发给模型的历史由 messages 推导（historyFromMessages），只取有正文的部分。 */

export const SESSION_LIMIT = 300

export function relPathOf(root, filePath) {
  if (!filePath) return ''
  if (root && filePath.toLowerCase().startsWith(String(root).toLowerCase())) {
    return filePath.slice(root.length).replace(/^[\\/]/, '')
  }
  return filePath.split(/[\\/]/).pop() || filePath
}

export function baseName(p) {
  if (!p) return ''
  return String(p).split(/[\\/]/).pop() || String(p)
}

/** 会话标题：第一条用户消息的前 34 个字；没有就退回页面标题 / 文件名 */
export function deriveTitle(messages, filePath, fallback) {
  for (const item of Array.isArray(messages) ? messages : []) {
    if (item && item.role === 'user' && item.content) {
      const text = String(item.content).replace(/\s+/g, ' ').trim()
      if (text) return text.length > 34 ? `${text.slice(0, 34)}…` : text
    }
  }
  return String(fallback || '').trim() || baseName(filePath) || '新会话'
}

const FINAL_TOOL_STATUS = new Set(['done', 'denied', 'error'])

/** 持久化前清理：去掉流式中间态、空回复、审批句柄，未完成的工具调用标成失败 */
export function serializeMessages(messages, kind = 'agent') {
  const out = []
  for (const item of Array.isArray(messages) ? messages : []) {
    if (!item || (item.role !== 'user' && item.role !== 'assistant')) continue
    if (item.role === 'user') {
      const attachments = []
      for (const att of Array.isArray(item.attachments) ? item.attachments : []) {
        if (!att || typeof att !== 'object' || !att.path) continue
        attachments.push({
          path: String(att.path),
          name: String(att.name || ''),
          mime: String(att.mime || ''),
          size: Number(att.size) > 0 ? Number(att.size) : 0,
        })
      }
      out.push({
        id: item.id || '',
        role: 'user',
        label: item.label || '',
        content: String(item.content || ''),
        ...(attachments.length ? { attachments } : {}),
      })
      continue
    }
    if (kind === 'pdf' || kind === 'web') {
      const content = String(item.content || '')
      if (!content.trim()) continue
      out.push({
        id: item.id || '',
        role: 'assistant',
        content,
        ...(item.usage ? { usage: item.usage } : {}),
      })
      continue
    }
    const blocks = []
    for (const block of Array.isArray(item.blocks) ? item.blocks : []) {
      if (!block) continue
      if (block.type === 'text') {
        if (block.text) blocks.push({ type: 'text', text: String(block.text) })
      } else if (block.type === 'tool') {
        blocks.push({
          type: 'tool',
          callId: block.callId || '',
          name: block.name || '',
          label: block.label || block.name || '',
          args: block.args && typeof block.args === 'object' ? block.args : {},
          summary: block.summary || '',
          mutates: Boolean(block.mutates),
          status: FINAL_TOOL_STATUS.has(block.status) ? block.status : 'error',
          output: String(block.output || ''),
        })
      }
    }
    if (!blocks.length) continue
    out.push({
      id: item.id || '',
      role: 'assistant',
      blocks,
      ...(item.usage ? { usage: item.usage } : {}),
    })
  }
  return out
}

/** 从持久化的消息里推导发给模型的对话历史（只保留文字，工具过程不进上下文） */
export function historyFromMessages(messages, kind = 'agent') {
  const out = []
  for (const item of Array.isArray(messages) ? messages : []) {
    if (!item) continue
    if (item.role === 'user') {
      const count = Array.isArray(item.attachments) ? item.attachments.length : 0
      const text = String(item.content || '')
      if (text || count) {
        const note = count ? `${text ? '\n' : ''}（附带 ${count} 张图片）` : ''
        out.push({ role: 'user', content: `${text || '请查看我附带的图片。'}${note}` })
      }
      continue
    }
    if (item.role !== 'assistant') continue
    let text = ''
    if (kind === 'pdf' || kind === 'web' || !Array.isArray(item.blocks)) {
      text = String(item.content || '').trim()
    } else {
      text = item.blocks
        .filter((block) => block && block.type === 'text' && block.text)
        .map((block) => block.text)
        .join('\n')
        .trim()
    }
    if (text) out.push({ role: 'assistant', content: text })
  }
  return out
}

/** 读盘后的防御性清洗：丢掉缺字段的记录，补默认值 */
export function sanitizeSessions(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    if (!item.id || !item.filePath) continue
    const kind = item.kind === 'pdf' ? 'pdf' : item.kind === 'web' ? 'web' : 'agent'
    const messages = serializeMessages(Array.isArray(item.messages) ? item.messages : [], kind)
    out.push({
      id: String(item.id),
      title: String(item.title || '') || deriveTitle(messages, item.filePath, item.pageTitle),
      workspaceRoot: String(item.workspaceRoot || ''),
      filePath: String(item.filePath),
      relPath: String(item.relPath || '') || relPathOf(item.workspaceRoot, item.filePath),
      ...(kind === 'web'
        ? {
            url: String(item.url || item.filePath || ''),
            pageTitle: String(item.pageTitle || ''),
          }
        : {}),
      kind,
      createdAt: Number(item.createdAt) || Number(item.updatedAt) || Date.now(),
      updatedAt: Number(item.updatedAt) || Number(item.createdAt) || Date.now(),
      messages,
      usage: item.usage && typeof item.usage === 'object' ? item.usage : null,
      followMode: item.followMode === 'guide' ? 'guide' : 'chat',
    })
  }
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  return out.slice(0, SESSION_LIMIT)
}

export function newSessionRecord({ workspaceRoot, filePath, kind, url, pageTitle, relPath }) {
  const now = Date.now()
  return {
    id: `s_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    title: '',
    workspaceRoot: workspaceRoot || '',
    filePath,
    relPath: relPath || relPathOf(workspaceRoot, filePath),
    kind: kind === 'pdf' ? 'pdf' : kind === 'web' ? 'web' : 'agent',
    ...(kind === 'web' ? { url: url || filePath, pageTitle: pageTitle || '' } : {}),
    createdAt: now,
    updatedAt: now,
    messages: [],
    usage: null,
    followMode: 'chat',
  }
}
