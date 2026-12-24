/* 应用菜单模板（纯数据，不依赖 electron，便于单测）。
   main.js 的 buildMenu() 读配置组装 state 后交给 buildMenuTemplate()，再用 Menu.buildFromTemplate 设置。 */

/* 主题清单（与 shared/themes.mjs 同源：shared/themes.json，渲染进程通过 shared/themes.mjs 引用） */
const THEME_DATA = require('../shared/themes.json')
const THEMES = THEME_DATA.themes
const DEFAULT_THEME = THEME_DATA.default

const SEARCH_ENGINES = [
  { key: 'baidu', label: '百度' },
  { key: 'bing', label: '必应' },
  { key: 'google', label: 'Google' },
]

const SIDEBAR_TABS = [
  { key: 'sessions', label: '会话历史' },
  { key: 'files', label: '笔记库' },
  { key: 'browser', label: '浏览（内嵌浏览器）' },
]

function normalizeState(raw = {}) {
  return {
    engine: raw.engine === 'dsh' ? 'dsh' : 'builtin',
    dshVersion: String(raw.dshVersion || ''),
    mode: raw.mode === 'source' ? 'source' : 'wysiwyg',
    fontSize: typeof raw.fontSize === 'number' ? raw.fontSize : 16,
    codeZoom: typeof raw.codeZoom === 'number' ? raw.codeZoom : 1,
    htmlZoom: typeof raw.htmlZoom === 'number' ? raw.htmlZoom : 1,
    sidebarOpen: raw.sidebarOpen !== false,
    sidebarTab: SIDEBAR_TABS.some((item) => item.key === raw.sidebarTab) ? raw.sidebarTab : 'files',
    dockOpen: raw.dockOpen !== false,
    dockTab: ['outline', 'ai', 'links'].includes(raw.dockTab) ? raw.dockTab : 'outline',
    searchEngine: SEARCH_ENGINES.some((item) => item.key === raw.searchEngine) ? raw.searchEngine : 'baidu',
    theme: THEMES.some((item) => item.key === raw.theme) ? raw.theme : DEFAULT_THEME,
    hasRoot: Boolean(raw.hasRoot),
  }
}

