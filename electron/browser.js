/* 内嵌浏览器：用 Electron 自带的 WebContentsView 承载网页，复用现有 Chromium，不引入额外内核。
   - 每个标签页一个 WebContentsView，挂在主窗口 contentView 上；
   - 渲染进程通过 IPC 控制导航、缩放、页内查找、边界同步与显示/隐藏；
   - 页面内 preload（web-preload.js）负责监听选区、浮出「问 AI」按钮、Ctrl+滚轮缩放；
   - 右键菜单、新窗口拦截、下载、权限、UA 都在主进程处理。 */

const {
  WebContentsView,
  ipcMain,
  Menu,
  clipboard,
  shell,
  session,
  app,
} = require('electron')
const path = require('path')
const fs = require('fs')

const PARTITION = 'persist:ainotes-web'
const MAX_TABS = 16
const ZOOM_MIN = 0.5
const ZOOM_MAX = 3
const ZOOM_STEP = 0.1
const PAGE_TEXT_LIMIT = 30000

const tabs = new Map() // tabId -> { id, view, wc, zoom, favicon }
const wcToTab = new Map() // webContents.id -> tabId
let win = null
let send = () => {}
let activeId = null
let visible = false
let bounds = { x: 0, y: 0, width: 0, height: 0 }
let sessionReady = false

function clampZoom(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return 1
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(num * 100) / 100))
}

function stateOf(tab) {
  const wc = tab.wc
  let url = ''
  let title = ''
  try {
    url = wc.getURL()
    title = wc.getTitle()
  } catch {
    /* 销毁过程中可能取不到 */
  }
  return {
    url,
    title,
    canGoBack: !wc.isDestroyed() && wc.canGoBack(),
    canGoForward: !wc.isDestroyed() && wc.canGoForward(),
    loading: !wc.isDestroyed() && wc.isLoading(),
    zoom: tab.zoom,
    favicon: tab.favicon || '',
  }
}

function emitState(tab) {
  if (!tab) return
  send('web:event', { tabId: tab.id, type: 'state', state: stateOf(tab) })
}

function applyVisibility(tab) {
  if (!tab || !tab.view || tab.view.webContents.isDestroyed()) return
  const show = visible && tab.id === activeId && bounds.width > 0 && bounds.height > 0
  try {
    if (show) {
      tab.view.setBounds({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      })
    }
    tab.view.setVisible(show)
  } catch {
    /* 视图可能已销毁 */
  }
}

