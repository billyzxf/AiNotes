import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { LearningError, assertVault } from './core.js'

const STORE_VERSION = 1

function transcriptPath(vault) {
  return path.join(assertVault(vault), '.ainotes', 'learning', 'assistant.json')
}

function readTranscript(vault) {
  const file = transcriptPath(vault)
  if (!fs.existsSync(file)) return { sessionId: null, messages: [] }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!parsed || parsed.version !== STORE_VERSION || !Array.isArray(parsed.messages)) {
      return { sessionId: null, messages: [] }
    }
    return {
      sessionId: typeof parsed.sessionId === 'string' && parsed.sessionId ? parsed.sessionId : null,
      messages: parsed.messages.filter(message =>
        message && (message.role === 'user' || message.role === 'assistant')
        && typeof message.text === 'string').map(message => ({
          id: typeof message.id === 'string' ? message.id : crypto.randomUUID(),
          role: message.role,
          text: message.text,
          at: Number(message.at) || Date.now(),
        })),
    }
  } catch {
    return { sessionId: null, messages: [] }
  }
}

function writeTranscript(vault, state) {
  const file = transcriptPath(vault)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(temp, JSON.stringify({
    version: STORE_VERSION,
    sessionId: state.sessionId || null,
    messages: state.messages,
  }, null, 2), 'utf8')
  fs.renameSync(temp, file)
}

function newMessageId() {
  return `m_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`
}

function errorText(error) {
  return error?.message || String(error)
}

/**
 * A small, workspace-owned learning assistant powered by the real DSH Agent
 * registry. The main DSH Conversation UI is not reused (it is session-slot
 * scoped); this service keeps a dedicated agent per vault, streams its text
 * through the ordinary agent events, and persists the visible transcript
 * beside the other learning state.
 */
