import { useEffect, useRef, useState } from 'react'
import MessageContent from './MessageContent.jsx'
import ProposalCard from './ProposalCard.jsx'
import { EDIT_ACTIONS, EDIT_ACTION_KEYS } from '../ai/actions.js'

/* AI 伴读面板：上面是动作条，中间是对话，下面是待审核的修改建议。 */

function QuoteBadges({ quotes }) {
  if (!quotes || !quotes.length) return null
  const failed = quotes.filter((item) => !item.ok)
  return (
    <div className={`ai-quotes${failed.length ? ' has-fail' : ''}`}>
      {failed.length ? (
        <span title={failed.map((item) => item.quote).join('\n')}>
          {failed.length} 处引文在原文里找不到
        </span>
      ) : (
        <span>{quotes.length} 处引文已核对</span>
      )}
    </div>
  )
}

export default function AiPanel({
  messages,
  proposals,
  busy,
  error,
  selectionText,
  settings,
  onAction,
  onAsk,
  onStop,
  onAccept,
  onDismiss,
  onLocate,
  onOpenSettings,
  onClear,
  onOpenExternal,
}) {
  const [draft, setDraft] = useState('')
  const listRef = useRef(null)

  useEffect(() => {
    const node = listRef.current
    if (node) node.scrollTop = node.scrollHeight
  }, [messages, proposals, busy])

  const submit = () => {
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    onAsk(text)
  }

  const hasSelection = Boolean(selectionText && selectionText.trim())
  const needsKey = settings && !settings.hasKey && !/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(settings.baseUrl || '')

  return (
    <div className="ai-panel">
      <div className="ai-toolbar">
        <span className="ai-model" title={settings?.baseUrl}>
          {settings?.model || '未配置模型'}
        </span>
        <div className="ai-toolbar-right">
          {messages.length ? (
            <button className="btn ghost tiny" onClick={onClear} disabled={busy}>
              清空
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

      <div className="ai-actions">
        {EDIT_ACTION_KEYS.map((key) => {
          const spec = EDIT_ACTIONS[key]
          const disabled = busy || (key === 'continue' ? false : !hasSelection)
          return (
            <button
              key={key}
              className="chip"
              title={spec.hint}
              disabled={disabled}
              onClick={() => onAction(key)}
            >
              {spec.label}
            </button>
          )
        })}
      </div>

      <div className="ai-selection">
        {hasSelection ? (
          <>
            已选中 {selectionText.length} 字：<span>{selectionText.replace(/\s+/g, ' ').slice(0, 40)}</span>
          </>
        ) : (
          '选中笔记里的文字再点动作；不选也可以直接提问'
        )}
      </div>

      <div className="ai-messages" ref={listRef}>
        {messages.length ? (
          messages.map((message) => (
            <div key={message.id} className={`msg ${message.role}`}>
              <div className="msg-role">
                {message.role === 'user' ? message.label || '你' : 'AI'}
                {message.streaming ? <span className="msg-caret" /> : null}
              </div>
              <div className="msg-body">
                {message.role === 'assistant' ? (
                  <MessageContent content={message.content} onOpenExternal={onOpenExternal} />
                ) : (
                  <div className="msg-text">{message.content}</div>
                )}
              </div>
              {message.role === 'assistant' && !message.streaming ? (
                <QuoteBadges quotes={message.quotes} />
              ) : null}
            </div>
          ))
        ) : (
          <div className="ai-empty">
            <p>AI 伴读可以帮你：</p>
            <ul>
              <li>选中一段文字 → 润色 / 缩写 / 扩写 / 续写</li>
              <li>直接提问，AI 会带着选区周围的原文来回答</li>
              <li>所有修改先变成「建议」，你点头才写进笔记</li>
            </ul>
          </div>
        )}

        {proposals.length ? (
          <div className="ai-proposals">
            <div className="ai-proposals-head">待审核的修改（{proposals.length}）</div>
            {proposals.map((proposal) => (
              <ProposalCard
                key={proposal.id}
                proposal={proposal}
                onAccept={onAccept}
                onDismiss={onDismiss}
                onLocate={onLocate}
              />
            ))}
          </div>
        ) : null}

        {error ? <div className="ai-error">{error}</div> : null}
      </div>

      <div className="ai-input">
        <textarea
          value={draft}
          placeholder="问点什么…（Enter 发送，Shift+Enter 换行）"
          rows={3}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              submit()
            }
          }}
        />
        {busy ? (
          <button className="btn ghost" onClick={onStop}>
            停止
          </button>
        ) : (
          <button className="btn primary" onClick={submit} disabled={!draft.trim()}>
            发送
          </button>
        )}
      </div>
    </div>
  )
}