function chromeUserAgent() {
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`
}

function uniqueDownloadPath(dir, filename) {
  const safe = String(filename || 'download').replace(/[\\/:*?"<>|]/g, '_') || 'download'
  const ext = path.extname(safe)
  const stem = ext ? safe.slice(0, -ext.length) : safe
  let target = path.join(dir, safe)
  let i = 1
  while (fs.existsSync(target)) {
    target = path.join(dir, `${stem} (${i})${ext}`)
    i += 1
  }
  return target
}

function setupSession() {
  if (sessionReady) return
  sessionReady = true
  const ses = session.fromPartition(PARTITION)
  ses.setUserAgent(chromeUserAgent())
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    // 只放行剪贴板写入与全屏，其余敏感权限（摄像头 / 麦克风 / 定位 / 通知等）一律拒绝
    callback(permission === 'clipboard-sanitized-write' || permission === 'fullscreen')
  })
  ses.setPermissionCheckHandler((_wc, permission) => {
    return permission === 'clipboard-sanitized-write' || permission === 'fullscreen'
  })
  ses.on('will-download', (_event, item) => {
    const dir = app.getPath('downloads')
    const savePath = uniqueDownloadPath(dir, item.getFilename())
    item.setSavePath(savePath)
    const tabId = activeId
    send('web:event', {
      tabId,
      type: 'download',
      state: 'started',
      filename: path.basename(savePath),
      receivedBytes: 0,
      totalBytes: item.getTotalBytes(),
    })
    let lastSent = 0
    item.on('updated', (_e, state) => {
      const now = Date.now()
      if (now - lastSent < 200) return
      lastSent = now
      send('web:event', {
        tabId,
        type: 'download',
        state,
        filename: path.basename(savePath),
        receivedBytes: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes(),
      })
    })
    item.once('done', (_e, state) => {
      send('web:event', {
        tabId,
        type: 'download',
        state: 'done',
        result: state,
        filename: path.basename(savePath),
        savePath,
        receivedBytes: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes(),
      })
    })
  })
}

function openContextMenu(tab, params) {
  const wc = tab.wc
  const selected = String(params.selectionText || '').trim()
  const items = []
  if (selected) {
    items.push({
      label: `问 AI：${selected.replace(/\s+/g, ' ').slice(0, 18)}${selected.length > 18 ? '…' : ''}`,
      click: () => send('web:event', { tabId: tab.id, type: 'ask', action: 'ask', text: selected }),
    })
    items.push({
      label: '解释选中内容',
      click: () => send('web:event', { tabId: tab.id, type: 'ask', action: 'explain', text: selected }),
    })
    items.push({
      label: '翻译选中内容',
      click: () => send('web:event', { tabId: tab.id, type: 'ask', action: 'translate', text: selected }),
    })
    items.push({
      label: '在百度搜索',
      click: () => send('web:event', { tabId: tab.id, type: 'new-window', url: `https://www.baidu.com/s?wd=${encodeURIComponent(selected.slice(0, 200))}` }),
    })
    items.push({ type: 'separator' })
  }
  if (params.isEditable) {
    items.push({ label: '撤销', enabled: params.editFlags.canUndo, click: () => wc.undo() })
    items.push({ label: '重做', enabled: params.editFlags.canRedo, click: () => wc.redo() })
    items.push({ type: 'separator' })
    items.push({ label: '剪切', enabled: params.editFlags.canCut, click: () => wc.cut() })
    items.push({ label: '复制', enabled: params.editFlags.canCopy, click: () => wc.copy() })
    items.push({ label: '粘贴', enabled: params.editFlags.canPaste, click: () => wc.paste() })
    items.push({ label: '全选', enabled: params.editFlags.canSelectAll, click: () => wc.selectAll() })
  } else if (!selected) {
    items.push({ label: '后退', enabled: wc.canGoBack(), click: () => wc.goBack() })
    items.push({ label: '前进', enabled: wc.canGoForward(), click: () => wc.goForward() })
    items.push({ label: '刷新', click: () => wc.reload() })
    items.push({ type: 'separator' })
    items.push({ label: '复制页面地址', click: () => clipboard.writeText(wc.getURL()) })
    items.push({ label: '全选', click: () => wc.selectAll() })
  } else {
    items.push({ label: '复制', click: () => wc.copy() })
  }
  if (params.linkURL) {
    items.push({ type: 'separator' })
    items.push({
      label: '在新标签页打开链接',
      click: () => send('web:event', { tabId: tab.id, type: 'new-window', url: params.linkURL }),
    })
    items.push({ label: '复制链接地址', click: () => clipboard.writeText(params.linkURL) })
  }
  if (params.mediaType === 'image' && params.srcURL) {
    items.push({ type: 'separator' })
    items.push({ label: '复制图片地址', click: () => clipboard.writeText(params.srcURL) })
    items.push({ label: '新标签页打开图片', click: () => send('web:event', { tabId: tab.id, type: 'new-window', url: params.srcURL }) })
  }
  Menu.buildFromTemplate(items).popup({ window: win })
}

function createTab(id) {
  if (tabs.has(id)) return tabs.get(id)
  if (tabs.size >= MAX_TABS) throw new Error('标签页太多了，请先关闭一些')
  setupSession()
  const view = new WebContentsView({
    webPreferences: {
      partition: PARTITION,
      preload: path.join(__dirname, 'web-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })
  const wc = view.webContents
  const tab = { id, view, wc, zoom: 1, favicon: '' }
  tabs.set(id, tab)
  wcToTab.set(wc.id, id)

  if (win && !win.isDestroyed()) win.contentView.addChildView(view)
  try {
    view.setVisible(false)
    view.setBackgroundColor('#ffffff')
  } catch {
    /* 忽略 */
  }

  wc.on('did-start-loading', () => emitState(tab))
  wc.on('did-stop-loading', () => emitState(tab))
  wc.on('did-navigate', () => emitState(tab))
  wc.on('did-navigate-in-page', () => emitState(tab))
  wc.on('page-title-updated', () => emitState(tab))
  wc.on('page-favicon-updated', (_e, favicons) => {
    tab.favicon = Array.isArray(favicons) && favicons[0] ? favicons[0] : ''
    emitState(tab)
  })
  wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return
    send('web:event', {
      tabId: id,
      type: 'load-error',
      errorCode,
      errorDescription: errorDescription || '',
      url: validatedURL || '',
    })
    emitState(tab)
  })
  wc.on('render-process-gone', (_e, details) => {
    send('web:event', { tabId: id, type: 'load-error', errorCode: 0, errorDescription: '页面进程异常退出', crashed: true, url: wc.getURL() })
  })
  wc.on('context-menu', (_e, params) => openContextMenu(tab, params))
  wc.on('found-in-page', (_e, result) => {
    send('web:event', {
      tabId: id,
      type: 'found',
      activeMatchOrdinal: result.activeMatchOrdinal || 0,
      matches: result.matches || 0,
      finalUpdate: Boolean(result.finalUpdate),
    })
  })
  wc.on('before-input-event', (event, input) => {
    // 页内常用快捷键：Ctrl+F 查找、Ctrl+0/+/- 缩放、Ctrl+R 刷新（主窗口菜单没占用的）
    if (input.type !== 'keyDown' || input.isAutoRepeat) return
    const ctrl = input.control || input.meta
    if (!ctrl) return
    const key = String(input.key || '').toLowerCase()
    if (key === 'f' && !input.shift) {
      event.preventDefault()
      send('web:event', { tabId: id, type: 'shortcut', name: 'find' })
    } else if (key === '0') {
      event.preventDefault()
      setZoom(id, 1)
    } else if (key === '=' || key === '+') {
      event.preventDefault()
      stepZoom(id, 1)
    } else if (key === '-') {
      event.preventDefault()
      stepZoom(id, -1)
    } else if (key === 'r' && !input.shift) {
      event.preventDefault()
      wc.reload()
    } else if (key === 'l') {
      event.preventDefault()
      send('web:event', { tabId: id, type: 'shortcut', name: 'address' })
    }
  })

  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) {
      send('web:event', { tabId: id, type: 'new-window', url })
    } else if (/^(mailto|tel):/i.test(url)) {
      shell.openExternal(url)
    }
    return { action: 'deny' }
  })
  wc.on('will-navigate', (event, url) => {
    if (/^(https?|file|about):/i.test(url)) return
    event.preventDefault()
    if (/^(mailto|tel):/i.test(url)) shell.openExternal(url)
  })

  return tab
}

