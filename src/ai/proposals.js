/* AI 改笔记的「提案 → 审核」层。
   移植自 DeepTutor deeptutor/notes/proposals.py（Apache-2.0）的设计：
   AI 永远不能直接落盘，只能创建提案；每条提案记下原文快照，
   用户点「接受」时再比对一次，期间用户改过就判冲突、要求重新生成。

   AiNotes 没有 block id，所以锚点用「文本区间 + 原文哈希」：
   区间由 CodeMirror 的 change mapping 跟着编辑平移（见 editor/anchors.js），
   哈希负责在接受那一刻确认「这段文字还是当初 AI 看到的那个样子」。 */

import { selectionRange } from './grounding.js'

export const MAX_PENDING = 100
export const MAX_MARKDOWN = 200000
export const MAX_EXPLANATION = 10000

/** FNV-1a 32 位，够用来判断「这段文字有没有变过」 */
export function hashText(text) {
  const source = String(text ?? '')
  let hash = 0x811c9dc5
  for (let i = 0; i < source.length; i++) {
    hash ^= source.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function makeId() {
  const random = Math.random().toString(36).slice(2, 10)
  return `p_${Date.now().toString(36)}_${random}`
}

/**
 * 创建一条提案。existing 是当前全部提案，用来查重和卡待审上限。
 * 成功返回 { ok: true, proposal }，失败返回 { ok: false, error }。
 */
export function createProposal(input, existing = []) {
  const {
    filePath,
    action = 'rewrite',
    op = 'replace',
    from = 0,
    to = 0,
    originalText = '',
    newText = '',
    explanation = '',
    turnId = '',
  } = input || {}

  if (op !== 'replace' && op !== 'insert') {
    return { ok: false, error: '未知的修改类型' }
  }
  if (!filePath) return { ok: false, error: '还没有打开笔记' }
  if (op === 'replace' && !originalText) {
    return { ok: false, error: '没有选中要替换的原文' }
  }
  if (!String(newText).trim()) {
    return { ok: false, error: 'AI 没有返回可用的内容' }
  }
  if (String(newText).length > MAX_MARKDOWN) return { ok: false, error: '建议内容太长' }
  if (String(explanation).length > MAX_EXPLANATION) return { ok: false, error: '说明太长' }

  // 同一轮对话、同一个区间只留一条，重跑一轮不会刷出重复建议
  if (turnId) {
    const duplicate = existing.find(
      (item) =>
        item.status === 'pending' &&
        item.turnId === turnId &&
        item.filePath === filePath &&
        item.from === from &&
        item.to === to,
    )
    if (duplicate) return { ok: true, proposal: duplicate, duplicate: true }
  }

  const pending = existing.filter((item) => item.status === 'pending').length
  if (pending >= MAX_PENDING) {
    return { ok: false, error: `待审核的建议已满 ${MAX_PENDING} 条，先处理掉一些再继续` }
  }

  return {
    ok: true,
    proposal: {
      id: makeId(),
      filePath,
      action,
      op,
      from,
      to,
      originalText,
      originalHash: hashText(originalText),
      newText: String(newText),
      explanation: String(explanation || ''),
      status: 'pending',
      turnId,
      createdAt: Date.now(),
    },
  }
}

/** 接受前的一次性校验：锚点区间里的文字还是不是当初那个原文 */
export function verifyProposal(proposal, docText) {
  const source = String(docText ?? '')
  if (!proposal) return { ok: false, reason: 'missing' }
  if (proposal.from < 0 || proposal.to > source.length || proposal.to < proposal.from) {
    return { ok: false, reason: 'out-of-range' }
  }
  const current = source.slice(proposal.from, proposal.to)
  if (hashText(current) !== proposal.originalHash) {
    return { ok: false, reason: 'conflict', current }
  }
  return { ok: true }
}

/**
 * 重新打开笔记时用：在当前文档里按原文内容找回区间。
 * 找不到返回 null，调用方应把这条提案标成冲突。
 */
export function relocateProposal(proposal, docText) {
  if (!proposal || !proposal.originalText) return null
  return selectionRange(docText, proposal.originalText)
}

/** 提案的简短标题，用于面板列表 */
export function proposalTitle(proposal) {
  const label = proposal.op === 'insert' ? '插入' : '替换'
  const preview = (proposal.originalText || '').replace(/\s+/g, ' ').trim().slice(0, 18)
  return `${label}${preview ? `：${preview}${preview.length >= 18 ? '…' : ''}` : ''}`
}
