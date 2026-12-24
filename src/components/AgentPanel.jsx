import { useCallback, useEffect, useRef, useState } from 'react'
import MessageContent from './MessageContent.jsx'
import UsageBadge from './UsageBadge.jsx'
import ModelIcon from './ModelIcon.jsx'
import { UserIcon } from './Icons.jsx'
import { AGENT_MODES, AGENT_MODE_KEYS, MD_WRITE_MODE_KEYS, buildAgentMessages, buildDshPrompt } from '../ai/agent.js'
import { historyFromMessages, serializeMessages } from '../ai/sessions.js'
import { mergeUsage } from '../ai/usage.js'
import { resolveAsset } from '../lib/asset.js'

/* 通用 AI 文件助手面板：所有非 PDF 文件（代码 / 文本 / HTML / 图片 / 其他类型 / Markdown）都能用。
   - 对话：选中内容后点 解释 / 翻译 / 引导，或直接在输入框提问；
   - Agent：主进程跑「模型 → 工具 → 模型」循环，文本流式显示，工具调用显示成卡片；
   - 写操作（写入/修改/新建目录/重命名/删除）会停在「等待确认」，用户点允许才真正执行。 */

const api = typeof window !== 'undefined' ? window.native : undefined

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

const MAX_ATTACHMENTS = 4
const MAX_IMAGE_BYTES = 8 * 1024 * 1024