function buildMenuTemplate(options = {}) {
  const state = normalizeState(options.state)
  const send = typeof options.send === 'function' ? options.send : () => {}
  const showAbout = typeof options.showAbout === 'function' ? options.showAbout : () => {}
  const openPath = typeof options.openPath === 'function' ? options.openPath : () => {}
  const openConfigDir = typeof options.openConfigDir === 'function' ? options.openConfigDir : () => {}
  const pct = (value) => `${Math.round(value * 100)}%`

  return [
    {
      label: '文件',
      submenu: [
        { label: '新建笔记', accelerator: 'CmdOrCtrl+N', click: () => send('menu', 'new-note') },
        { label: '新建文件夹', click: () => send('menu', 'new-folder') },
        { type: 'separator' },
        { label: '打开笔记库…', accelerator: 'CmdOrCtrl+O', click: () => send('menu', 'open-workspace') },
        { label: '快速打开…', accelerator: 'CmdOrCtrl+P', click: () => send('menu', 'quick-open') },
        {
          label: '在资源管理器中显示笔记库',
          enabled: state.hasRoot,
          click: () => openPath(),
        },
        { type: 'separator' },
        { label: '保存', accelerator: 'CmdOrCtrl+S', click: () => send('menu', 'save') },
        { type: 'separator' },
        { label: '图片保存位置…', click: () => send('menu', 'open-image-settings') },
        { type: 'separator' },
        { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
        { type: 'separator' },
        { label: '在笔记库中搜索', accelerator: 'CmdOrCtrl+Shift+F', click: () => send('menu', 'search') },
      ],
    },
    {
      label: '视图',
      submenu: [
        {
          label: '切换编辑模式（实时渲染 / 源码）',
          accelerator: 'CmdOrCtrl+/',
          click: () => send('menu', 'toggle-mode'),
        },
        {
          label: state.mode === 'wysiwyg' ? '当前编辑模式：实时渲染' : '当前编辑模式：源码',
          enabled: false,
        },
        { type: 'separator' },
        {
          label: '显示侧栏',
          type: 'checkbox',
          checked: state.sidebarOpen,
          accelerator: 'CmdOrCtrl+\\',
          click: () => send('menu', 'toggle-sidebar'),
        },
        {
          label: '侧栏内容',
          submenu: SIDEBAR_TABS.map((item) => ({
            label: item.label,
            type: 'radio',
            checked: state.sidebarTab === item.key,
            click: () => send('menu', `set-sidebar-tab:${item.key}`),
          })),
        },
        { type: 'separator' },
        {
          label: '右侧面板',
          submenu: [
            {
              label: '大纲',
              type: 'radio',
              checked: state.dockOpen && state.dockTab === 'outline',
              accelerator: 'CmdOrCtrl+Shift+O',
              click: () => send('menu', 'toggle-outline'),
            },
            {
              label: 'AI 文件助手',
              type: 'radio',
              checked: state.dockOpen && state.dockTab === 'ai',
              accelerator: 'CmdOrCtrl+Shift+A',
              click: () => send('menu', 'toggle-ai'),
            },
            {
              label: '链接与反向链接',
              type: 'radio',
              checked: state.dockOpen && state.dockTab === 'links',
              accelerator: 'CmdOrCtrl+Shift+L',
              click: () => send('menu', 'toggle-links'),
            },
            { type: 'separator' },
            { label: '隐藏右侧面板', click: () => send('menu', 'hide-right-panel') },
          ],
        },
        { type: 'separator' },
        {
          label: '主题',
          submenu: [
            ...THEMES.map((item) => ({
              label: item.label,
              type: 'radio',
              checked: state.theme === item.key,
              click: () => send('menu', `set-theme:${item.key}`),
            })),
            { type: 'separator' },
            { label: '主题设置…', click: () => send('menu', 'open-theme-settings') },
          ],
        },
        {
          label: `字号（当前 ${state.fontSize}px）`,
          submenu: [
            { label: '增大字号', click: () => send('menu', 'font-in') },
            { label: '减小字号', click: () => send('menu', 'font-out') },
            { label: '重置为 16px', click: () => send('menu', 'font-reset') },
          ],
        },
        {
          label: '缩放',
          submenu: [
            { role: 'resetZoom', label: '界面实际大小' },
            { role: 'zoomIn', label: '界面放大' },
            { role: 'zoomOut', label: '界面缩小' },
            { type: 'separator' },
            {
              label: `代码与文本缩放（当前 ${pct(state.codeZoom)}）`,
              submenu: [
                { label: '放大', click: () => send('menu', 'zoom-code-in') },
                { label: '缩小', click: () => send('menu', 'zoom-code-out') },
                { label: '重置为 100%', click: () => send('menu', 'zoom-code-reset') },
              ],
            },
            {
              label: `HTML 预览缩放（当前 ${pct(state.htmlZoom)}）`,
              submenu: [
                { label: '放大', click: () => send('menu', 'zoom-html-in') },
                { label: '缩小', click: () => send('menu', 'zoom-html-out') },
                { label: '重置为 100%', click: () => send('menu', 'zoom-html-reset') },
              ],
            },
            {
              label: '浏览器网页缩放',
              submenu: [
                { label: '放大', click: () => send('menu', 'zoom-web-in') },
                { label: '缩小', click: () => send('menu', 'zoom-web-out') },
                { label: '重置为 100%', click: () => send('menu', 'zoom-web-reset') },
              ],
            },
          ],
        },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
        { role: 'toggleDevTools', label: '开发者工具' },
      ],
    },
    {
      label: 'AI',
      submenu: [
        {
          label: 'AI 设置…（接口 · 模型 · API Key · 参数）',
          accelerator: 'CmdOrCtrl+,',
          click: () => send('menu', 'open-ai-settings'),
        },
        {
          label: 'Agent 引擎',
          submenu: [
            {
              label: '内置 Agent（轻量）',
              type: 'radio',
              checked: state.engine === 'builtin',
              click: () => send('menu', 'set-engine:builtin'),
            },
            {
              label: state.dshVersion ? `DeepSeek Harness（dsh ${state.dshVersion} · 增强）` : 'DeepSeek Harness（dsh · 增强）',
              type: 'radio',
              checked: state.engine === 'dsh',
              click: () => send('menu', 'set-engine:dsh'),
            },
          ],
        },
        { type: 'separator' },
        { label: '显示 / 隐藏 AI 面板', click: () => send('menu', 'toggle-ai') },
      ],
    },
    {
      label: '浏览器',
      submenu: [
        { label: '打开浏览页签', click: () => send('menu', 'set-sidebar-tab:browser') },
        { type: 'separator' },
        { label: '后退', click: () => send('menu', 'browser-back') },
        { label: '前进', click: () => send('menu', 'browser-forward') },
        { label: '刷新当前网页', click: () => send('menu', 'browser-reload') },
        { type: 'separator' },
        {
          label: '搜索引擎',
          submenu: SEARCH_ENGINES.map((item) => ({
            label: item.label,
            type: 'radio',
            checked: state.searchEngine === item.key,
            click: () => send('menu', `set-search-engine:${item.key}`),
          })),
        },
        {
          label: '网页缩放',
          submenu: [
            { label: '放大', click: () => send('menu', 'zoom-web-in') },
            { label: '缩小', click: () => send('menu', 'zoom-web-out') },
            { label: '重置为 100%', click: () => send('menu', 'zoom-web-reset') },
          ],
        },
      ],
    },
    {
      label: '帮助',
      submenu: [
        { label: '关于 AiNotes', click: () => showAbout() },
        { label: '打开配置目录', click: () => openConfigDir() },
        {
          label: '打开笔记库目录',
          enabled: state.hasRoot,
          click: () => openPath(),
        },
      ],
    },
  ]
}

module.exports = { buildMenuTemplate, normalizeState, SEARCH_ENGINES, SIDEBAR_TABS, THEMES, DEFAULT_THEME }