function getTab(id) {
  const tab = tabs.get(id)
  if (!tab || tab.wc.isDestroyed()) return null
  return tab
}

function setActive(id) {
  activeId = id
  for (const tab of tabs.values()) applyVisibility(tab)
  const active = getTab(id)
  if (active) {
    try {
      active.wc.focus()
    } catch {
      /* 忽略 */
    }
  }
}

function setZoom(id, factor) {
  const tab = getTab(id)
  if (!tab) return
  const value = clampZoom(factor)
  tab.zoom = value
  try {
    tab.wc.setZoomFactor(value)
  } catch {
    /* 忽略 */
  }
  emitState(tab)
}

function stepZoom(id, dir) {
  const tab = getTab(id)
  if (!tab) return
  setZoom(id, tab.zoom + (dir >= 0 ? ZOOM_STEP : -ZOOM_STEP))
}

function registerBrowserIpc() {
  ipcMain.handle('web:create', (_e, { id }) => {
    try {
      const tab = createTab(String(id))
      activeId = tab.id
      for (const item of tabs.values()) applyVisibility(item)
      return { ok: true, state: stateOf(tab) }
    } catch (err) {
      return { ok: false, error: err.message || String(err) }
    }
  })

  ipcMain.handle('web:close', (_e, { id }) => {
    const tab = tabs.get(String(id))
    if (!tab) return { ok: true }
    tabs.delete(tab.id)
    wcToTab.delete(tab.wc.id)
    if (activeId === tab.id) activeId = null
    try {
      if (win && !win.isDestroyed()) win.contentView.removeChildView(tab.view)
    } catch {
      /* 忽略 */
    }
    try {
      tab.wc.close()
    } catch {
      /* 忽略 */
    }
    return { ok: true }
  })

  ipcMain.handle('web:navigate', async (_e, { id, url }) => {
    const tab = getTab(String(id))
    if (!tab) return { ok: false, error: '标签页不存在' }
    try {
      await tab.wc.loadURL(String(url))
      return { ok: true }
    } catch (err) {
      // 被中断 / 取消的导航不当作错误弹窗
      const msg = String(err?.message || err || '')
      if (/ERR_ABORTED|-3/.test(msg)) return { ok: true, aborted: true }
      return { ok: false, error: msg }
    }
  })

  ipcMain.handle('web:back', (_e, { id }) => {
    const tab = getTab(String(id))
    if (tab && tab.wc.canGoBack()) tab.wc.goBack()
    return { ok: true }
  })

  ipcMain.handle('web:forward', (_e, { id }) => {
    const tab = getTab(String(id))
    if (tab && tab.wc.canGoForward()) tab.wc.goForward()
    return { ok: true }
  })

  ipcMain.handle('web:reload', (_e, { id }) => {
    const tab = getTab(String(id))
    if (tab) tab.wc.reload()
    return { ok: true }
  })

  ipcMain.handle('web:stop', (_e, { id }) => {
    const tab = getTab(String(id))
    if (tab) tab.wc.stop()
    return { ok: true }
  })

  ipcMain.handle('web:setActive', (_e, { id }) => {
    setActive(id ? String(id) : null)
    return { ok: true }
  })

  ipcMain.handle('web:setBounds', (_e, rect) => {
    if (rect && typeof rect === 'object') {
      bounds = {
        x: Number(rect.x) || 0,
        y: Number(rect.y) || 0,
        width: Math.max(0, Number(rect.width) || 0),
        height: Math.max(0, Number(rect.height) || 0),
      }
    }
    for (const tab of tabs.values()) applyVisibility(tab)
    return { ok: true }
  })

  ipcMain.handle('web:setVisible', (_e, flag) => {
    visible = Boolean(flag)
    for (const tab of tabs.values()) applyVisibility(tab)
    return { ok: true }
  })

  ipcMain.handle('web:setZoom', (_e, { id, factor }) => {
    setZoom(String(id), factor)
    return { ok: true }
  })

  ipcMain.handle('web:zoomStep', (_e, { id, dir }) => {
    stepZoom(String(id), Number(dir) || 0)
    return { ok: true }
  })

  ipcMain.handle('web:find', (_e, { id, text, forward = true, findNext = false }) => {
    const tab = getTab(String(id))
    if (!tab) return { ok: false }
    const query = String(text || '')
    if (!query) {
      tab.wc.stopFindInPage('clearSelection')
      return { ok: true, matches: 0, activeMatchOrdinal: 0 }
    }
    // Electron 的 findNext=true 表示「开始新的查找会话」，和我们的「继续找下一个」含义相反
    tab.wc.findInPage(query, { forward: Boolean(forward), findNext: !Boolean(findNext) })
    return { ok: true }
  })

  ipcMain.handle('web:stopFind', (_e, { id }) => {
    const tab = getTab(String(id))
    if (tab) tab.wc.stopFindInPage('clearSelection')
    return { ok: true }
  })

  ipcMain.handle('web:getInfo', (_e, { id }) => {
    const tab = getTab(String(id))
    if (!tab) return null
    return stateOf(tab)
  })

  ipcMain.handle('web:getPageText', async (_e, { id }) => {
    const tab = getTab(String(id))
    if (!tab) return ''
    try {
      const text = await tab.wc.executeJavaScript(
        `(() => { const b = document.body; return String((b && b.innerText) || (document.documentElement && document.documentElement.innerText) || '').slice(0, ${PAGE_TEXT_LIMIT}); })()`,
        false,
      )
      return String(text || '')
    } catch {
      return ''
    }
  })

  ipcMain.handle('web:getSelection', async (_e, { id }) => {
    const tab = getTab(String(id))
    if (!tab) return ''
    try {
      const text = await tab.wc.executeJavaScript(
        `(() => String(window.getSelection ? window.getSelection().toString() : '').slice(0, 8000))()`,
        false,
      )
      return String(text || '')
    } catch {
      return ''
    }
  })

  ipcMain.handle('web:focus', (_e, { id }) => {
    const tab = getTab(String(id))
    if (tab) {
      try {
        tab.wc.focus()
      } catch {
        /* 忽略 */
      }
    }
    return { ok: true }
  })

  ipcMain.handle('web:openDevTools', (_e, { id }) => {
    const tab = getTab(String(id))
    if (tab) tab.wc.openDevTools({ mode: 'detach' })
    return { ok: true }
  })

  ipcMain.handle('web:showItemInFolder', (_e, { target }) => {
    if (target && fs.existsSync(target)) shell.showItemInFolder(target)
    return { ok: true }
  })

  /* 页面 preload 发来的事件：按 webContents 找到标签页再转发给渲染进程 */
  ipcMain.on('web:page-selection', (event, payload) => {
    const tabId = wcToTab.get(event.sender.id)
    if (!tabId) return
    send('web:event', {
      tabId,
      type: 'selection',
      text: String(payload?.text || '').slice(0, 8000),
    })
  })
  ipcMain.on('web:page-action', (event, payload) => {
    const tabId = wcToTab.get(event.sender.id)
    if (!tabId) return
    send('web:event', {
      tabId,
      type: 'ask',
      action: payload?.action || 'ask',
      text: String(payload?.text || '').slice(0, 8000),
    })
  })
  ipcMain.on('web:page-zoom', (event, payload) => {
    const tabId = wcToTab.get(event.sender.id)
    if (!tabId) return
    stepZoom(tabId, Number(payload?.delta) || 0)
  })
}

function setupBrowser(browserWindow, sendEvent) {
  win = browserWindow
  send = sendEvent || (() => {})
  registerBrowserIpc()
  win.on('closed', () => {
    for (const tab of tabs.values()) {
      try {
        tab.wc.close()
      } catch {
        /* 忽略 */
      }
    }
    tabs.clear()
    wcToTab.clear()
    win = null
  })
}

module.exports = { setupBrowser }