function formatSize(size) {
  const n = Number(size) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

const STATUS_TEXT = {
  waiting: '准备中',
  running: '执行中…',
  pending: '等待确认',
  approved: '执行中…',
  done: '完成',
  denied: '已拒绝',
  error: '失败',
}

function ToolBlock({ block, onApprove }) {
  const [open, setOpen] = useState(false)
  const detailParts = []
  if (block.args && Object.keys(block.args).length) {
    detailParts.push(`参数：\n${JSON.stringify(block.args, null, 2)}`)
  }
  if (block.output) detailParts.push(`结果：\n${block.output}`)
  const status = block.status || 'running'
  return (
    <div className={`agent-tool tool-${status}`}>
      <div className="agent-tool-head">
        <span className="agent-tool-tag">{block.mutates ? '写' : '读'}</span>
        <span className="agent-tool-label">{block.label || block.name}</span>
        <span className="agent-tool-summary" title={block.summary}>
          {block.summary}
        </span>
        <span className={`agent-tool-status st-${status}`}>{STATUS_TEXT[status] || status}</span>
      </div>
      {status === 'pending' ? (
        <div className="agent-approval">
          <div className="agent-approval-text">AI 想执行这个操作，需要你确认后才会改动笔记库。</div>
          <div className="agent-approval-actions">
            <button className="btn primary tiny" onClick={() => onApprove(block, true)}>
              允许
            </button>
            <button className="btn ghost tiny" onClick={() => onApprove(block, false)}>
              拒绝
            </button>
          </div>
        </div>
      ) : null}
      {detailParts.length ? (
        <>
          <button className="agent-tool-toggle" onClick={() => setOpen((v) => !v)}>
            {open ? '收起详情' : '查看详情'}
          </button>
          {open ? (
            <pre className="agent-tool-detail">{detailParts.join('\n\n')}</pre>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

export default function AgentPanel({
  session,
  onEnsureSession,
  onUpdateSession,
  onNewSession,
  filePath,
  relPath,
  kind,
  kindLabel,
  selection,
  content,
  settings,
  engine = 'builtin',
  beforeRun,
  onOpenSettings,
  onOpenExternal,
  onNotify,
  onFilesChanged,
  onOpenFile,
}) {
  const initMessages = session?.messages || []
  const [messages, setMessages] = useState(initMessages)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [draft, setDraft] = useState('')
  const [followMode, setFollowMode] = useState(session?.followMode || 'chat')
  const [autoApprove, setAutoApprove] = useState(false)
  const [sessionUsage, setSessionUsage] = useState(session?.usage || null)
  const [attachments, setAttachments] = useState([])
  const attachmentsRef = useRef([])
  const updateAttachments = useCallback((updater) => {
    const prev = attachmentsRef.current || []
    const next = typeof updater === 'function' ? updater(prev) : updater
    attachmentsRef.current = next
    setAttachments(next)
  }, [])
  const listRef = useRef(null)
  const streamRef = useRef(null)
  const historyRef = useRef(historyFromMessages(initMessages, 'agent').slice(-16))
  const followRef = useRef(session?.followMode || 'chat')
  const messagesRef = useRef(initMessages)
  const sessionIdRef = useRef(session?.id || null)
  const sessionUsageRef = useRef(session?.usage || null)

  const latest = useRef({})
  latest.current = {
    filePath,
    relPath,
    kind,
    kindLabel,
    selection,
    content,
    settings,
    beforeRun,
    onOpenSettings,
    onOpenExternal,
    onNotify,
    onFilesChanged,
    onOpenFile,
    onEnsureSession,
    onUpdateSession,
    autoApprove,
  }

  useEffect(() => {
    const node = listRef.current
    if (node) node.scrollTop = node.scrollHeight
  }, [messages, busy])

  const updateMessages = useCallback((updater) => {
    const prev = messagesRef.current
    const next = typeof updater === 'function' ? updater(prev) : updater
    messagesRef.current = next
    setMessages(next)
  }, [])

  /* 把当前会话同步回 App（App 写 sessions.json）：只在发送 / 结束等节点调用，流式过程不写盘 */
  const syncSessionNow = useCallback(() => {
    const sid = sessionIdRef.current
    if (!sid) return
    latest.current.onUpdateSession?.(sid, {
      messages: serializeMessages(messagesRef.current, 'agent'),
      usage: sessionUsageRef.current,
      followMode: followRef.current,
    })
  }, [])

  const patchAssistant = useCallback(
    (assistantId, updater) => {
      updateMessages((prev) =>
        prev.map((item) => (item.id === assistantId ? { ...item, ...updater(item) } : item)),
      )
    },
    [updateMessages],
  )

  const patchTool = useCallback(
    (assistantId, callId, updater) => {
      patchAssistant(assistantId, (item) => ({
        blocks: (item.blocks || []).map((block) =>
          block.type === 'tool' && block.callId === callId ? { ...block, ...updater(block) } : block,
        ),
      }))
    },
    [patchAssistant],
  )

  useEffect(() => {
    if (!api?.agent?.onEvent) return undefined
    const off = api.agent.onEvent((ev) => {
      const ctx = streamRef.current
      if (!ctx || ctx.id !== ev.id) return
      if (ev.type === 'text-delta') {
        ctx.textBuffer += ev.delta
        patchAssistant(ctx.assistantId, (item) => {
          const blocks = [...(item.blocks || [])]
          const last = blocks[blocks.length - 1]
          if (last && last.type === 'text') {
            blocks[blocks.length - 1] = { ...last, text: last.text + ev.delta }
          } else {
            blocks.push({ type: 'text', text: ev.delta })
          }
          return { blocks }
        })
        return
      }
      if (ev.type === 'tool-start') {
        patchAssistant(ctx.assistantId, (item) => ({
          blocks: [
            ...(item.blocks || []),
            {
              type: 'tool',
              callId: ev.callId,
              name: ev.name,
              label: ev.label || ev.name,
              args: ev.args || {},
              summary: ev.summary || '',
              mutates: Boolean(ev.mutates),
              status: ev.needsApproval ? 'waiting' : 'running',
              approvalId: '',
              output: '',
            },
          ],
        }))
        return
      }
      if (ev.type === 'approval-request') {
        patchTool(ctx.assistantId, ev.callId, () => ({
          status: 'pending',
          approvalId: ev.approvalId || '',
        }))
        return
      }
      if (ev.type === 'tool-result') {
        const seen = ctx.results || (ctx.results = new Set())
        if (seen.has(ev.callId)) return
        seen.add(ev.callId)
        patchTool(ctx.assistantId, ev.callId, (block) => ({
          status: ev.ok ? 'done' : ev.denied ? 'denied' : 'error',
          output: ev.output || '',
          summary: ev.summary || block.summary,
        }))
        const info = latest.current
        if (ev.mutated && Array.isArray(ev.paths) && ev.paths.length) {
          info.onFilesChanged?.(ev.paths)
        }
        if (ev.openPath) {
          const base = String(ev.openPath).split(/[\\/]/).pop() || ev.openPath
          info.onNotify?.(`AI 已为你打开 ${base}`)
          info.onOpenFile?.(ev.openPath)
        }
        return
      }
      if (ev.type === 'usage') {
        patchAssistant(ctx.assistantId, () => ({ usage: ev.usage }))
        return
      }
      if (ev.type === 'done') {
        streamRef.current = null
        setBusy(false)
        const text = ctx.textBuffer.trim()
        if (text) {
          historyRef.current.push({ role: 'user', content: ctx.prompt }, { role: 'assistant', content: text })
          if (historyRef.current.length > 16) historyRef.current = historyRef.current.slice(-16)
        }
        if (ev.usage) {
          patchAssistant(ctx.assistantId, () => ({ streaming: false, usage: ev.usage }))
          const nextUsage = mergeUsage(sessionUsageRef.current, ev.usage)
          sessionUsageRef.current = nextUsage
          setSessionUsage(nextUsage)
        } else {
          patchAssistant(ctx.assistantId, () => ({ streaming: false }))
        }
        if (ev.error && !ev.aborted) setError(ev.error)
        syncSessionNow()
      }
    })
    return () => {
      off()
      const ctx = streamRef.current
      if (ctx) {
        streamRef.current = null
        try {
          api.agent.abort(ctx.id)
        } catch {}
      }
    }
  }, [patchAssistant, patchTool, syncSessionNow])

  const failRun = useCallback(
    (assistantId, requestId, message) => {
      if (streamRef.current?.id !== requestId) return
      streamRef.current = null
      setBusy(false)
      setError(message)
      patchAssistant(assistantId, () => ({ streaming: false }))
    },
    [patchAssistant],
  )

  /* 把剪贴板里的图片文件保存到 userData/agent-uploads，并在输入框上方显示缩略图 */
  const addImagesFromFiles = useCallback(
    async (files) => {
      const list = Array.from(files || []).filter((file) => file && /^image\//i.test(file.type || ''))
      if (!list.length) return false
      const info = latest.current
      let room = MAX_ATTACHMENTS - (attachmentsRef.current || []).length
      if (room <= 0) {
        info.onNotify?.(`一条消息最多附带 ${MAX_ATTACHMENTS} 张图片`, 'error')
        return true
      }
      const added = []
      for (const file of list) {
        if (room <= 0) {
          info.onNotify?.(`一条消息最多附带 ${MAX_ATTACHMENTS} 张图片，多余的已忽略`, 'error')
          break
        }
        if (file.size > MAX_IMAGE_BYTES) {
          info.onNotify?.(`图片太大（${formatSize(file.size)}），单张不超过 8 MB`, 'error')
          continue
        }
        try {
          const bytes = new Uint8Array(await file.arrayBuffer())
          const res = await api?.agent?.saveImage?.({
            bytes,
            name: file.name || '粘贴图片',
            mime: file.type || '',
          })
          if (!res?.ok) {
            info.onNotify?.(res?.error || '图片保存失败', 'error')
            continue
          }
          added.push({
            id: uid('img'),
            path: res.path,
            name: res.name || file.name || '图片',
            mime: res.mime || file.type || '',
            size: res.size || bytes.length,
          })
          room -= 1
        } catch (err) {
          info.onNotify?.(`图片处理失败：${err?.message || err}`, 'error')
        }
      }
      if (added.length) {
        updateAttachments((prev) => [...(prev || []), ...added].slice(0, MAX_ATTACHMENTS))
      }
      return true
    },
    [updateAttachments],
  )

  const handlePaste = useCallback(
    (event) => {
      if (streamRef.current) return
      const data = event.clipboardData
      if (!data) return
      const files = []
      if (data.items && data.items.length) {
        for (const item of data.items) {
          if (item && item.kind === 'file' && /^image\//i.test(item.type || '')) {
            const file = item.getAsFile()
            if (file) files.push(file)
          }
        }
      }
      if (!files.length && data.files && data.files.length) {
        for (const file of data.files) if (/^image\//i.test(file.type || '')) files.push(file)
      }
      if (!files.length) return
      event.preventDefault()
      addImagesFromFiles(files)
    },
    [addImagesFromFiles],
  )

  const send = useCallback(
    async ({ mode = 'chat', question = '', images: imageArg } = {}) => {
      if (!api?.agent?.run || streamRef.current) return
      const info = latest.current
      const attached = Array.isArray(imageArg) ? imageArg : []
      const selectedText = String(info.selection?.text || '').trim()
      const asked = String(question || '').trim()
      const continueWithoutSelection = mode === 'continue' && info.kind === 'md'
      if (mode !== 'chat' && !selectedText && !continueWithoutSelection) {
        info.onNotify?.('先在文件里选中一段内容，再点上面的动作', 'error')
        return
      }
      if (mode === 'chat' && !asked && !attached.length) return

      const file = {
        path: info.filePath,
        relPath: info.relPath,
        kind: info.kind,
        kindLabel: info.kindLabel,
        content: info.content || '',
      }
      const askText =
        asked ||
        AGENT_MODES[mode]?.defaultQuestion ||
        (attached.length ? '请查看我附带的图片并回答。' : '')
      const payloadMessages = buildAgentMessages({
        question: askText,
        mode,
        selection: selectedText,
        file,
        history: historyRef.current,
      })
      const prompt = payloadMessages[payloadMessages.length - 1]?.content || ''
      const dshPrompt = buildDshPrompt({
        question: askText,
        mode,
        selection: selectedText,
        file,
        imageCount: attached.length,
      })
      const requestId = uid('agent')
      const userId = uid('m')
      const assistantId = uid('m')
      streamRef.current = { id: requestId, assistantId, prompt, textBuffer: '', results: new Set() }
      setError(null)
      setBusy(true)
      let sid = sessionIdRef.current
      if (!sid) {
        const created = info.onEnsureSession?.()
        sid = created?.id || null
        sessionIdRef.current = sid
      }
      const savedAttachments = attached.map(({ path, name, mime, size }) => ({ path, name, mime, size }))
      updateMessages((prev) => [
        ...prev,
        {
          id: userId,
          role: 'user',
          label: mode === 'chat' ? '提问' : AGENT_MODES[mode]?.label,
          content: mode === 'chat' ? askText : selectedText || askText,
          ...(savedAttachments.length ? { attachments: savedAttachments } : {}),
        },
        { id: assistantId, role: 'assistant', blocks: [], streaming: true },
      ])
      const nextFollow = mode === 'guide' ? 'guide' : 'chat'
      followRef.current = nextFollow
      setFollowMode(nextFollow)
      syncSessionNow()

      // 先把编辑器里还没落盘的修改写进文件，Agent 读到的 / 修改的才是同一份内容
      try {
        await info.beforeRun?.()
      } catch {}

      try {
        const res = await api.agent.run({
          id: requestId,
          messages: payloadMessages,
          dshPrompt,
          images: savedAttachments,
          sessionId: sid,
          autoApprove: Boolean(info.autoApprove),
        })
        if (res && !res.ok && res.error && !res.aborted) {
          failRun(assistantId, requestId, res.error)
        }
      } catch (err) {
        failRun(assistantId, requestId, err?.message || String(err))
      }
    },
    [failRun, syncSessionNow, updateMessages],
  )

  const ask = () => {
    const text = draft.trim()
    const imgs = attachmentsRef.current || []
    if ((!text && !imgs.length) || busy) return
    setDraft('')
    updateAttachments([])
    send({ mode: followRef.current === 'guide' ? 'guide' : 'chat', question: text, images: imgs })
  }

  const removeAttachment = (id) => {
    updateAttachments((prev) => (prev || []).filter((item) => item.id !== id))
  }

  const stop = () => {
    const ctx = streamRef.current
    if (ctx) api?.agent?.abort(ctx.id)
  }

  const newSession = () => {
    if (streamRef.current) return
    updateAttachments([])
    onNewSession?.()
  }

  const approve = async (block, allow) => {
    const ctx = streamRef.current
    if (!ctx || !block.approvalId) return
    patchTool(ctx.assistantId, block.callId, () => ({
      status: allow ? 'approved' : 'denied',
    }))
    try {
      await api.agent.approve(block.approvalId, allow)
    } catch {
      latest.current.onNotify?.('审批发送失败', 'error')
    }
  }

  const copyMessage = async (text) => {
    try {
      await api?.clipboard.writeText(text)
      onNotify?.('已复制到剪贴板')
    } catch {
      onNotify?.('复制失败', 'error')
    }
  }

  const hasSelection = Boolean(selection?.text && selection.text.trim())
  const availableModes = kind === 'md' ? [...AGENT_MODE_KEYS, ...MD_WRITE_MODE_KEYS] : AGENT_MODE_KEYS
  const needsKey =
    settings && !settings.hasKey && !/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(settings.baseUrl || '')

  return (
    <div className="ai-panel agent-panel">
      <div className="ai-toolbar">
        <div className="ai-toolbar-right">
          {engine === 'dsh' ? (
            <span
              className="agent-engine-tag"
              title="使用内置 DeepSeek Harness 引擎：联网搜索、读图、待办计划与多步任务；写操作默认需要你确认"
            >
              dsh 引擎
            </span>
          ) : null}
          {sessionUsage ? <UsageBadge usage={sessionUsage} label="当前会话" compact /> : null}
          {followMode === 'guide' ? (
            <span className="pdf-ai-mode-tag" title="当前是引导模式：追问也会继续用提问方式引导你">
              引导模式
            </span>
          ) : null}
          {messages.length ? (
            <button
              className="btn ghost tiny"
              onClick={newSession}
              disabled={busy}
              title="保留当前会话到历史，开始一个新会话"
            >
              新会话
            </button>
          ) : null}
          <button className="btn ghost tiny" onClick={onOpenSettings}>
            设置
          </button>
        </div>
      </div>

      {needsKey ? (
        <div className="ai-warn">
          还没有配置 API Key。
          <button className="link" onClick={onOpenSettings}>
            去设置
          </button>
        </div>
      ) : null}

      <div className="ai-actions pdf-ai-actions">
        {availableModes.map((key) => {
          const spec = AGENT_MODES[key]
          const canRun = hasSelection || (key === 'continue' && kind === 'md')
          return (
            <button
              key={key}
              className={`chip${key === 'guide' ? ' pdf-ai-guide-chip' : ''}`}
              title={spec.hint}
              disabled={busy || !canRun}
              onClick={() => send({ mode: key, question: '' })}
            >
              {spec.label}
            </button>
          )
        })}
        <label
          className="agent-auto-toggle"
          title="勾选后，本次对话里 AI 修改 / 新建 / 删除文件不再逐次询问；默认每次写操作都要你点「允许」"
        >
          <input
            type="checkbox"
            checked={autoApprove}
            onChange={(event) => setAutoApprove(event.target.checked)}
          />
          自动允许写操作
        </label>
      </div>

      <div className="ai-selection pdf-ai-selection">
        {hasSelection ? (
          <>
            已选中 {selection.text.trim().length} 字：
            <span>{selection.text.replace(/\s+/g, ' ').slice(0, 48)}</span>
          </>
        ) : (
          '选中文本或代码后可点上面的动作；不选也能直接提问，或让 AI 帮你查找、修改、整理文件'
        )}
      </div>

      <div className="ai-messages" ref={listRef}>
        {messages.length ? (
          messages.map((message) => (
            <div key={message.id} className={`msg ${message.role}`}>
              <div className="msg-role">
                <span
                  className={`msg-avatar ${message.role}`}
                  title={message.role === 'user' ? '你' : settings?.model || 'AI 助手'}
                >
                  {message.role === 'user' ? (
                    <UserIcon size={13} />
                  ) : (
                    <ModelIcon model={settings?.model} baseUrl={settings?.baseUrl} size={14} />
                  )}
                </span>
                {message.role === 'user' && message.label && message.label !== '提问' && message.label !== '你' ? (
                  <span className="msg-role-tag">{message.label}</span>
                ) : null}
                {message.streaming ? <span className="msg-caret" /> : null}
              </div>
              {message.role === 'user' ? (
                <div className="msg-body">
                  <div className="msg-text">{message.content}</div>
                  {Array.isArray(message.attachments) && message.attachments.length ? (
                    <div className="msg-attachments">
                      {message.attachments.map((att, index) => (
                        <button
                          key={`${att.path}-${index}`}
                          type="button"
                          className="msg-attachment"
                          title={`${att.name || '图片'}（${formatSize(att.size)}，点击打开）`}
                          onClick={() => att.path && api?.openPath?.(att.path)}
                        >
                          <img src={resolveAsset(att.path)} alt={att.name || '图片'} />
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="msg-body agent-blocks">
                  {(message.blocks || []).map((block, index) =>
                    block.type === 'text' ? (
                      <MessageContent
                        key={`t-${index}`}
                        content={block.text}
                        onOpenExternal={onOpenExternal}
                      />
                    ) : (
                      <ToolBlock key={block.callId || `b-${index}`} block={block} onApprove={approve} />
                    ),
                  )}
                  {!(message.blocks || []).length && message.streaming ? (
                    <div className="agent-thinking">正在思考…</div>
                  ) : null}
                </div>
              )}
              {message.role === 'assistant' &&
              !message.streaming &&
              (message.usage || message.blocks?.some((b) => b.type === 'text')) ? (
                <div className="pdf-ai-msg-foot">
                  {message.usage ? <UsageBadge usage={message.usage} /> : null}
                  {message.blocks?.some((b) => b.type === 'text') ? (
                    <button
                      className="btn ghost tiny"
                      onClick={() =>
                        copyMessage(
                          message.blocks
                            .filter((b) => b.type === 'text')
                            .map((b) => b.text)
                            .join('\n'),
                        )
                      }
                    >
                      复制
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))
        ) : (
          <div className="ai-empty">
            {engine === 'dsh' ? (
              <>
                <p>dsh 引擎（DeepSeek Harness）可以帮你：</p>
                <ul>
                  <li>选中代码或文字 →「解释 / 翻译 / 引导」，或 Markdown 里「润色 / 缩写 / 扩写 / 续写」</li>
                  <li>联网搜索与抓取网页：「查一下 DeepSeek V4 的最新特性，整理成笔记」（第三方网关下自动改用内置本地搜索）</li>
                  <li>直接粘贴截图 / 图片到输入框（最多 4 张，单张 ≤ 8 MB），让模型看图回答</li>
                  <li>查看笔记库里的图片（read_image）与整理文件：「把这几篇论文笔记合并成一篇综述」</li>
                  <li>长任务先列待办再逐步完成；遇到不确定的地方会说明依据与来源</li>
                  <li>写操作默认在只读沙箱里被拦下并弹出确认，允许后才落盘；可勾选「自动允许写操作」</li>
                </ul>
              </>
            ) : (
              <>
                <p>AI 文件助手可以帮你：</p>
                <ul>
                  <li>选中代码或文字 →「解释 / 翻译 / 引导」</li>
                  <li>Markdown 笔记里选中文字 →「润色 / 缩写 / 扩写 / 续写」，确认后写回原文</li>
                  <li>直接提问：这个脚本在做什么？哪里可能出错？</li>
                  <li>用工具管理文件：「新建 notes/总结.md 并总结当前文件」「把 todo 里的条目移到 archive」「把这些文件重命名」</li>
                  <li>写操作会先用卡片请你确认，允许后才落盘</li>
                </ul>
              </>
            )}
          </div>
        )}
        {error ? <div className="ai-error">{error}</div> : null}
      </div>

      <div className="ai-composer">
        {attachments.length ? (
          <div className="ai-attachments">
            {attachments.map((att) => (
              <div className="ai-attachment" key={att.id} title={`${att.name || '图片'}（${formatSize(att.size)}）`}>
                <img src={resolveAsset(att.path)} alt={att.name || '图片'} />
                <button
                  type="button"
                  className="ai-attachment-remove"
                  title="移除这张图片"
                  onClick={() => removeAttachment(att.id)}
                >
                  ×
                </button>
              </div>
            ))}
            <span className="ai-attachments-hint">
              已附带 {attachments.length} 张图片 · 发送时会一起传给模型
            </span>
          </div>
        ) : null}
        <textarea
          value={draft}
          placeholder={
            followMode === 'guide'
              ? '回答导师的问题，或说说你卡在哪一步…（Enter 发送 · Ctrl+Enter 换行 · 可粘贴图片）'
              : '问关于这个文件的问题，或让 AI 创建 / 修改 / 整理文件…（Enter 发送 · Ctrl+Enter 换行 · 可直接粘贴截图 / 图片）'
          }
          rows={3}
          onChange={(event) => setDraft(event.target.value)}
          onPaste={handlePaste}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            if (event.nativeEvent?.isComposing || event.keyCode === 229) return
            if (event.ctrlKey || event.metaKey) {
              event.preventDefault()
              const el = event.currentTarget
              const start = el.selectionStart ?? draft.length
              const end = el.selectionEnd ?? start
              const next = `${draft.slice(0, start)}\n${draft.slice(end)}`
              setDraft(next)
              requestAnimationFrame(() => {
                el.selectionStart = el.selectionEnd = start + 1
                el.scrollTop = el.scrollHeight
              })
              return
            }
            if (event.shiftKey) return
            event.preventDefault()
            ask()
          }}
        />
        <div className="ai-composer-bar">
          <span className="ai-composer-hint">Enter 发送 · Ctrl+Enter 换行</span>
          <div className="ai-composer-right">
            <button
              className="ai-model-chip"
              type="button"
              onClick={onOpenSettings}
              title={`当前模型：${settings?.model || '未配置'}${settings?.baseUrl ? `（${settings.baseUrl}）` : ''}，点击打开 AI 设置`}
            >
              <ModelIcon model={settings?.model} baseUrl={settings?.baseUrl} size={14} />
              <span>{settings?.model || '未配置模型'}</span>
            </button>
            {busy ? (
              <button className="btn ghost" onClick={stop}>
                停止
              </button>
            ) : (
              <button className="btn primary" onClick={ask} disabled={!draft.trim() && !attachments.length}>
                发送
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
