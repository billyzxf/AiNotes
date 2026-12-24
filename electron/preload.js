const { contextBridge, ipcRenderer } = require('electron')

function subscribe(channel, cb) {
  const handler = (_e, payload) => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

contextBridge.exposeInMainWorld('native', {
  getConfig: () => ipcRenderer.invoke('app:getConfig'),
  setConfig: (patch) => ipcRenderer.invoke('app:setConfig', patch),
  /* AI 会话历史（userData/sessions.json） */
  sessions: {
    load: () => ipcRenderer.invoke('sessions:load'),
    save: (list) => ipcRenderer.invoke('sessions:save', list),
  },
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  /* 用系统默认程序打开笔记库里的文件 */
  openPath: (target) => ipcRenderer.invoke('app:openPath', target),

  chooseWorkspace: () => ipcRenderer.invoke('workspace:choose'),
  openWorkspace: (root) => ipcRenderer.invoke('workspace:open', root),
  refreshTree: () => ipcRenderer.invoke('workspace:tree'),
  searchWorkspace: (query) => ipcRenderer.invoke('search:workspace', query),

  readFile: (filePath) => ipcRenderer.invoke('fs:read', filePath),
  writeFile: (filePath, content) => ipcRenderer.invoke('fs:write', filePath, content),
  /* 图片预览：按路径读成 data URL（只放行笔记库内） */
  readImage: (filePath) => ipcRenderer.invoke('fs:readImage', filePath),
  createEntry: (payload) => ipcRenderer.invoke('fs:create', payload),
  renameEntry: (payload) => ipcRenderer.invoke('fs:rename', payload),
  trashEntry: (target) => ipcRenderer.invoke('fs:trash', target),
  revealEntry: (target) => ipcRenderer.invoke('fs:reveal', target),

  /* AI：API Key 只在主进程加密保存，这里拿不到明文 */
  ai: {
    getSettings: () => ipcRenderer.invoke('ai:getSettings'),
    setSettings: (patch) => ipcRenderer.invoke('ai:setSettings', patch),
    setKey: (key) => ipcRenderer.invoke('ai:setKey', key),
    clearKey: () => ipcRenderer.invoke('ai:clearKey'),
    test: (override) => ipcRenderer.invoke('ai:test', override),
    chat: (payload) => ipcRenderer.invoke('ai:chat', payload),
    abort: (id) => ipcRenderer.invoke('ai:abort', id),
    onChunk: (cb) => subscribe('ai:chunk', cb),
    onDone: (cb) => subscribe('ai:done', cb),
  },

  /* AI 文件助手（Agent）：主进程执行工具循环，事件流式回传，写操作需审批 */
  agent: {
    run: (payload) => ipcRenderer.invoke('agent:run', payload),
    approve: (approvalId, allow) => ipcRenderer.invoke('agent:approve', { approvalId, allow }),
    abort: (id) => ipcRenderer.invoke('agent:abort', id),
    saveImage: (payload) => ipcRenderer.invoke('agent:saveImage', payload),
    warmup: () => ipcRenderer.invoke('agent:warmup'),
    status: () => ipcRenderer.invoke('agent:status'),
    onEvent: (cb) => subscribe('agent:event', cb),
  },

  /* 内嵌浏览器：标签页 WebContentsView 控制 + 事件流 */
  web: {
    create: (id) => ipcRenderer.invoke('web:create', { id }),
    close: (id) => ipcRenderer.invoke('web:close', { id }),
    navigate: (id, url) => ipcRenderer.invoke('web:navigate', { id, url }),
    back: (id) => ipcRenderer.invoke('web:back', { id }),
    forward: (id) => ipcRenderer.invoke('web:forward', { id }),
    reload: (id) => ipcRenderer.invoke('web:reload', { id }),
    stop: (id) => ipcRenderer.invoke('web:stop', { id }),
    setActive: (id) => ipcRenderer.invoke('web:setActive', { id }),
    setBounds: (rect) => ipcRenderer.invoke('web:setBounds', rect),
    setVisible: (visible) => ipcRenderer.invoke('web:setVisible', visible),
    setZoom: (id, factor) => ipcRenderer.invoke('web:setZoom', { id, factor }),
    zoomStep: (id, dir) => ipcRenderer.invoke('web:zoomStep', { id, dir }),
    find: (id, text, forward = true, findNext = false) =>
      ipcRenderer.invoke('web:find', { id, text, forward, findNext }),
    stopFind: (id) => ipcRenderer.invoke('web:stopFind', { id }),
    getInfo: (id) => ipcRenderer.invoke('web:getInfo', { id }),
    getPageText: (id) => ipcRenderer.invoke('web:getPageText', { id }),
    getSelection: (id) => ipcRenderer.invoke('web:getSelection', { id }),
    focus: (id) => ipcRenderer.invoke('web:focus', { id }),
    openDevTools: (id) => ipcRenderer.invoke('web:openDevTools', { id }),
    showItemInFolder: (target) => ipcRenderer.invoke('web:showItemInFolder', { target }),
    onEvent: (cb) => subscribe('web:event', cb),
  },

  /* 笔记库语义：双链、反向链接、标签 */
  vault: {
    scan: () => ipcRenderer.invoke('vault:scan'),
    backlinks: (filePath) => ipcRenderer.invoke('vault:backlinks', filePath),
    notesByTag: (tag) => ipcRenderer.invoke('vault:notesByTag', tag),
    createFromLink: (ref) => ipcRenderer.invoke('vault:createFromLink', ref),
  },

  /* PDF：读文件字节 + 划线批注（侧车 JSON，存在笔记库 .ainotes 里）+ 把批注写回 PDF 文件 */
  pdf: {
    readFile: (filePath) => ipcRenderer.invoke('pdf:readFile', filePath),
    getAnnotations: (filePath) => ipcRenderer.invoke('pdf:getAnnotations', filePath),
    setAnnotations: (filePath, annotations) =>
      ipcRenderer.invoke('pdf:setAnnotations', { filePath, annotations }),
    writeFile: (filePath, bytes) => ipcRenderer.invoke('pdf:writeFile', { filePath, bytes }),
  },

  /* 剪贴板：右键菜单的剪切 / 复制 / 粘贴 / 复制图片 */
  clipboard: {
    readText: () => ipcRenderer.invoke('clipboard:readText'),
    writeText: (text) => ipcRenderer.invoke('clipboard:writeText', text),
  },

  /* 图片：右键菜单的复制图片 / 另存为 / 打开 / 定位，插入图片，粘贴图片与保存位置设置 */
  image: {
    copyFromNote: (payload) => ipcRenderer.invoke('image:copyFromNote', payload),
    readDataUrl: (payload) => ipcRenderer.invoke('image:readDataUrl', payload),
    copyPng: (bytes) => ipcRenderer.invoke('image:copyPng', bytes),
    saveAs: (payload) => ipcRenderer.invoke('image:saveAs', payload),
    open: (payload) => ipcRenderer.invoke('image:open', payload),
    reveal: (payload) => ipcRenderer.invoke('image:reveal', payload),
    pickForNote: (notePath) => ipcRenderer.invoke('asset:pickImage', notePath),
    savePasted: (payload) => ipcRenderer.invoke('asset:saveImage', payload),
    pasteFromClipboard: (notePath) => ipcRenderer.invoke('image:pasteFromClipboard', notePath),
    getSaveSettings: () => ipcRenderer.invoke('image:getSaveSettings'),
    setSaveSettings: (patch) => ipcRenderer.invoke('image:setSaveSettings', patch),
    chooseSaveDir: () => ipcRenderer.invoke('image:chooseSaveDir'),
  },

  onWorkspaceChanged: (cb) => subscribe('workspace:changed', cb),
  onMenu: (cb) => subscribe('menu', cb),
})
