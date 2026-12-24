import { useSyncExternalStore } from 'react'
import { api } from './api.js'

const VAULT_KEY = 'ainotes-learning:vault'
const RIGHT_TAB_KEY = 'ainotes-learning:rightTab'
const RIGHT_WIDTH_KEY = 'ainotes-learning:rightWidth'
const ACTIVE_PREFIX = 'ainotes-learning:active:'

function readStorage(key, fallback = '') {
  try { return localStorage.getItem(key) || fallback } catch { return fallback }
}

function writeStorage(key, value) {
  try { localStorage.setItem(key, value) } catch {}
}

function removeStorage(key) {
  try { localStorage.removeItem(key) } catch {}
}

function messageOf(error) {
  return error?.message || String(error)
}

function titleOfPath(value) {
  const clean = String(value || '').replace(/[\\/]+$/, '')
  const index = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
  const name = index >= 0 ? clean.slice(index + 1) : clean
  return name.replace(/\.(?:md|markdown|pdf)$/i, '')
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

export function createWorkspaceStore(ctx) {
  let state = {
    vault: readStorage(VAULT_KEY, ''),
    data: null,
    loading: true,
    loadError: '',
    active: null,
    reloadToken: 0,
    rightTab: readStorage(RIGHT_TAB_KEY, 'notes'),
    rightWidth: clamp(Number(readStorage(RIGHT_WIDTH_KEY, '360')) || 360, 280, 760),
    noteDirty: false,
    toast: null,
    assistant: { messages: [], status: 'idle', text: '', error: '' },
    assistantVault: null,
  }
  const listeners = new Set()
  let requestSeq = 0
  let toastSeq = 0
  let toastTimer = null
  let assistantTimer = null
  let assistantPollInFlight = false
  let assistantPollVault = null

  function emit() {
    for (const listener of [...listeners]) {
      try { listener() } catch (error) { console.warn('[ainotes-learning] store listener failed', error) }
    }
  }

  function update(updater) {
    const next = typeof updater === 'function' ? updater(state) : { ...state, ...updater }
    if (next === state) return
    state = next
    emit()
  }

  function notify(message, tone = 'info') {
    const id = ++toastSeq
    if (toastTimer) clearTimeout(toastTimer)
    update({ toast: { id, message, tone } })
    toastTimer = setTimeout(() => {
      if (state.toast?.id === id) update({ toast: null })
    }, tone === 'error' ? 5200 : 3600)
  }

  function stopAssistantPolling() {
    if (assistantTimer) {
      clearInterval(assistantTimer)
      assistantTimer = null
    }
    assistantPollInFlight = false
    assistantPollVault = null
  }

  async function refreshAssistantFromHost(vault, { startPolling = true } = {}) {
    try {
      const result = await api.assistantStatus(vault)
      if (state.vault !== vault) return
      update({
        assistant: {
          messages: result.messages || [],
          status: result.status || 'idle',
          text: result.text || '',
          error: result.error || '',
        },
        assistantVault: vault,
      })
      if (result.status === 'running' && startPolling) startAssistantPolling(vault)
    } catch (error) {
      if (state.vault === vault) {
        update({
          assistant: {
            messages: state.assistant.messages,
            status: 'idle',
            text: '',
            error: `读取 AI 对话失败：${messageOf(error)}`,
          },
          assistantVault: vault,
        })
      }
    }
  }

  function startAssistantPolling(vault) {
    if (assistantTimer && assistantPollVault === vault) return
    stopAssistantPolling()
    assistantPollVault = vault
    assistantTimer = setInterval(async () => {
      if (assistantPollInFlight) return
      if (state.vault !== vault) { stopAssistantPolling(); return }
      assistantPollInFlight = true
      try {
        const result = await api.assistantStatus(vault)
        if (state.vault !== vault) return
        update({
          assistant: {
            messages: result.messages || [],
            status: result.status || 'idle',
            text: result.text || '',
            error: result.error || '',
          },
          assistantVault: vault,
        })
        if (result.status !== 'running') stopAssistantPolling()
      } catch (error) {
        if (state.vault === vault) {
          update(previous => ({
            assistant: {
              ...previous.assistant,
              error: `读取 AI 回复失败：${messageOf(error)}`,
            },
          }))
        }
        stopAssistantPolling()
      } finally {
        assistantPollInFlight = false
      }
    }, 320)
  }

  function applyState(next) {
    let active = state.active
    if (active && active.kind !== 'web') {
      const file = (next.files || []).find(item => item.path === active.path && item.kind === active.kind)
      if (!file) active = null
      else active = { ...active, title: file.title }
    }
    if (!active) {
      const remembered = readStorage(`${ACTIVE_PREFIX}${next.vault}`, '')
      if (remembered) {
        const file = (next.files || []).find(item => item.path === remembered)
        if (file) active = { kind: file.kind, path: file.path, title: file.title, pageHint: null, seq: Date.now() }
      }
    }
    const vaultChanged = state.assistantVault !== next.vault
    update(previous => ({
      ...previous,
      vault: next.vault,
      data: next,
      loading: false,
      loadError: '',
      active,
      reloadToken: previous.noteDirty ? previous.reloadToken : previous.reloadToken + 1,
      ...(vaultChanged ? {
        assistant: { messages: [], status: 'idle', text: '', error: '' },
        assistantVault: next.vault,
      } : {}),
    }))
    writeStorage(VAULT_KEY, next.vault)
    if (vaultChanged) {
      stopAssistantPolling()
      void refreshAssistantFromHost(next.vault)
    }
  }

  async function loadState(targetVault, { fallback = true, silent = false } = {}) {
    const requestId = ++requestSeq
    if (!silent) update({ loading: true, loadError: '' })
    else update({ loadError: '' })
    try {
      const next = await api.state(targetVault || undefined)
      if (requestId !== requestSeq) return
      applyState(next)
    } catch (error) {
      if (requestId !== requestSeq) return
      if (targetVault && fallback) {
        try {
          const next = await api.state()
          if (requestId !== requestSeq) return
          applyState(next)
          notify('上次的笔记库当前不可用，已回到默认笔记库', 'warn')
          return
        } catch {}
      }
      if (silent) notify(`刷新失败：${messageOf(error)}`, 'error')
      else update({ loading: false, loadError: messageOf(error) })
    } finally {
      if (requestId === requestSeq && !silent) update({ loading: false })
    }
  }

  function activeWithin(path) {
    const active = state.active
    return Boolean(active?.path && (active.path === path || active.path.startsWith(`${path}/`)))
  }

  function assertCanLeaveNote() {
    if (state.noteDirty && state.active?.kind === 'note') {
      throw new Error('当前笔记有未保存的修改，请先保存或取消编辑。')
    }
  }

  function openFile(file, pageHint = null) {
    if (state.noteDirty && state.active?.kind === 'note') {
      notify('当前笔记有未保存的修改，请先保存或取消编辑后再打开其他文件。', 'warn')
      return false
    }
    const active = {
      kind: file.kind,
      path: file.path,
      title: file.title,
      pageHint: pageHint || null,
      seq: Date.now(),
    }
    update({ active })
    writeStorage(`${ACTIVE_PREFIX}${state.vault}`, file.path)
    return true
  }

  function openWeb(article) {
    if (state.noteDirty && state.active?.kind === 'note') {
      notify('当前笔记有未保存的修改，请先保存或取消编辑后再打开网页文章。', 'warn')
      return false
    }
    removeStorage(`${ACTIVE_PREFIX}${state.vault}`)
    update({
      active: {
        kind: 'web',
        title: article.title,
        url: article.url,
        text: article.text,
        excerpt: article.excerpt,
        seq: Date.now(),
      },
    })
    return true
  }

  function closeActive() {
    if (state.noteDirty && state.active?.kind === 'note') {
      notify('当前笔记有未保存的修改，请先保存或取消编辑。', 'warn')
      return false
    }
    removeStorage(`${ACTIVE_PREFIX}${state.vault}`)
    update({ active: null })
    return true
  }

  function openRelative(relativePath) {
    const files = state.data?.files || []
    let file = files.find(item => item.path === relativePath)
    if (!file) file = files.find(item => item.path === `${relativePath}.md`)
    if (file) return openFile(file)
    notify(`笔记库里找不到：${relativePath}`, 'warn')
    return false
  }

  function openAnnotation(annotation) {
    if (state.noteDirty && state.active?.kind === 'note') {
      notify('当前笔记有未保存的修改，请先保存或取消编辑。', 'warn')
      return
    }
    update({
      active: {
        kind: 'pdf',
        path: annotation.path,
        title: titleOfPath(annotation.path),
        pageHint: annotation.page,
        seq: Date.now(),
        focusAnnotationId: annotation.id,
      },
      rightTab: 'annotations',
    })
    writeStorage(`${ACTIVE_PREFIX}${state.vault}`, annotation.path)
  }

  function setRightTab(tab) {
    if (!['notes', 'annotations', 'ai'].includes(tab)) return
    update({ rightTab: tab })
    writeStorage(RIGHT_TAB_KEY, tab)
  }

  function setRightWidth(width) {
    const next = clamp(Math.round(width), 280, 760)
    update({ rightWidth: next })
    writeStorage(RIGHT_WIDTH_KEY, String(next))
  }

  function setNoteDirty(value) {
    if (state.noteDirty !== Boolean(value)) update({ noteDirty: Boolean(value) })
  }

  async function refresh() {
    if (state.noteDirty && state.active?.kind === 'note') {
      notify('当前笔记有未保存的修改，请先保存或取消编辑后再刷新。', 'warn')
      return false
    }
    await loadState(state.vault || undefined, { fallback: false, silent: true })
    return true
  }

  async function switchVault() {
    if (state.noteDirty && state.active?.kind === 'note') {
      notify('当前笔记有未保存的修改，请先保存或取消编辑后再切换笔记库。', 'warn')
      return false
    }
    const picker = ctx.get('uiWorkspace')
    if (!picker || typeof picker.pickDirectory !== 'function') {
      notify('当前 DSH 环境不支持选择目录', 'warn')
      return false
    }
    let picked
    try { picked = await picker.pickDirectory() } catch (error) { notify(messageOf(error), 'error'); return false }
    if (!picked || picked === state.vault) return false
    stopAssistantPolling()
    update({ active: null })
    await loadState(picked, { fallback: false })
    return true
  }

  async function createNoteAt(path) {
    assertCanLeaveNote()
    const created = await api.createNote(state.vault, path)
    await loadState(state.vault, { fallback: false, silent: true })
    openFile({ kind: 'note', path: created.path, title: created.title })
    notify(`已创建 ${created.path}`, 'success')
    return created
  }

  async function fetchWebAndOpen(url) {
    if (state.noteDirty && state.active?.kind === 'note') {
      throw new Error('当前笔记有未保存的修改，请先保存或取消编辑后再打开网页文章。')
    }
    const vault = state.vault
    const article = await api.fetchWeb(url)
    if (state.vault !== vault) return article
    openWeb(article)
    return article
  }

  async function createFolderAt(path) {
    const result = await api.createFolder(state.vault, path)
    await loadState(state.vault, { fallback: false, silent: true })
    notify(`已创建文件夹 ${result.path}`, 'success')
    return result
  }

  async function renamePathAt(from, to) {
    if (state.noteDirty && activeWithin(from)) {
      throw new Error('当前笔记有未保存的修改，请先保存或取消编辑。')
    }
    const result = await api.renamePath(state.vault, from, to)
    const active = state.active
    if (active?.path && (active.path === from || active.path.startsWith(`${from}/`))) {
      const nextPath = `${result.path}${active.path.slice(from.length)}`
      update({
        active: {
          ...active,
          path: nextPath,
          title: active.path === from ? titleOfPath(nextPath) : active.title,
        },
      })
      writeStorage(`${ACTIVE_PREFIX}${state.vault}`, nextPath)
    }
    await loadState(state.vault, { fallback: false, silent: true })
    notify(`已重命名为 ${result.path}`, 'success')
    return result
  }

  async function deletePathAt(path) {
    if (state.noteDirty && activeWithin(path)) {
      throw new Error('当前笔记有未保存的修改，请先保存或取消编辑。')
    }
    const result = await api.deletePath(state.vault, path)
    if (activeWithin(path)) {
      removeStorage(`${ACTIVE_PREFIX}${state.vault}`)
      update({ active: null })
    }
    await loadState(state.vault, { fallback: false, silent: true })
    notify(`已移到笔记库回收站：${result.path}`, 'success')
    return result
  }

  async function addPdfAnnotation(path, annotation) {
    const created = await api.addPdfAnnotation(state.vault, path, annotation)
    update(previous => previous.data
      ? { ...previous, data: { ...previous.data, annotations: [...(previous.data.annotations || []), { ...created, path }] } }
      : previous)
    return created
  }

  async function updatePdfAnnotation(path, id, patch) {
    const updated = await api.updatePdfAnnotation(state.vault, path, id, patch)
    update(previous => previous.data
      ? {
          ...previous,
          data: {
            ...previous.data,
            annotations: (previous.data.annotations || []).map(annotation =>
              annotation.path === path && annotation.id === id ? { ...annotation, ...updated } : annotation),
          },
        }
      : previous)
    return updated
  }

  async function deletePdfAnnotation(path, id) {
    const result = await api.deletePdfAnnotation(state.vault, path, id)
    update(previous => previous.data
      ? {
          ...previous,
          data: {
            ...previous.data,
            annotations: (previous.data.annotations || []).filter(annotation =>
              !(annotation.path === path && annotation.id === id)),
          },
        }
      : previous)
    return result
  }

  async function askAssistant(prompt) {
    const text = typeof prompt === 'string' ? prompt.trim() : ''
    if (!text) return false
    if (state.assistant.status === 'running') {
      notify('上一条回答还在生成中，请稍候或先点停止。', 'warn')
      return false
    }
    const vault = state.vault
    update(previous => ({
      assistant: { ...previous.assistant, status: 'running', error: '' },
    }))
    try {
      await api.assistantAsk(vault, text)
      if (state.vault !== vault) return true
      await refreshAssistantFromHost(vault)
      startAssistantPolling(vault)
      return true
    } catch (error) {
      if (state.vault === vault) {
        await refreshAssistantFromHost(vault, { startPolling: false })
        notify(`AI 请求失败：${messageOf(error)}`, 'error')
      }
      return false
    }
  }

  async function cancelAssistant() {
    try { await api.assistantCancel(state.vault) } catch (error) { notify(`停止失败：${messageOf(error)}`, 'error') }
  }

  async function resetAssistant() {
    stopAssistantPolling()
    try {
      await api.assistantReset(state.vault)
      await refreshAssistantFromHost(state.vault, { startPolling: false })
      notify('已开始新的 AI 对话', 'success')
    } catch (error) {
      notify(`重置 AI 对话失败：${messageOf(error)}`, 'error')
    }
  }

  function dispose() {
    if (toastTimer) clearTimeout(toastTimer)
    stopAssistantPolling()
  }

  const store = {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot() { return state },
    update,
    notify,
    loadState,
    refresh,
    switchVault,
    openFile,
    openWeb,
    openRelative,
    openAnnotation,
    closeActive,
    setRightTab,
    setRightWidth,
    setNoteDirty,
    createNoteAt,
    fetchWebAndOpen,
    createFolderAt,
    renamePathAt,
    deletePathAt,
    addPdfAnnotation,
    updatePdfAnnotation,
    deletePdfAnnotation,
    askAssistant,
    cancelAssistant,
    resetAssistant,
    dispose,
  }
  return store
}

export function useWorkspaceStore(store) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}
