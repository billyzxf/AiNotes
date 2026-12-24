import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { forwardRef } from 'react'
import MessageContent from './MessageContent.jsx'
import UsageBadge from './UsageBadge.jsx'
import ModelIcon from './ModelIcon.jsx'
import { UserIcon } from './Icons.jsx'
import { WEB_AI_MODES, WEB_AI_MODE_KEYS, buildWebMessages, webUserLabel } from '../ai/web.js'
import { historyFromMessages, serializeMessages } from '../ai/sessions.js'
import { mergeUsage } from '../ai/usage.js'

/* 网页阅读助手：右侧面板。解释 / 翻译 / 引导 / 总结本页 + 自由提问，
   每次发送时向主进程取当前网页正文与选区，流式显示回答并记录 token 用量。 */

const api = typeof window !== 'undefined' ? window.native : undefined

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

const WebAiPanel = forwardRef(function WebAiPanel(
  {
    session,
    onEnsureSession,
    onUpdateSession,
    onNewSession,
    settings,
    selection,
    pageInfo,
    getPageText,
    request,
    onRequestConsumed,
    onOpenSettings,
    onOpenExternal,
    onNotify,
  },
  ref,
) {
  const initMessages = session?.messages || []
  const [messages, setMessages] = useState(initMessages)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [draft, setDraft] = useState('')
  const [followMode, setFollowMode] = useState(session?.followMode || 'chat')
  const [sessionUsage, setSessionUsage] = useState(session?.usage || null)
  const listRef = useRef(null)
  const inputRef = useRef(null)
  const streamRef = useRef(null)
  const historyRef = useRef(historyFromMessages(initMessages, 'web').slice(-16))
  const followRef = useRef(session?.followMode || 'chat')
  const lastRequestRef = useRef(0)
  const messagesRef = useRef(initMessages)
  const sessionIdRef = useRef(session?.id || null)
  const sessionUsageRef = useRef(session?.usage || null)

  const latest = useRef({})
  latest.current = {
    settings,
    selection,
    pageInfo,
    getPageText,
    onRequestConsumed,
    onOpenSettings,
    onOpenExternal,
    onNotify,
    onEnsureSession,
    onUpdateSession,
  }

  const updateMessages = useCallback((updater) => {
    const prev = messagesRef.current
    const next = typeof updater === 'function' ? updater(prev) : updater
    messagesRef.current = next
    setMessages(next)
  }, [])

  const syncSessionNow = useCallback(() => {
    const sid = sessionIdRef.current
    if (!sid) return
    latest.current.onUpdateSession?.(sid, {
      messages: serializeMessages(messagesRef.current, 'web'),
      usage: sessionUsageRef.current,
      followMode: followRef.current,
    })
  }, [])

  useEffect(() => {
    const node = listRef.current
    if (node) node.scrollTop = node.scrollHeight
  }, [messages, busy])

  useEffect(() => {
    if (!api?.ai) return undefined
    const offChunk = api.ai.onChunk(({ id, delta }) => {
      const ctx = streamRef.current
      if (!ctx || ctx.id !== id) return
      ctx.buffer += delta
      updateMessages((prev) =>
        prev.map((item) => (item.id === ctx.assistantId ? { ...item, content: ctx.buffer } : item)),
      )
    })
    const offDone = api.ai.onDone((payload) => {
      const ctx = streamRef.current
      if (!ctx || ctx.id !== payload.id) return
      streamRef.current = null
      setBusy(false)
      const text = ctx.buffer
      if (text.trim()) historyRef.current.push({ role: 'assistant', content: text })
      if (historyRef.current.length > 16) historyRef.current = historyRef.current.slice(-16)
      const usage = payload.usage || null
      if (usage) {
        const nextUsage = mergeUsage(sessionUsageRef.current, usage)
        sessionUsageRef.current = nextUsage
        setSessionUsage(nextUsage)
      }
      updateMessages((prev) =>
        prev.map((item) =>
          item.id === ctx.assistantId
            ? { ...item, content: text, streaming: false, ...(usage ? { usage } : {}) }
            : item,
        ),
      )
      if (!payload.ok && payload.error && !payload.aborted) setError(payload.error)
      syncSessionNow()
    })
    return () => {
      offChunk()
      offDone()
      const ctx = streamRef.current
      if (ctx) {
        streamRef.current = null
        try {
          api.ai.abort(ctx.id)
        } catch {}
      }
    }
  }, [updateMessages, syncSessionNow])

  const send = useCallback(
    async ({ mode = 'chat', question = '', selectionOverride } = {}) => {
      if (!api?.ai || streamRef.current) return
      const info = latest.current
      const sel = selectionOverride !== undefined ? selectionOverride : info.selection
      const selectedText = String(sel || '').trim()
      const askText = String(question || '').trim()
      if (mode !== 'chat' && mode !== 'summarize' && !selectedText) {
        info.onNotify?.('先在网页里选中一段文字，再点上面的动作', 'error')
        return
      }
      if (mode === 'chat' && !askText) return

      let pageText = ''
      try {
        pageText = (await info.getPageText?.()) || ''
      } catch {
        pageText = ''
      }
      if (streamRef.current) return

      const page = info.pageInfo || {}
      const payloadMessages = buildWebMessages({
        mode,
        question: askText,
        selection: selectedText,
        pageText,
        pageUrl: page.url,
        pageTitle: page.title,
        history: historyRef.current,
      })
      const prompt = payloadMessages[payloadMessages.length - 1]?.content || ''
      historyRef.current.push({ role: 'user', content: prompt })
      if (historyRef.current.length > 16) historyRef.current = historyRef.current.slice(-16)

      const requestId = uid('webai')
      const userId = uid('m')
      const assistantId = uid('m')
      streamRef.current = { id: requestId, assistantId, buffer: '', mode }
      setError(null)
      setBusy(true)
      let sid = sessionIdRef.current
      if (!sid) {
        const created = info.onEnsureSession?.()
        sid = created?.id || null
        sessionIdRef.current = sid
      }
      const userContent =
        mode === 'chat' ? askText : mode === 'summarize' ? '总结当前网页' : selectedText
      updateMessages((prev) => [
        ...prev,
        {
          id: userId,
          role: 'user',
          label: webUserLabel(mode, askText, selectedText),
          content: userContent,
        },
        { id: assistantId, role: 'assistant', content: '', streaming: true },
      ])
      const nextFollow = mode === 'guide' ? 'guide' : 'chat'
      followRef.current = nextFollow
      setFollowMode(nextFollow)
      syncSessionNow()

      try {
        const res = await api.ai.chat({ id: requestId, messages: payloadMessages })
        if (res && !res.ok && res.error && streamRef.current?.id === requestId) {
          streamRef.current = null
          setBusy(false)
          setError(res.error)
          historyRef.current.pop()
          updateMessages((prev) =>
            prev.map((item) => (item.id === assistantId ? { ...item, streaming: false } : item)),
          )
          syncSessionNow()
        }
      } catch (err) {
        if (streamRef.current?.id === requestId) {
          streamRef.current = null
          setBusy(false)
          setError(err?.message || String(err))
          historyRef.current.pop()
          updateMessages((prev) =>
            prev.map((item) => (item.id === assistantId ? { ...item, streaming: false } : item)),
          )
          syncSessionNow()
        }
      }
    },
    [updateMessages, syncSessionNow],
  )

  /* 页面浮条 / 右键菜单发起的动作：解释 / 翻译 / 引导直接发送，「问 AI」聚焦输入框 */
  useEffect(() => {
    if (!request || !request.seq || lastRequestRef.current === request.seq) return
    lastRequestRef.current = request.seq
    if (request.action === 'ask') {
      requestAnimationFrame(() => inputRef.current?.focus())
      latest.current.onRequestConsumed?.()
      return
    }
    if (streamRef.current) {
      latest.current.onNotify?.('AI 正在回答，先等它说完', 'error')
      latest.current.onRequestConsumed?.()
      return
    }
    const nextFollow = request.action === 'guide' ? 'guide' : 'chat'
    followRef.current = nextFollow
    setFollowMode(nextFollow)
    send({ mode: request.action, question: '', selectionOverride: request.text })
    latest.current.onRequestConsumed?.()
  }, [request, send])

  useImperativeHandle(
    ref,
    () => ({
      runAction(mode, selectionOverride) {
        if (streamRef.current) {
          latest.current.onNotify?.('AI 正在回答，先等它说完', 'error')
          return false
        }
        const nextFollow = mode === 'guide' ? 'guide' : 'chat'
        followRef.current = nextFollow
        setFollowMode(nextFollow)
        send({ mode, question: '', selectionOverride })
        return true
      },
      focusInput() {
        inputRef.current?.focus()
      },
    }),
    [send],
  )

  const ask = () => {
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    send({ mode: followRef.current === 'guide' ? 'guide' : 'chat', question: text })
  }

  const stop = () => {
    const ctx = streamRef.current
    if (ctx) api?.ai.abort(ctx.id)
  }

  const newSession = () => {
    if (streamRef.current) return
    onNewSession?.()
  }

  const copyMessage = async (text) => {
    try {
      await api?.clipboard.writeText(text)
      onNotify?.('已复制到剪贴板')
    } catch {
      onNotify?.('复制失败', 'error')
    }
  }

  const selectedText = String(selection || '').trim()
  const hasSelection = Boolean(selectedText)
  const needsKey =
    settings && !settings.hasKey && !/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(settings.baseUrl || '')

  return (
    <div className="ai-panel web-ai-panel">
      <div className="ai-toolbar">
        <div className="ai-toolbar-right">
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
        {WEB_AI_MODE_KEYS.map((key) => {
          const spec = WEB_AI_MODES[key]
          const canRun = key === 'summarize' || hasSelection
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
      </div>

      <div className="ai-selection pdf-ai-selection">
        {hasSelection ? (
          <>
            已选中 {selectedText.length} 字：
            <span>{selectedText.replace(/\s+/g, ' ').slice(0, 48)}</span>
          </>
        ) : (
          '在网页中选中文字后点上面的动作；不选也能直接提问，AI 会结合当前网页正文回答'
        )}
      </div>

      <div className="ai-messages" ref={listRef}>
        {messages.length ? (
          messages.map((message) => (
            <div key={message.id} className={`msg ${message.role}`}>
              <div className="msg-role">
                <span
                  className={`msg-avatar ${message.role}`}
                  title={message.role === 'user' ? '你' : settings?.model || 'AI'}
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
              <div className="msg-body">
                {message.role === 'assistant' ? (
                  <MessageContent content={message.content} onOpenExternal={onOpenExternal} />
                ) : (
                  <div className="msg-text">{message.content}</div>
                )}
              </div>
              {message.role === 'assistant' && !message.streaming && (message.content || message.usage) ? (
                <div className="pdf-ai-msg-foot">
                  {message.usage ? <UsageBadge usage={message.usage} /> : null}
                  {message.content ? (
                    <button className="btn ghost tiny" onClick={() => copyMessage(message.content)}>
                      复制
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))
        ) : (
          <div className="ai-empty">
            <p>网页阅读助手可以帮你：</p>
            <ul>
              <li>选中网页文字 →「解释 / 翻译 / 引导」</li>
              <li>点「总结本页」：用要点梳理当前网页的主要内容</li>
              <li>不选也能直接提问，AI 会带上当前网页正文（过长时截取节选）</li>
              <li>在网页里选中文字会浮出快捷按钮，右键菜单里也有「问 AI」</li>
            </ul>
          </div>
        )}
        {error ? <div className="ai-error">{error}</div> : null}
      </div>

      <div className="ai-composer">
        <textarea
          ref={inputRef}
          value={draft}
          placeholder={
            followMode === 'guide'
              ? '回答导师的问题，或说说你卡在哪一步…（Enter 发送 · Ctrl+Enter 换行）'
              : '问点关于这个网页的问题…（Enter 发送 · Ctrl+Enter 换行）'
          }
          rows={3}
          onChange={(event) => setDraft(event.target.value)}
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
              <button className="btn primary" onClick={ask} disabled={!draft.trim()}>
                发送
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
})

export default WebAiPanel