export function createAssistantService(ctx) {
  const states = new Map()

  function loadState(vault) {
    const root = assertVault(vault)
    if (states.has(root)) return states.get(root)
    const saved = readTranscript(root)
    const state = {
      vault: root,
      sessionId: saved.sessionId,
      messages: saved.messages,
      handle: null,
      loading: null,
      status: 'idle',
      text: '',
      attemptId: null,
      attemptText: '',
      error: '',
      cancelRequested: false,
      run: null,
    }
    states.set(root, state)
    return state
  }

  function persist(state) {
    try { writeTranscript(state.vault, state) } catch (error) {
      try { ctx.logger?.warn?.('ainotes-learning assistant transcript save failed', error) } catch {}
    }
  }

  function combinedText(state) {
    const pieces = []
    if (state.text.trim()) pieces.push(state.text.trim())
    if (state.attemptText.trim()) pieces.push(state.attemptText.trim())
    return pieces.join('\n\n')
  }

  function selectionOptions() {
    const service = ctx.get('agentDefaultModel')
    const selection = service?.currentSelection?.()
    if (!selection?.provider || !selection?.model) {
      throw new LearningError('当前 DSH 没有可用的默认模型，请先在 DSH 中配置模型。', 'NO_MODEL', 503)
    }
    return {
      provider: selection.provider,
      model: selection.model,
      ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
    }
  }

  async function ensureAgent(state) {
    if (state.handle?.agent) return state.handle
    if (state.loading) return state.loading
    state.loading = (async () => {
      try {
        const agentOptions = selectionOptions()
        let handle = null
        if (state.sessionId) {
          try {
            handle = await ctx.agents.resume({ resumeSessionId: state.sessionId, agentOptions })
          } catch {
            handle = null
          }
        }
        if (!handle) {
          if (!state.sessionId) state.sessionId = crypto.randomUUID()
          try {
            handle = await ctx.agents.create({
              sessionId: state.sessionId,
              agentOptions,
              meta: { cwd: state.vault },
            })
          } catch {
            state.sessionId = crypto.randomUUID()
            handle = await ctx.agents.create({
              sessionId: state.sessionId,
              agentOptions,
              meta: { cwd: state.vault },
            })
          }
        }
        state.handle = handle
        try { ctx.permissionPresets?.set?.(handle.agent.session, 'workspace-write') } catch {}
        try { ctx.approval?.setPolicy?.(handle.agent, 'never') } catch {}
        persist(state)
        return handle
      } finally {
        state.loading = null
      }
    })()
    return state.loading
  }

  function onStream(payload) {
    for (const state of states.values()) {
      if (state.handle?.agent !== payload.agent) continue
      const frame = payload.frame
      if (!frame) continue
      if (frame.type === 'start') {
        state.attemptId = frame.attemptId
        state.attemptText = ''
      } else if (frame.type === 'chunk' && frame.attemptId === state.attemptId) {
        if (frame.chunk?.type === 'text-delta' && typeof frame.chunk.text === 'string') {
          state.attemptText += frame.chunk.text
        }
      } else if (frame.type === 'end' && frame.attemptId === state.attemptId) {
        if (frame.outcome?.kind === 'committed' && state.attemptText.trim()) {
          state.text = state.text.trim()
            ? `${state.text.trim()}\n\n${state.attemptText.trim()}`
            : state.attemptText.trim()
        }
        state.attemptText = ''
        state.attemptId = null
      }
    }
  }

  async function runAssistant(state, prompt) {
    try {
      const handle = await ensureAgent(state)
      await handle.agent.followup({
        content: [{ type: 'text', text: prompt }],
        source: { kind: 'user' },
      })
      await handle.agent.whenIdle()
      const finalText = combinedText(state).trim()
      if (finalText) {
        state.messages.push({ id: newMessageId(), role: 'assistant', text: finalText, at: Date.now() })
      } else if (state.cancelRequested) {
        state.error = '已停止生成。'
      } else if (!state.error) {
        state.error = '助手没有返回文字。'
      }
      state.text = ''
      state.attemptText = ''
      state.attemptId = null
      state.status = 'idle'
    } catch (error) {
      const partial = combinedText(state).trim()
      if (partial) {
        state.messages.push({ id: newMessageId(), role: 'assistant', text: partial, at: Date.now() })
      }
      state.text = ''
      state.attemptText = ''
      state.attemptId = null
      state.status = 'idle'
      state.error = errorText(error)
    } finally {
      state.run = null
      persist(state)
    }
  }

  async function ask(vault, prompt) {
    const state = loadState(vault)
    const text = typeof prompt === 'string' ? prompt.trim() : ''
    if (!text) throw new LearningError('请输入要问 AI 的内容', 'EMPTY_PROMPT')
    if (state.status === 'running') {
      throw new LearningError('上一条回答还在生成中，请稍候或先点停止。', 'BUSY', 409)
    }
    await ensureAgent(state)
    state.messages.push({ id: newMessageId(), role: 'user', text, at: Date.now() })
    persist(state)
    state.status = 'running'
    state.text = ''
    state.attemptText = ''
    state.attemptId = null
    state.error = ''
    state.cancelRequested = false
    state.run = runAssistant(state, text)
    return { accepted: true }
  }

  function status(vault) {
    const state = loadState(vault)
    let toolCalls = []
    try {
      const events = state.handle?.agent?.session?.ownEvents?.() || []
      toolCalls = [...new Set(events.filter(event => event?.type === 'tool/call').map(event => event?.data?.name).filter(Boolean))]
    } catch {}
    return {
      status: state.status,
      text: combinedText(state),
      error: state.error,
      messages: state.messages,
      toolCalls,
    }
  }

  function history(vault) {
    return { messages: loadState(vault).messages }
  }

  function cancel(vault) {
    const state = loadState(vault)
    if (state.status !== 'running' || !state.handle?.agent) return { cancelled: false }
    state.cancelRequested = true
    try { state.handle.agent.cancel({ kind: 'user' }) } catch {}
    return { cancelled: true }
  }

  async function reset(vault) {
    const state = loadState(vault)
    if (state.status === 'running') {
      try { state.handle?.agent?.cancel({ kind: 'user' }) } catch {}
      try { await state.run } catch {}
    }
    const old = state.handle
    state.handle = null
    state.status = 'idle'
    state.sessionId = null
    state.messages = []
    state.text = ''
    state.attemptText = ''
    state.attemptId = null
    state.error = ''
    state.cancelRequested = false
    persist(state)
    if (old) {
      try { await old.dispose() } catch {}
    }
    return { reset: true }
  }

  async function dispose() {
    const pending = []
    for (const state of states.values()) {
      if (state.handle) {
        pending.push(Promise.resolve(state.handle.dispose()).catch(() => {}))
        state.handle = null
      }
    }
    states.clear()
    await Promise.all(pending)
  }

  return { ask, status, history, cancel, reset, onStream, dispose }
}
