import React, { useEffect, useRef, useState } from 'react'
import { useWorkspaceStore } from './store.js'
import { MarkdownView } from './markdown.jsx'
import { SparkIcon } from './icons.jsx'

function AssistantMessage({ message, vault }) {
  const user = message.role === 'user'
  return React.createElement('div', { className: `al-ai-row ${user ? 'al-ai-row-user' : 'al-ai-row-assistant'}` },
    React.createElement('div', { className: 'al-ai-role' }, user ? '你' : 'AI'),
    React.createElement('div', { className: `al-ai-bubble ${user ? 'al-ai-bubble-user' : 'al-ai-bubble-assistant'}` },
      user
        ? React.createElement('div', { className: 'al-ai-user-text' }, message.text)
        : React.createElement(MarkdownView, {
            content: message.text,
            vault,
            notePath: '',
            className: 'al-ai-markdown',
          }),
    ),
  )
}

export function AssistantPanel({ store }) {
  const state = useWorkspaceStore(store)
  const assistant = state.assistant
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const messagesRef = useRef(null)
  const textareaRef = useRef(null)
  const running = assistant.status === 'running'
  const busy = running || sending
  const messages = assistant.messages || []
  const partial = assistant.text || ''

  useEffect(() => {
    const element = messagesRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [messages, partial, running])

  useEffect(() => {
    if (!running) setSending(false)
  }, [running])

  async function send(event) {
    event?.preventDefault?.()
    const text = draft.trim()
    if (!text || busy) return
    setSending(true)
    setConfirmReset(false)
    const accepted = await store.askAssistant(text)
    if (accepted) setDraft('')
    setSending(false)
    textareaRef.current?.focus()
  }

  function handleKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent?.isComposing) {
      event.preventDefault()
      send(event)
    }
  }

  async function reset() {
    if (!confirmReset) {
      setConfirmReset(true)
      return
    }
    setConfirmReset(false)
    await store.resetAssistant()
    setDraft('')
  }

  return React.createElement('div', { className: 'al-ai-panel' },
    React.createElement('div', { className: 'al-ai-head' },
      React.createElement('div', { className: 'al-ai-title' },
        React.createElement(SparkIcon, { size: 15 }),
        React.createElement('strong', null, 'AI 助手'),
        React.createElement('span', { className: `al-ai-status${running ? ' is-running' : ''}` },
          running ? '回答中…' : '就绪'),
      ),
      React.createElement('button', {
        type: 'button', className: `al-btn al-btn-small${confirmReset ? ' is-active' : ''}`,
        title: confirmReset ? '再点一次清空当前 AI 对话' : '开始新的 AI 对话',
        disabled: running && !messages.length,
        onClick: reset,
      }, confirmReset ? '确认新对话？' : '新对话'),
    ),

    React.createElement('div', { className: 'al-ai-messages', ref: messagesRef, role: 'log', 'aria-label': 'AI 对话记录' },
      messages.length === 0 && !running && React.createElement('div', { className: 'al-ai-welcome' },
        React.createElement('div', { className: 'al-ai-welcome-icon' }, React.createElement(SparkIcon, { size: 24 })),
        React.createElement('strong', null, '学习助手'),
        React.createElement('p', null, '在中间选中一段文字，可以点「解释」「翻译」「引导」或直接提问。也可以在这里连续追问，我会结合笔记库里的笔记、PDF 和批注来回答。'),
        React.createElement('p', { className: 'al-ai-welcome-muted' }, '我能使用学习工作台的阅读工具；修改笔记时仍遵循 DSH 的文件工具与权限。'),
      ),
      messages.map(message => React.createElement(AssistantMessage, { key: message.id, message, vault: state.vault })),
      running && partial.trim() && React.createElement('div', { className: 'al-ai-row al-ai-row-assistant' },
        React.createElement('div', { className: 'al-ai-role' }, 'AI'),
        React.createElement('div', { className: 'al-ai-bubble al-ai-bubble-assistant is-streaming' },
          React.createElement(MarkdownView, {
            content: partial, vault: state.vault, notePath: '', className: 'al-ai-markdown',
          }),
          React.createElement('span', { className: 'al-ai-cursor', 'aria-hidden': true }),
        ),
      ),
      running && !partial.trim() && React.createElement('div', { className: 'al-ai-thinking', role: 'status' },
        React.createElement('span', { className: 'al-spinner' }),
        React.createElement('span', null, '正在阅读、思考或调用学习工具…'),
      ),
      assistant.error && React.createElement('div', { className: 'al-ai-error', role: 'alert' }, assistant.error),
    ),

    React.createElement('form', { className: 'al-ai-composer', onSubmit: send },
      React.createElement('textarea', {
        ref: textareaRef,
        value: draft,
        rows: 2,
        placeholder: '问点什么，或继续追问…',
        'aria-label': '向 AI 助手提问',
        disabled: sending,
        onChange: event => setDraft(event.target.value),
        onKeyDown: handleKeyDown,
      }),
      React.createElement('div', { className: 'al-ai-composer-actions' },
        React.createElement('span', { className: 'al-ai-hint' }, 'Enter 发送 · Shift+Enter 换行'),
        running
          ? React.createElement('button', { type: 'button', className: 'al-btn al-btn-small', onClick: () => store.cancelAssistant() }, '停止')
          : React.createElement('button', {
              type: 'submit', className: 'al-btn al-btn-small al-btn-primary',
              disabled: !draft.trim() || busy,
            }, sending ? '发送中…' : '发送'),
      ),
    ),
  )
}
