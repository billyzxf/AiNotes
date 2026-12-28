import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ContextMenu from './components/ContextMenu.jsx'
import EditorPane from './components/EditorPane.jsx'
import FileTree from './components/FileTree.jsx'
import Outline from './components/Outline.jsx'
import QuickOpen from './components/QuickOpen.jsx'
import SearchModal from './components/SearchModal.jsx'
import RightDock from './components/RightDock.jsx'
import AiSettings from './components/AiSettings.jsx'
import ImageSettings from './components/ImageSettings.jsx'
import ThemeSettings from './components/ThemeSettings.jsx'
import LinksPanel from './components/LinksPanel.jsx'
import PdfViewer from './components/PdfViewer.jsx'
import ImagePreview from './components/ImagePreview.jsx'
import HtmlPreview from './components/HtmlPreview.jsx'
import AgentPanel from './components/AgentPanel.jsx'
import WebAiPanel from './components/WebAiPanel.jsx'
import BrowserSidebar from './components/BrowserSidebar.jsx'
import BrowserWorkspace from './components/BrowserWorkspace.jsx'
import SessionHistory from './components/SessionHistory.jsx'
import { useWebBrowser } from './browser/useWebBrowser.js'
import { SEARCH_ENGINES, displayUrl, pageKey } from './ai/web.js'
import ZoomControls from './components/ZoomControls.jsx'
import { clampZoom, stepZoom } from '../shared/zoom.mjs'
import { DEFAULT_THEME, THEMES, normalizeTheme } from '../shared/themes.mjs'
import {
  BookIcon,
  FolderPlusIcon,
  GlobeIcon,
  HistoryIcon,
  PanelIcon,
  PlusIcon,
  PreviewModeIcon,
  SearchIcon,
  SettingsIcon,
  SidebarIcon,
  SourceModeIcon,
  ThemeIcon,
} from './components/Icons.jsx'
import { EDIT_ACTIONS, buildChatMessages, buildEditMessages, cleanModelText } from './ai/actions.js'
import { verifyQuotes } from './ai/grounding.js'
import { createProposal, relocateProposal } from './ai/proposals.js'
import { SESSION_LIMIT, deriveTitle, newSessionRecord, sanitizeSessions } from './ai/sessions.js'
import { buildResolver, removePropertyEdit, setPropertyEdit } from './lib/vaultIndex.js'
import {
  extractHeadingsFromText,
  findHeadingLine,
  parseMarkdownHref,
  safeDecode,
} from './lib/markdownLinks.mjs'
import { imageDirHint } from '../shared/imageSave.mjs'
import {
  extOfPath,
  isEditableKind,
  kindLabelOfPath,
  kindOfPath,
  languageOfPath,
} from '../shared/fileTypes.mjs'

const api = typeof window !== 'undefined' ? window.native : undefined

function baseName(p) {
  if (!p) return ''
  return p.split(/[\\/]/).pop() || p
}

function isPdfPath(p) {
  return kindOfPath(p) === 'pdf'
}

function isMarkdownPath(p) {
  return kindOfPath(p) === 'md'
}

function isEditablePath(p) {
  return isEditableKind(kindOfPath(p))
}

function extOf(p) {
  return extOfPath(p)
}

/* 笔记库里所有文件都能看到；类型不在应用内支持范围时给占位页 + 一键用系统默认程序打开 */
function UnsupportedFile({ filePath, onNotify }) {
  const ext = extOf(filePath)
  const label = ext ? ext.slice(1).toUpperCase() : 'FILE'
  const openDefault = async () => {
    if (!api?.openPath) {
      onNotify?.('当前环境不支持用系统默认程序打开', 'error')
      return
    }
    const res = await api.openPath(filePath)
    if (res && !res.ok) onNotify?.(res.error || '无法用系统默认程序打开', 'error')
  }
  return (
    <div className="editor-placeholder unsupported-file">
      <div className="unsupported-badge">{label}</div>
      <div className="big">无法在应用内打开该类型文件</div>
      <div className="unsupported-name">{baseName(filePath)}</div>
      <div className="unsupported-hint">
        目前支持直接打开 Markdown、PDF、HTML、图片，以及 txt / 脚本 / JSON 等纯文本与代码文件。
        <br />
        其他类型可以用系统默认程序打开查看。
      </div>
      <div className="unsupported-actions">
        <button className="btn primary" onClick={openDefault}>
          用系统默认程序打开
        </button>
        <button className="btn" onClick={() => api?.revealEntry(filePath)}>
          在文件夹中显示
        </button>
      </div>
    </div>
  )
}

/* 侧栏 / 右侧面板的可拖拉宽度范围（像素） */
const SIDEBAR_DEFAULT = 272
const SIDEBAR_MIN = 200
const SIDEBAR_MAX = 520
const DOCK_DEFAULT = 272
const DOCK_AI_DEFAULT = 388
const DOCK_MIN = 240
const DOCK_MAX = 760
const CENTER_MIN = 380
const AGENT_ONLY_TABS = [{ key: 'ai', label: 'AI 助手' }]
/* 左侧栏顶部切换项：以后加「主页」等新 tab 只要在这里追加一项，再在侧栏渲染里加对应面板 */
const SIDEBAR_TABS = [
  { key: 'sessions', label: '会话历史', Icon: HistoryIcon },
  { key: 'files', label: '笔记库', Icon: BookIcon },
  { key: 'browser', label: '浏览', Icon: GlobeIcon },
]

function clampWidth(value, min, max) {
  return Math.min(max, Math.max(min, Math.round(value)))
}

function dirOf(p) {
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return idx > 0 ? p.slice(0, idx) : ''
}

/* Windows 路径大小写/分隔符不敏感，比较前统一 */
function normPath(p) {
  return (p || '').replace(/\\/g, '/').toLowerCase()
}

function flattenFiles(nodes, acc = []) {
  for (const node of nodes) {
    if (node.type === 'dir') flattenFiles(node.children || [], acc)
    else acc.push(node)
  }
  return acc
}

function countStats(text) {
  if (!text) return { chars: 0, words: 0 }
  const chars = text.replace(/\s/g, '').length
  const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length
  const latin = (text.match(/[A-Za-z0-9_'’-]+/g) || []).length
  return { chars, words: cjk + latin }
}

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

export default function App() {
  const [ready, setReady] = useState(false)
  const [root, setRoot] = useState(null)
  const [tree, setTree] = useState([])
  const [currentFile, setCurrentFile] = useState(null)
  const [content, setContent] = useState('')
  const [savedContent, setSavedContent] = useState('')
  const [saveState, setSaveState] = useState('idle')
  const [mode, setMode] = useState('wysiwyg')
  const [theme, setTheme] = useState(DEFAULT_THEME)
  const [htmlView, setHtmlView] = useState('preview')
  const [fontSize, setFontSize] = useState(16)
  const [outline, setOutline] = useState([])
  const [cursor, setCursor] = useState({ line: 1, col: 1 })
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [sidebarTab, setSidebarTab] = useState('files')
  const browserActive = sidebarTab === 'browser'
  /* AI 会话历史：sessions 全量存在 userData/sessions.json；activeSessionId 是当前挂载的会话 */
  const [sessions, setSessions] = useState([])
  const [activeSessionId, setActiveSessionId] = useState(null)
  const [sessionsReady, setSessionsReady] = useState(false)
  /* 面板挂载令牌：切换会话 / 新会话 / 打开文件时自增，强制右侧面板按会话重新加载；
     面板里第一次发消息创建会话时不自增，避免打断流式回答 */
  const [sessionEpoch, setSessionEpoch] = useState(0)
  const [dockOpen, setDockOpen] = useState(true)
  const [pdfPanelOpen, setPdfPanelOpen] = useState(true)
  const [agentPanelOpen, setAgentPanelOpen] = useState(true)
  const [dockTab, setDockTab] = useState('outline')
  /* 页面缩放：codeZoom 换算成代码字号，htmlZoom 控制 HTML 预览（iframe 内页面 zoom） */
  const [codeZoom, setCodeZoom] = useState(1)
  const [htmlZoom, setHtmlZoom] = useState(1)
  const [fileVersion, setFileVersion] = useState(0)
  /* 可拖拉的侧栏 / 右栏宽度：默认值同上，双击分隔条可恢复 */
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_DEFAULT)
  const [dockWidth, setDockWidth] = useState(DOCK_DEFAULT)
  const [agentWidth, setAgentWidth] = useState(DOCK_AI_DEFAULT)
  const dockTouched = useRef(false)
  const [resizing, setResizing] = useState(null)
  const [mainNode, setMainNode] = useState(null)
  const [mainWidth, setMainWidth] = useState(0)
  const [showQuickOpen, setShowQuickOpen] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const [menu, setMenu] = useState(null)
  const [renamePath, setRenamePath] = useState(null)
  const [renameIsNew, setRenameIsNew] = useState(false)
  const [toast, setToast] = useState(null)
  const [webRequest, setWebRequest] = useState(null)

  /* 当前文件类型（渲染端统一按扩展名判断） */
  const currentKind = currentFile ? kindOfPath(currentFile) : 'none'
  const isPdf = currentKind === 'pdf'
  const isMd = currentKind === 'md'
  const isHtml = currentKind === 'html'
  const isCode = currentKind === 'code'
  const isImage = currentKind === 'image'
  const isEditable = isEditableKind(currentKind)
  const isUnsupported = !!currentFile && currentKind === 'other'
  /* 除 PDF 外的文件都可以有右侧面板：Markdown 用多页签 dock，其余用单独的 AI 助手面板 */
  const agentable = !!currentFile && !isPdf && !isMd
  const dockShown = browserActive ? agentPanelOpen : isMd ? dockOpen : agentable && agentPanelOpen

  /* AI 伴读 */
  const [selection, setSelection] = useState({ from: 0, to: 0, text: '' })
  const [aiMessages, setAiMessages] = useState([])
  const [aiBusy, setAiBusy] = useState(false)
  const [aiError, setAiError] = useState(null)
  const [aiSettings, setAiSettings] = useState(null)
  const [showAiSettings, setShowAiSettings] = useState(false)
  const [showImageSettings, setShowImageSettings] = useState(false)
  const [showThemeSettings, setShowThemeSettings] = useState(false)
  const [proposals, setProposals] = useState([])

  /* 笔记库语义 */
  const [vaultNotes, setVaultNotes] = useState([])
  const [vaultTags, setVaultTags] = useState([])
  const [backlinks, setBacklinks] = useState([])
  const [tagFilter, setTagFilter] = useState(null)
  const [tagNotes, setTagNotes] = useState([])

  const editorRef = useRef(null)
  const pendingJump = useRef(null)
  const lastWrite = useRef(0)
  const toastTimer = useRef(null)
  const streamRef = useRef(null)
  const proposalsRef = useRef([])
  const vaultTimer = useRef(null)
  const sessionsRef = useRef([])
  const activeSessionIdRef = useRef(null)
  const rootRef = useRef(null)
  const currentFileRef = useRef(null)
  const wantedSessionRef = useRef(null)
  rootRef.current = root
  currentFileRef.current = currentFile
  activeSessionIdRef.current = activeSessionId

  useEffect(() => {
    proposalsRef.current = proposals
  }, [proposals])

  /* 主题：挂到 <html data-theme="...">，styles.css 里 [data-theme='x'] 覆盖 CSS 变量 */
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', normalizeTheme(theme))
    }
  }, [theme])

  const changeTheme = useCallback(
    (key) => {
      const next = normalizeTheme(key)
      setTheme(next)
      api?.setConfig?.({ theme: next })
    },
    [],
  )

  const notify = useCallback((message, type = 'info') => {
    setToast({ message, type })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2400)
  }, [])

  /* 内嵌浏览器：网页视图的显示/隐藏与模态框互斥（原生视图会盖住 DOM 弹窗） */
  const webVisible =
    browserActive &&
    !showAiSettings &&
    !showImageSettings &&
    !showThemeSettings &&
    !showQuickOpen &&
    !showSearch &&
    !menu
  const webAskSeq = useRef(0)
  const handleWebAsk = useCallback(({ action, text }) => {
    setAgentPanelOpen(true)
    api?.setConfig({ agentPanelOpen: true })
    webAskSeq.current += 1
    setWebRequest({ seq: webAskSeq.current, action: action || 'ask', text: text || '' })
  }, [])
  const web = useWebBrowser({ visible: webVisible, notify, onAsk: handleWebAsk })

  /* ---------------------------------------------------------- */
  /* 启动：恢复上次的笔记库                                        */
  /* ---------------------------------------------------------- */
  useEffect(() => {
    let alive = true
    ;(async () => {
      if (!api) {
        setReady(true)
        return
      }
      try {
        const config = await api.getConfig()
        if (!alive) return
        if (config.mode === 'source' || config.mode === 'wysiwyg') setMode(config.mode)
        if (config.theme) setTheme(normalizeTheme(config.theme))
        if (typeof config.fontSize === 'number') setFontSize(config.fontSize)
        if (config.dockOpen === false) setDockOpen(false)
        if (config.sidebarOpen === false) setSidebarOpen(false)
        if (config.agentPanelOpen === false) setAgentPanelOpen(false)
        if (typeof config.codeZoom === 'number') setCodeZoom(clampZoom(config.codeZoom))
        if (typeof config.htmlZoom === 'number') setHtmlZoom(clampZoom(config.htmlZoom))
        if (config.dockTab === 'agent') setDockTab('ai')
        else if (['outline', 'ai', 'links'].includes(config.dockTab)) setDockTab(config.dockTab)
        if (['sessions', 'files', 'browser'].includes(config.sidebarTab)) {
          setSidebarTab(config.sidebarTab)
        }
        web.hydrate(config)
        if (typeof config.sidebarWidth === 'number') {
          setSidebarWidth(clampWidth(config.sidebarWidth, SIDEBAR_MIN, SIDEBAR_MAX))
        }
        if (typeof config.agentWidth === 'number') {
          setAgentWidth(clampWidth(config.agentWidth, DOCK_MIN, DOCK_MAX))
        }
        const dockDefault = config.dockTab === 'ai' || config.dockTab === 'agent' ? DOCK_AI_DEFAULT : DOCK_DEFAULT
        setDockWidth(dockDefault)
        if (typeof config.dockWidth === 'number') {
          setDockWidth(clampWidth(config.dockWidth, DOCK_MIN, DOCK_MAX))
          dockTouched.current = true
        }
        api.ai.getSettings().then(setAiSettings).catch(() => {})
        try {
          const rawSessions = api.sessions?.load ? await api.sessions.load() : []
          if (!alive) return
          const clean = sanitizeSessions(rawSessions)
          sessionsRef.current = clean
          setSessions(clean)
        } catch (err) {
          console.error(err)
        }
        if (alive) setSessionsReady(true)
        if (config.lastWorkspace) {
          const res = await api.openWorkspace(config.lastWorkspace)
          if (res && alive) {
            setRoot(res.root)
            setTree(res.tree)
            const all = flattenFiles(res.tree)
            const supportedKinds = new Set(['md', 'pdf', 'html', 'image', 'code'])
            const target =
              all.find((f) => normPath(f.path) === normPath(config.lastFile)) ||
              all.find((f) => supportedKinds.has(kindOfPath(f.path))) ||
              all[0]
            if (target) {
              try {
                if (!isEditablePath(target.path)) {
                  setCurrentFile(target.path)
                  setContent('')
                  setSavedContent('')
                  setSaveState('saved')
                  return
                }
                const file = await api.readFile(target.path)
                if (!alive) return
                setCurrentFile(target.path)
                setContent(file.content)
                setSavedContent(file.content)
                setSaveState('saved')
              } catch (err) {
                console.error(err)
              }
            }
          }
        }
      } catch (err) {
        console.error(err)
      } finally {
        if (alive) setReady(true)
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const refreshTree = useCallback(async () => {
    if (!api || !root) return
    try {
      const next = await api.refreshTree()
      setTree(next)
    } catch (err) {
      console.error(err)
    }
  }, [root])

  /* ---------------------------------------------------------- */
  /* 笔记库索引：双链解析、标签统计、反向链接                       */
  /* ---------------------------------------------------------- */
  const refreshVault = useCallback(async () => {
    if (!api || !root) return
    try {
      const res = await api.vault.scan()
      setVaultNotes(res.notes)
      setVaultTags(res.tags)
    } catch (err) {
      console.error(err)
    }
  }, [root])

  /* 选中 dsh 引擎并打开笔记库后，后台预热 dsh 运行时（冷启动约 10 秒），首条消息不用等 */
  useEffect(() => {
    if (!root || aiSettings?.engine !== 'dsh') return
    api?.agent?.warmup?.().catch(() => {})
  }, [root, aiSettings?.engine])

  const scheduleVaultScan = useCallback(() => {
    if (vaultTimer.current) clearTimeout(vaultTimer.current)
    vaultTimer.current = setTimeout(refreshVault, 1200)
  }, [refreshVault])

  useEffect(() => {
    refreshVault()
  }, [refreshVault])

  const resolve = useMemo(() => buildResolver(vaultNotes), [vaultNotes])

  useEffect(() => {
    let alive = true
    if (!api || !currentFile) {
      setBacklinks([])
      return undefined
    }
    ;(async () => {
      try {
        const list = await api.vault.backlinks(currentFile)
        if (alive) setBacklinks(list)
      } catch {
        if (alive) setBacklinks([])
      }
    })()
    return () => {
      alive = false
    }
  }, [currentFile, vaultNotes])

  /* 文件系统变化（含外部编辑器改动）时刷新树 */
  useEffect(() => {
    if (!api || !root) return
    const off = api.onWorkspaceChanged(() => {
      if (Date.now() - lastWrite.current < 1200) return
      refreshTree()
      scheduleVaultScan()
    })
    return off
  }, [api, root, refreshTree, scheduleVaultScan])

  /* ---------------------------------------------------------- */
  /* 打开 / 保存                                                   */
  /* ---------------------------------------------------------- */
  const flushSave = useCallback(async () => {
    if (!currentFile || !isEditablePath(currentFile) || content === savedContent) return
    try {
      await api.writeFile(currentFile, content)
      lastWrite.current = Date.now()
      setSavedContent(content)
      setSaveState('saved')
      if (isMarkdownPath(currentFile)) scheduleVaultScan()
    } catch (err) {
      notify(`保存失败：${err.message}`, 'error')
    }
  }, [currentFile, content, savedContent, notify, scheduleVaultScan])

  const openFile = useCallback(
    async (filePath, line) => {
      if (!api) return
      if (filePath === currentFile) {
        if (line) editorRef.current?.goToLine(line)
        return true
      }
      await flushSave()
      try {
        const nextKind = kindOfPath(filePath)
        if (!isEditableKind(nextKind)) {
          setCurrentFile(filePath)
          setContent('')
          setSavedContent('')
          setSaveState('saved')
          setOutline([])
          setCursor({ line: 1, col: 1 })
          setSelection({ from: 0, to: 0, text: '' })
          api.setConfig({ lastFile: filePath })
          return true
        }
        const res = await api.readFile(filePath)
        pendingJump.current = line || null
        if (nextKind === 'html') setHtmlView('preview')
        setCurrentFile(filePath)
        setContent(res.content)
        setSavedContent(res.content)
        setSaveState('saved')
        setOutline([])
        setCursor({ line: 1, col: 1 })
        setSelection({ from: 0, to: 0, text: '' })
        api.setConfig({ lastFile: filePath })
        return true
      } catch (err) {
        const msg = String(err?.message || err || '')
        notify(`打开失败：${msg.replace(/^Error invoking remote method '[^']+': */, '').replace(/^Error: */, '')}`, 'error')
        return false
      }
    },
    [api, currentFile, flushSave, notify],
  )

  /* ---------------------------------------------------------- */
  /* AI 会话历史                                                   */
  /* ---------------------------------------------------------- */
  const applySessions = useCallback((next) => {
    sessionsRef.current = next
    setSessions(next)
    try {
      Promise.resolve(api?.sessions?.save?.(next)).catch(() => {})
    } catch {
      /* 写入失败不影响当前会话继续使用 */
    }
  }, [])

  /* 面板首次发送消息时创建会话记录；已有当前会话则直接复用 */
  const ensureSession = useCallback(
    ({ filePath, kind, url, pageTitle, relPath }) => {
      const current = sessionsRef.current.find((item) => item.id === activeSessionIdRef.current)
      const sameFile =
        kind === 'web'
          ? pageKey(current?.filePath) === pageKey(filePath)
          : normPath(current?.filePath) === normPath(filePath)
      if (current && sameFile && current.kind === kind) {
        return current
      }
      const record = newSessionRecord({
        workspaceRoot: rootRef.current,
        filePath,
        kind,
        url,
        pageTitle,
        relPath,
      })
      applySessions([record, ...sessionsRef.current].slice(0, SESSION_LIMIT))
      activeSessionIdRef.current = record.id
      setActiveSessionId(record.id)
      return record
    },
    [applySessions],
  )

  const syncSession = useCallback(
    (id, patch) => {
      if (!id) return
      let changed = false
      const next = sessionsRef.current.map((item) => {
        if (item.id !== id) return item
        changed = true
        const messages = patch.messages !== undefined ? patch.messages : item.messages
        return {
          ...item,
          ...patch,
          messages,
          title: item.title || deriveTitle(messages, item.filePath, item.pageTitle),
          updatedAt: Date.now(),
        }
      })
      if (changed) applySessions(next)
    },
    [applySessions],
  )

  const renameSession = useCallback(
    (id, title) => {
      const clean = String(title || '').trim().slice(0, 80)
      if (!id || !clean) return
      applySessions(sessionsRef.current.map((item) => (item.id === id ? { ...item, title: clean } : item)))
    },
    [applySessions],
  )

  const deleteSession = useCallback(
    (id) => {
      if (!id) return
      applySessions(sessionsRef.current.filter((item) => item.id !== id))
      if (activeSessionIdRef.current === id) {
        activeSessionIdRef.current = null
        setActiveSessionId(null)
        setSessionEpoch((v) => v + 1)
      }
    },
    [applySessions],
  )

  const startNewSession = useCallback(() => {
    activeSessionIdRef.current = null
    setActiveSessionId(null)
    setSessionEpoch((v) => v + 1)
  }, [])

  const switchSidebarTab = useCallback((tab) => {
    setSidebarTab(tab)
    api?.setConfig({ sidebarTab: tab })
  }, [])

  /* 点击历史会话：网页会话切到「浏览」并打开对应网页；文件会话切到它所在的笔记库、打开文件并挂载会话 */
  const openSession = useCallback(
    async (session) => {
      if (!api || !session) return
      if (session.kind === 'web') {
        const targetUrl = session.url || session.filePath
        if (!targetUrl) return
        setAgentPanelOpen(true)
        api.setConfig({ agentPanelOpen: true })
        setSidebarTab('browser')
        api.setConfig({ sidebarTab: 'browser' })
        wantedSessionRef.current = session.id
        await web.openUrl(targetUrl)
        activeSessionIdRef.current = session.id
        setActiveSessionId(session.id)
        setSessionEpoch((v) => v + 1)
        return
      }
      const targetRoot = session.workspaceRoot || rootRef.current
      if (targetRoot && normPath(targetRoot) !== normPath(rootRef.current)) {
        await flushSave()
        const res = await api.openWorkspace(targetRoot)
        if (!res) {
          notify('找不到该会话所在的笔记库，可能已被移动或删除', 'error')
          return
        }
        setRoot(res.root)
        rootRef.current = res.root
        setTree(res.tree)
      }
      if (browserActive) {
        setSidebarTab('files')
        api.setConfig({ sidebarTab: 'files' })
      }
      if (session.kind === 'pdf') {
        setPdfPanelOpen(true)
      } else if (kindOfPath(session.filePath) === 'md') {
        setDockTab('ai')
        setDockOpen(true)
        api.setConfig({ dockTab: 'ai', dockOpen: true })
      } else {
        setAgentPanelOpen(true)
        api.setConfig({ agentPanelOpen: true })
      }
      if (normPath(session.filePath) === normPath(currentFileRef.current)) {
        activeSessionIdRef.current = session.id
        setActiveSessionId(session.id)
        setSessionEpoch((v) => v + 1)
        return
      }
      wantedSessionRef.current = session.id
      const ok = await openFile(session.filePath)
      if (!ok) {
        wantedSessionRef.current = null
        notify(`会话对应的文件打不开：${baseName(session.filePath)}`, 'error')
      }
    },
    [api, flushSave, notify, openFile, web, browserActive],
  )

  /* 打开文件 / 切换网页后自动挂载它最近一次会话；从历史点进来的则挂载指定会话 */
  useEffect(() => {
    if (!sessionsReady) return
    if (browserActive) {
      const url =
        web.activeTab?.url && web.activeTab.url !== 'about:blank' ? web.activeTab.url : ''
      if (!url) {
        activeSessionIdRef.current = null
        setActiveSessionId(null)
        return
      }
      const key = pageKey(url)
      const list = sessionsRef.current.filter(
        (item) => item.kind === 'web' && pageKey(item.url || item.filePath) === key,
      )
      const wanted = wantedSessionRef.current
      wantedSessionRef.current = null
      let pick = wanted ? list.find((item) => item.id === wanted) || null : null
      if (!pick) {
        list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        pick = list[0] || null
      }
      activeSessionIdRef.current = pick?.id || null
      setActiveSessionId(pick?.id || null)
      setSessionEpoch((v) => v + 1)
      return
    }
    if (!currentFile) {
      activeSessionIdRef.current = null
      setActiveSessionId(null)
      return
    }
    const list = sessionsRef.current.filter((item) => normPath(item.filePath) === normPath(currentFile))
    const wanted = wantedSessionRef.current
    wantedSessionRef.current = null
    let pick = wanted ? list.find((item) => item.id === wanted) || null : null
    if (!pick) {
      list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      pick = list[0] || null
    }
    activeSessionIdRef.current = pick?.id || null
    setActiveSessionId(pick?.id || null)
    setSessionEpoch((v) => v + 1)
  }, [currentFile, sessionsReady, browserActive, web.activeTabId, web.activeTab?.url])

  /* 切到「浏览」时保证至少有一个空白标签页 */
  useEffect(() => {
    if (!browserActive || !web.hydrated) return
    if (!web.tabs.length) web.createTab('')
  }, [browserActive, web.hydrated, web.tabs.length, web.createTab])

  /* 打开文件后跳转到指定行 */
  useEffect(() => {
    if (!currentFile) return
    const line = pendingJump.current
    pendingJump.current = null
    if (line) {
      requestAnimationFrame(() => editorRef.current?.goToLine(line))
    }
  }, [currentFile])

  /* 自动保存（防抖 800ms） */
  useEffect(() => {
    if (!api || !currentFile || !isEditablePath(currentFile)) return
    if (content === savedContent) return
    setSaveState('pending')
    const snapshot = content
    const timer = setTimeout(async () => {
      try {
        setSaveState('saving')
        await api.writeFile(currentFile, snapshot)
        lastWrite.current = Date.now()
        setSavedContent(snapshot)
        setSaveState('saved')
        if (isMarkdownPath(currentFile)) scheduleVaultScan()
      } catch (err) {
        setSaveState('error')
        notify(`保存失败：${err.message}`, 'error')
      }
    }, 800)
    return () => clearTimeout(timer)
  }, [content, savedContent, currentFile, api, notify, scheduleVaultScan])

  /* ---------------------------------------------------------- */
  /* 笔记库操作                                                    */
  /* ---------------------------------------------------------- */
  const chooseWorkspace = useCallback(async () => {
    if (!api) return
    await flushSave()
    const res = await api.chooseWorkspace()
    if (!res) return
    setRoot(res.root)
    setTree(res.tree)
    setCurrentFile(null)
    setContent('')
    setSavedContent('')
    setOutline([])
    setProposals([])
    setAiMessages([])
    setTagFilter(null)
    notify('笔记库已就绪')
  }, [api, flushSave, notify])

  const createEntry = useCallback(
    async (dir, isDir) => {
      if (!api || !dir) return
      const base = isDir ? '新建文件夹' : '未命名'
      const ext = isDir ? '' : '.md'
      let created = null
      for (let i = 1; i <= 60; i++) {
        const name = i === 1 ? `${base}${ext}` : `${base} ${i}${ext}`
        try {
          created = await api.createEntry({ dir, name, isDir })
          break
        } catch (err) {
          if (!/已存在/.test(err.message)) {
            notify(err.message, 'error')
            return
          }
        }
      }
      if (!created) return
      await refreshTree()
      scheduleVaultScan()
      if (isDir) {
        setRenamePath(created)
        setRenameIsNew(true)
      } else {
        await openFile(created)
        setRenamePath(created)
        setRenameIsNew(true)
      }
    },
    [api, refreshTree, openFile, notify, scheduleVaultScan],
  )

  const createNoteHere = useCallback(() => {
    if (!root) {
      chooseWorkspace()
      return
    }
    const dir = currentFile ? dirOf(currentFile) : root
    createEntry(dir, false)
  }, [root, currentFile, createEntry, chooseWorkspace])

  const doRename = useCallback(
    async (node, value) => {
      if (!api) return
      const isDir = node.type === 'dir'
      let name = value.trim()
      if (!isDir && !/\.[^./\\]+$/.test(name)) {
        // 改名时没写后缀：沿用原文件后缀；原本就没后缀（含新建笔记）则补 .md
        name += extOf(node.name) || '.md'
      }
      setRenamePath(null)
      setRenameIsNew(false)
      if (name === node.name) return
      try {
        const next = await api.renameEntry({ from: node.path, name })
        if (currentFile === node.path) setCurrentFile(next)
        await refreshTree()
        scheduleVaultScan()
      } catch (err) {
        notify(err.message, 'error')
      }
    },
    [api, currentFile, refreshTree, notify, scheduleVaultScan],
  )

  const doTrash = useCallback(
    async (node) => {
      if (!api) return
      const ok = window.confirm(`确定把「${node.name}」移到回收站？`)
      if (!ok) return
      try {
        await api.trashEntry(node.path)
        if (currentFile === node.path || (node.type === 'dir' && currentFile?.startsWith(node.path))) {
          setCurrentFile(null)
          setContent('')
          setSavedContent('')
          setOutline([])
        }
        setProposals((prev) => prev.filter((item) => item.filePath !== node.path))
        await refreshTree()
        scheduleVaultScan()
        notify('已移到回收站')
      } catch (err) {
        notify(err.message, 'error')
      }
    },
    [api, currentFile, refreshTree, notify, scheduleVaultScan],
  )

  const openNodeMenu = useCallback(
    (node, event) => {
      const items = []
      if (node.type === 'dir') {
        items.push({ label: '在此新建笔记', onClick: () => createEntry(node.path, false) })
        items.push({ label: '在此新建文件夹', onClick: () => createEntry(node.path, true) })
        items.push({ divider: true })
      }
      items.push({ label: '重命名', onClick: () => { setRenamePath(node.path); setRenameIsNew(false) } })
      items.push({ label: '移到回收站', danger: true, onClick: () => doTrash(node) })
      items.push({ divider: true })
      if (node.type === 'file') {
        items.push({
          label: '用系统默认程序打开',
          onClick: async () => {
            const res = await api?.openPath?.(node.path)
            if (res && !res.ok) notify(res.error || '无法用系统默认程序打开', 'error')
          },
        })
      }
      items.push({ label: '在文件管理器中显示', onClick: () => api?.revealEntry(node.path) })
      setMenu({ x: event.clientX, y: event.clientY, items })
    },
    [createEntry, doTrash, api, notify],
  )

  const openBlankMenu = useCallback(
    (event) => {
      if (!root) return
      setMenu({
        x: event.clientX,
        y: event.clientY,
        items: [
          { label: '新建笔记', onClick: () => createEntry(root, false) },
          { label: '新建文件夹', onClick: () => createEntry(root, true) },
          { divider: true },
          { label: '打开其他笔记库…', onClick: chooseWorkspace },
          { label: '刷新目录', onClick: refreshTree },
        ],
      })
    },
    [root, createEntry, chooseWorkspace, refreshTree],
  )

  /* ---------------------------------------------------------- */
  /* 双链 / 标签 / 属性                                            */
  /* ---------------------------------------------------------- */
  const openLink = useCallback(
    async (target) => {
      if (!api) return
      const note = resolve(target)
      if (note) {
        openFile(note.path)
        return
      }
      try {
        await flushSave()
        const created = await api.vault.createFromLink(target)
        await refreshTree()
        scheduleVaultScan()
        await openFile(created)
        notify(`已新建「${target}」`)
      } catch (err) {
        notify(err.message, 'error')
      }
    },
    [api, resolve, openFile, flushSave, refreshTree, scheduleVaultScan, notify],
  )

  const openMarkdownLink = useCallback(
    async (href) => {
      if (!api || !href) return
      const target = parseMarkdownHref(href, currentFile, vaultNotes)
      if (target.type === 'external') {
        await api.openExternal(target.url)
        return
      }
      if (target.type === 'invalid') {
        notify(`无法识别的链接：${href}`, 'error')
        return
      }

      const jumpToAnchor = (text, anchor) => {
        if (!anchor) return null
        const line = findHeadingLine(extractHeadingsFromText(text), anchor)
        if (!line) {
          notify(`未找到标题：${safeDecode(anchor)}`, 'error')
          return -1
        }
        return line
      }

      if (target.type === 'anchor') {
        const line = jumpToAnchor(editorRef.current?.getDoc?.() || content, target.anchor)
        if (line && line > 0) editorRef.current?.goToLine(line)
        return
      }

      // 非 Markdown 本地资源（PDF / 图片 / 附件）：直接交给系统打开，app:openPath 会校验存在性
      const isMdFile = target.type === 'file' && /\.(md|markdown)$/i.test(target.path)
      if (target.type === 'asset' || !isMdFile) {
        const res = await api.openPath?.(target.path)
        if (!res?.ok) notify(res?.error ? `无法打开：${res.error}` : `找不到链接目标：${target.path}`, 'error')
        return
      }

      // Markdown 文件（含带锚点的跨文件跳转）
      let exists = target.exists
      let textForAnchor = ''
      if (target.exists) {
        try {
          if (target.anchor) textForAnchor = (await api.readFile(target.path)).content
        } catch {
          exists = false
        }
      } else {
        try {
          textForAnchor = (await api.readFile(target.path)).content
          exists = true
        } catch {
          exists = false
        }
      }

      if (!exists) {
        notify(`找不到链接目标：${target.path}`, 'error')
        return
      }

      let line = null
      if (target.anchor) {
        if (!textForAnchor) {
          try {
            textForAnchor = (await api.readFile(target.path)).content
          } catch {
            textForAnchor = ''
          }
        }
        line = jumpToAnchor(textForAnchor, target.anchor)
        if (line === -1) line = null
      }
      await openFile(target.path, line || undefined)
    },
    [api, content, currentFile, notify, openFile, vaultNotes],
  )

  const openTag = useCallback(
    async (tag) => {
      setTagFilter(tag)
      setDockTab('links')
      setDockOpen(true)
      api?.setConfig({ dockTab: 'links', dockOpen: true })
      if (!api) return
      try {
        setTagNotes(await api.vault.notesByTag(tag))
      } catch {
        setTagNotes([])
      }
    },
    [],
  )

  const setProperty = useCallback((key, value) => {
    const editor = editorRef.current
    if (!editor) return
    const edit = setPropertyEdit(editor.getDoc(), key, value)
    editor.replaceRange(edit.from, edit.to, edit.insert)
  }, [])

  const removeProperty = useCallback((key) => {
    const editor = editorRef.current
    if (!editor) return
    const edit = removePropertyEdit(editor.getDoc(), key)
    editor.replaceRange(edit.from, edit.to, edit.insert)
  }, [])

  /* ---------------------------------------------------------- */
  /* AI 伴读                                                       */
  /* ---------------------------------------------------------- */
  const finalizeStream = useCallback((ctx, payload) => {
    const editor = editorRef.current
    const doc = editor ? editor.getDoc() : ''

    const finishMessage = (patch) => {
      setAiMessages((prev) =>
        prev.map((item) => (item.id === ctx.assistantId ? { ...item, streaming: false, ...patch } : item)),
      )
    }

    if (ctx.kind === 'edit') {
      const cleaned = cleanModelText(ctx.buffer)
      if (!payload.ok || !cleaned) {
        finishMessage({ content: ctx.buffer || (payload.aborted ? '（已取消）' : '') })
        if (payload.error && !payload.aborted) setAiError(payload.error)
        if (editor && ctx.tempId) editor.dropAnchor(ctx.tempId)
        return
      }

      // 锚点从发起动作那一刻起就挂在编辑器上跟着编辑平移，这里取它当前的位置
      const anchors = editor ? editor.getAnchors() : []
      const temp = anchors.find((item) => item.id === ctx.tempId)
      const from = temp ? temp.from : ctx.from
      const to = temp ? temp.to : ctx.to

      const result = createProposal(
        {
          filePath: ctx.filePath,
          action: ctx.action,
          op: ctx.op,
          from,
          to,
          originalText: ctx.originalText,
          newText: cleaned,
          turnId: ctx.turnId,
        },
        proposalsRef.current,
      )
      if (!result.ok) {
        finishMessage({ content: ctx.buffer })
        setAiError(result.error)
        if (editor && ctx.tempId) editor.dropAnchor(ctx.tempId)
        return
      }

      setProposals((prev) => [...prev, result.proposal])
      if (editor) {
        editor.setAnchors([
          ...anchors.filter((item) => item.id !== ctx.tempId),
          { id: result.proposal.id, from, to },
        ])
      }
      finishMessage({ content: '已生成一条修改建议，确认无误后点「接受」才会写进笔记。' })
      return
    }

    finishMessage({ content: ctx.buffer, quotes: verifyQuotes(doc, ctx.buffer) })
    if (!payload.ok && payload.error && !payload.aborted) setAiError(payload.error)
  }, [])

  useEffect(() => {
    if (!api) return undefined
    const offChunk = api.ai.onChunk(({ id, delta }) => {
      const ctx = streamRef.current
      if (!ctx || ctx.requestId !== id) return
      ctx.buffer += delta
      setAiMessages((prev) =>
        prev.map((item) => (item.id === ctx.assistantId ? { ...item, content: ctx.buffer } : item)),
      )
    })
    const offDone = api.ai.onDone((payload) => {
      const ctx = streamRef.current
      if (!ctx || ctx.requestId !== payload.id) return
      streamRef.current = null
      setAiBusy(false)
      finalizeStream(ctx, payload)
    })
    return () => {
      offChunk()
      offDone()
    }
  }, [finalizeStream])

  const startStream = useCallback(
    async (ctx) => {
      if (!api) return
      const requestId = uid('req')
      const userId = uid('m')
      const assistantId = uid('m')
      streamRef.current = { ...ctx, requestId, assistantId, buffer: '' }
      setAiBusy(true)
      setAiError(null)
      setAiMessages((prev) => [
        ...prev,
        { id: userId, role: 'user', label: ctx.userLabel, content: ctx.userContent },
        { id: assistantId, role: 'assistant', content: '', streaming: true },
      ])

      const res = await api.ai.chat({ id: requestId, messages: ctx.messages })
      // 流里已经发过 ai:done 的情况这里不会再处理；只有提前失败才会走到这
      if (res && !res.ok && res.error && streamRef.current?.requestId === requestId) {
        streamRef.current = null
        setAiBusy(false)
        setAiError(res.error)
        setAiMessages((prev) =>
          prev.map((item) => (item.id === assistantId ? { ...item, streaming: false } : item)),
        )
        if (ctx.tempId) editorRef.current?.dropAnchor(ctx.tempId)
      }
    },
    [],
  )

  const runAction = useCallback(
    async (action) => {
      const editor = editorRef.current
      if (!editor || !currentFile || aiBusy) return
      const sel = editor.getSelection()
      const doc = editor.getDoc()
      if (action !== 'continue' && !sel.text.trim()) {
        notify('先选中要处理的文字', 'error')
        return
      }

      const isInsert = action === 'continue'
      const from = isInsert ? editor.getCursor() : sel.from
      const to = isInsert ? from : sel.to
      const originalText = isInsert ? '' : sel.text
      const tempId = uid('tmp')
      editor.setAnchors([...editor.getAnchors(), { id: tempId, from, to }])

      await startStream({
        kind: 'edit',
        action,
        op: isInsert ? 'insert' : 'replace',
        filePath: currentFile,
        from,
        to,
        originalText,
        tempId,
        turnId: uid('turn'),
        messages: buildEditMessages({ action, selection: originalText, text: doc }),
        userLabel: EDIT_ACTIONS[action].label,
        userContent: originalText || '（在光标处续写）',
      })
    },
    [currentFile, aiBusy, notify, startStream],
  )

  const askAi = useCallback(
    async (question) => {
      const editor = editorRef.current
      if (!editor || !currentFile || aiBusy) return
      const sel = editor.getSelection()
      const doc = editor.getDoc()
      const history = aiMessages
        .filter((item) => !item.streaming && item.content)
        .map((item) => ({ role: item.role, content: item.content }))

      await startStream({
        kind: 'chat',
        filePath: currentFile,
        messages: buildChatMessages({ question, selection: sel.text, text: doc, history }),
        userLabel: '提问',
        userContent: question,
      })
    },
    [currentFile, aiBusy, aiMessages, startStream],
  )

  const stopAi = useCallback(() => {
    const ctx = streamRef.current
    if (ctx) api?.ai.abort(ctx.requestId)
  }, [])

  const acceptProposal = useCallback(
    (proposal) => {
      const editor = editorRef.current
      if (!editor) return
      const res = editor.applyProposal(proposal.id, {
        originalHash: proposal.originalHash,
        newText: proposal.newText,
      })
      if (!res.ok) {
        setProposals((prev) =>
          prev.map((item) => (item.id === proposal.id ? { ...item, status: 'conflict' } : item)),
        )
        notify('这段原文已经变了，建议已失效', 'error')
        return
      }
      setProposals((prev) =>
        prev.map((item) => (item.id === proposal.id ? { ...item, status: 'accepted' } : item)),
      )
      notify('已写入笔记')
    },
    [notify],
  )

  const dismissProposal = useCallback((proposal) => {
    editorRef.current?.dropAnchor(proposal.id)
    setProposals((prev) =>
      prev.map((item) => (item.id === proposal.id ? { ...item, status: 'dismissed' } : item)),
    )
  }, [])

  const locateProposal = useCallback((proposal) => {
    editorRef.current?.revealAnchor(proposal.id)
  }, [])

  /* 重新打开笔记时，把待审提案的锚点按原文内容找回来 */
  const pendingForFile = useMemo(
    () =>
      proposals.filter(
        (item) =>
          item.filePath === currentFile &&
          item.status !== 'accepted' &&
          item.status !== 'dismissed',
      ),
    [proposals, currentFile],
  )
  const pendingKey = pendingForFile.map((item) => item.id).join(',')

  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !currentFile) return
    const doc = editor.getDoc()
    const existing = new Map(editor.getAnchors().map((item) => [item.id, item]))
    const next = []
    const lost = []
    for (const proposal of pendingForFile) {
      const prev = existing.get(proposal.id)
      if (prev) {
        next.push(prev)
        continue
      }
      if (proposal.op === 'insert') {
        next.push({ id: proposal.id, from: proposal.from, to: proposal.to })
        continue
      }
      const range = relocateProposal(proposal, doc)
      if (!range) {
        lost.push(proposal.id)
        continue
      }
      next.push({ id: proposal.id, from: range[0], to: range[1] })
    }
    editor.setAnchors(next)
    if (lost.length) {
      setProposals((prev) =>
        prev.map((item) => (lost.includes(item.id) ? { ...item, status: 'conflict' } : item)),
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentFile, pendingKey])

  /* ---------------------------------------------------------- */
  /* 模式 / 字号 / 面板                                            */
  /* ---------------------------------------------------------- */
  const changeMode = useCallback((next) => {
    setMode(next)
    api?.setConfig({ mode: next })
  }, [])

  const changeHtmlView = useCallback(
    async (next) => {
      if (next === 'preview') {
        // 从源码切回预览前先落盘，否则预览读到的还是旧文件
        await flushSave()
      }
      setSelection({ from: 0, to: 0, text: '' })
      setHtmlView(next)
    },
    [flushSave],
  )

  /* ---------------------------- 视图缩放 ---------------------------- */
  const changeCodeZoom = useCallback((next) => {
    setCodeZoom((prev) => {
      const raw = typeof next === 'function' ? next(prev) : next
      const value = clampZoom(raw)
      api?.setConfig({ codeZoom: value })
      return value
    })
  }, [])

  const stepCodeZoom = useCallback(
    (dir) => changeCodeZoom((prev) => stepZoom(prev, dir)),
    [changeCodeZoom],
  )

  const resetCodeView = useCallback(() => {
    changeCodeZoom(1)
  }, [changeCodeZoom])

  const changeHtmlZoom = useCallback((next) => {
    setHtmlZoom((prev) => {
      const raw = typeof next === 'function' ? next(prev) : next
      const value = clampZoom(raw)
      api?.setConfig({ htmlZoom: value })
      return value
    })
  }, [])

  const stepHtmlZoom = useCallback(
    (dir) => changeHtmlZoom((prev) => stepZoom(prev, dir)),
    [changeHtmlZoom],
  )

  /* ------------------------ AI 助手面板开关 ------------------------ */
  const toggleAgentPanel = useCallback(() => {
    setAgentPanelOpen((prev) => {
      const value = !prev
      api?.setConfig({ agentPanelOpen: value })
      return value
    })
  }, [])

  const closeAgentPanel = useCallback(() => {
    setAgentPanelOpen(false)
    api?.setConfig({ agentPanelOpen: false })
  }, [])

  /* Agent 通过工具改了文件：刷新文件树；如果改的是当前文件，把磁盘上的新内容同步回编辑器/预览。
     注意：不能只 setContent —— CodeMirror 的文档是初始化时建的，必须用 replaceRange 替换全文。 */
  const handleAgentFilesChanged = useCallback(
    async (paths) => {
      if (!api) return
      await refreshTree()
      scheduleVaultScan()
      const changed = (paths || []).map(normPath)
      if (!currentFile || !changed.length || !changed.includes(normPath(currentFile))) return
      if (isEditablePath(currentFile)) {
        try {
          const res = await api.readFile(currentFile)
          const ed = editorRef.current
          if (ed && typeof ed.replaceRange === 'function' && ed.getDoc() !== res.content) {
            ed.replaceRange(0, ed.getDoc().length, res.content)
          }
          setContent(res.content)
          setSavedContent(res.content)
          setSaveState('saved')
          lastWrite.current = Date.now()
          if (kindOfPath(currentFile) === 'md') scheduleVaultScan()
        } catch (err) {
          notify(`同步 AI 修改后的文件失败：${err.message}`, 'error')
        }
      }
      // HTML 预览 / 图片预览靠重建组件重新加载
      setFileVersion((v) => v + 1)
    },
    [api, currentFile, refreshTree, scheduleVaultScan, notify],
  )

  const toggleMode = useCallback(() => {
    if (isHtml) {
      changeHtmlView(htmlView === 'preview' ? 'source' : 'preview')
      return
    }
    if (isMd) changeMode(mode === 'wysiwyg' ? 'source' : 'wysiwyg')
  }, [isHtml, isMd, htmlView, changeHtmlView, mode, changeMode])

  const changeFontSize = useCallback((delta) => {
    setFontSize((prev) => {
      const next = Math.min(28, Math.max(12, prev + delta))
      api?.setConfig({ fontSize: next })
      return next
    })
  }, [])

  const resetFontSize = useCallback(() => {
    setFontSize(16)
    api?.setConfig({ fontSize: 16 })
  }, [])

  const switchDock = useCallback((tab) => {
    setDockTab(tab)
    setDockOpen(true)
    // 用户没手动拖过宽度时，AI 页签用更宽的默认值
    if (!dockTouched.current) {
      const w = tab === 'ai' ? DOCK_AI_DEFAULT : DOCK_DEFAULT
      setDockWidth(w)
      api?.setConfig({ dockTab: tab, dockOpen: true, dockWidth: w })
    } else {
      api?.setConfig({ dockTab: tab, dockOpen: true })
    }
  }, [])

  const closeDock = useCallback(() => {
    setDockOpen(false)
    api?.setConfig({ dockOpen: false })
  }, [])

  /* 菜单事件里会用到最新的浏览器方法，用 ref 取，避免 web 对象每次渲染变化导致反复订阅 */
  const webRef = useRef(web)
  webRef.current = web

  /* ---------------------------------------------------------- */
  /* 菜单事件                                                      */
  /* ---------------------------------------------------------- */
  useEffect(() => {
    if (!api) return
    const off = api.onMenu((action) => {
      const text = String(action || '')
      if (text.startsWith('set-engine:')) {
        const next = text.slice('set-engine:'.length) === 'dsh' ? 'dsh' : 'builtin'
        api.ai
          .setSettings({ engine: next })
          .then((settings) => {
            setAiSettings(settings)
            notify(
              next === 'dsh'
                ? '已切换到 DeepSeek Harness（dsh）引擎，下一条消息开始生效'
                : '已切换到内置 Agent 引擎，下一条消息开始生效',
            )
          })
          .catch((err) => notify(`切换引擎失败：${err?.message || err}`, 'error'))
        return
      }
      if (text.startsWith('set-theme:')) {
        changeTheme(text.slice('set-theme:'.length))
        return
      }
      if (text.startsWith('set-sidebar-tab:')) {
        const tab = text.slice('set-sidebar-tab:'.length)
        if (['sessions', 'files', 'browser'].includes(tab)) {
          switchSidebarTab(tab)
          setSidebarOpen(true)
          api.setConfig({ sidebarOpen: true })
        }
        return
      }
      if (text.startsWith('set-search-engine:')) {
        const key = text.slice('set-search-engine:'.length)
        if (SEARCH_ENGINES[key]) {
          webRef.current.setSearchEngine(key)
          notify(`默认搜索引擎已切换为 ${SEARCH_ENGINES[key].label}`)
        }
        return
      }
      switch (text) {
        case 'new-note':
          createNoteHere()
          break
        case 'new-folder':
          if (root) createEntry(currentFile ? dirOf(currentFile) : root, true)
          break
        case 'open-workspace':
          chooseWorkspace()
          break
        case 'quick-open':
          setShowQuickOpen(true)
          break
        case 'search':
          setShowSearch(true)
          break
        case 'save':
          flushSave()
          break
        case 'toggle-mode':
          toggleMode()
          break
        case 'open-ai-settings':
          setShowAiSettings(true)
          break
        case 'open-image-settings':
          setShowImageSettings(true)
          break
        case 'open-theme-settings':
          setShowThemeSettings(true)
          break
        case 'toggle-outline':
          if (dockOpen && dockTab === 'outline') closeDock()
          else switchDock('outline')
          break
        case 'toggle-ai':
          if (browserActive) {
            toggleAgentPanel()
          } else if (isMd) {
            if (dockOpen && dockTab === 'ai') closeDock()
            else switchDock('ai')
          } else if (isPdf) {
            setPdfPanelOpen((v) => !v)
          } else if (currentFile) {
            toggleAgentPanel()
          }
          break
        case 'toggle-links':
          if (dockOpen && dockTab === 'links') closeDock()
          else switchDock('links')
          break
        case 'hide-right-panel':
          if (isPdf) setPdfPanelOpen(false)
          else if (isMd && !browserActive) closeDock()
          else closeAgentPanel()
          break
        case 'toggle-sidebar':
          setSidebarOpen((v) => {
            api?.setConfig({ sidebarOpen: !v })
            return !v
          })
          break
        case 'font-in':
          changeFontSize(1)
          break
        case 'font-out':
          changeFontSize(-1)
          break
        case 'font-reset':
          resetFontSize()
          break
        case 'zoom-code-in':
          stepCodeZoom(1)
          break
        case 'zoom-code-out':
          stepCodeZoom(-1)
          break
        case 'zoom-code-reset':
          resetCodeView()
          break
        case 'zoom-html-in':
          stepHtmlZoom(1)
          break
        case 'zoom-html-out':
          stepHtmlZoom(-1)
          break
        case 'zoom-html-reset':
          changeHtmlZoom(1)
          break
        case 'zoom-web-in':
          webRef.current.zoomStep(1)
          break
        case 'zoom-web-out':
          webRef.current.zoomStep(-1)
          break
        case 'zoom-web-reset':
          webRef.current.zoomReset()
          break
        case 'browser-back':
          webRef.current.back()
          break
        case 'browser-forward':
          webRef.current.forward()
          break
        case 'browser-reload':
          webRef.current.reload()
          break
        default:
          break
      }
    })
    return off
  }, [
    api,
    createNoteHere,
    createEntry,
    currentFile,
    root,
    chooseWorkspace,
    flushSave,
    toggleMode,
    dockOpen,
    dockTab,
    closeDock,
    switchDock,
    isMd,
    isPdf,
    browserActive,
    toggleAgentPanel,
    switchSidebarTab,
    notify,
    changeTheme,
    changeFontSize,
    resetFontSize,
    stepCodeZoom,
    resetCodeView,
    stepHtmlZoom,
    changeHtmlZoom,
    closeAgentPanel,
  ])

  /* 关闭时保存 */
  useEffect(() => {
    const beforeUnload = () => {
      if (currentFile && isEditablePath(currentFile) && content !== savedContent) {
        api?.writeFile(currentFile, content)
      }
      try {
        api?.sessions?.save?.(sessionsRef.current)
      } catch {
        /* 忽略 */
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [api, currentFile, content, savedContent])

  const files = useMemo(() => {
    return flattenFiles(tree).map((file) => ({
      ...file,
      rel: root ? file.path.slice(root.length).replace(/^[\\/]/, '') : file.name,
    }))
  }, [tree, root])
  const stats = useMemo(() => countStats(content), [content])
  const dirty = !!currentFile && isEditable && content !== savedContent
  const relFile = useMemo(() => {
    if (!currentFile || !root) return ''
    return currentFile.slice(root.length).replace(/^[\\/]/, '')
  }, [currentFile, root])
  const relDir = useMemo(() => {
    if (!currentFile || !root) return ''
    return dirOf(currentFile.slice(root.length).replace(/^[\\/]/, ''))
  }, [currentFile, root])

  useEffect(() => {
    const title = browserActive
      ? `${web.activeTab?.title || '浏览'} — AiNotes`
      : currentFile
        ? `${dirty ? '• ' : ''}${baseName(currentFile)} — AiNotes`
        : 'AiNotes'
    document.title = title
  }, [currentFile, dirty, browserActive, web.activeTab?.title])

  const handleSelection = useCallback((next) => {
    setSelection((prev) =>
      prev.from === next.from && prev.to === next.to && prev.text === next.text ? prev : next,
    )
  }, [])

  /* 中间区域宽度：用来收紧两边留白，窄的时候内容不被挤成一竖条 */
  useEffect(() => {
    if (!mainNode || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => {
      setMainWidth(Math.round(mainNode.getBoundingClientRect().width))
    })
    ro.observe(mainNode)
    setMainWidth(Math.round(mainNode.getBoundingClientRect().width))
    return () => ro.disconnect()
  }, [mainNode])

  /* 窗口缩小时把两边宽度收回，保证中间至少留 CENTER_MIN */
  useEffect(() => {
    const onResize = () => {
      const total = window.innerWidth
      const right = dockShown ? (isMd && !browserActive ? dockWidth : agentWidth) : 0
      const left = sidebarOpen ? sidebarWidth : 0
      if (total - left - right >= CENTER_MIN) return
      if (dockShown && (isMd && !browserActive ? dockWidth : agentWidth) > DOCK_MIN) {
        const next = clampWidth(total - left - CENTER_MIN, DOCK_MIN, DOCK_MAX)
        if (isMd && !browserActive) setDockWidth(next)
        else setAgentWidth(next)
      } else if (sidebarOpen && sidebarWidth > SIDEBAR_MIN) {
        setSidebarWidth(clampWidth(total - right - CENTER_MIN, SIDEBAR_MIN, SIDEBAR_MAX))
      }
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [sidebarOpen, dockShown, isMd, browserActive, sidebarWidth, dockWidth, agentWidth])

  /* 拖动分隔条调整宽度：移动时实时生效，松开才写配置 */
  const startResize = useCallback(
    (side, event) => {
      if (event.button !== 0) return
      event.preventDefault()
      const startX = event.clientX
      const startW = side === 'left' ? sidebarWidth : side === 'agent' ? agentWidth : dockWidth
      const total = window.innerWidth
      const rightWidth = browserActive
        ? agentPanelOpen
          ? agentWidth
          : 0
        : isMd
          ? dockOpen
            ? dockWidth
            : 0
          : agentable && agentPanelOpen
            ? agentWidth
            : 0
      setResizing(side)
      document.body.classList.add('is-resizing')
      let finalWidth = startW

      const onMove = (ev) => {
        const dx = ev.clientX - startX
        if (side === 'left') {
          const other = rightWidth
          const max = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, total - other - CENTER_MIN))
          finalWidth = clampWidth(startW + dx, SIDEBAR_MIN, max)
          setSidebarWidth(finalWidth)
        } else {
          const other = sidebarOpen ? sidebarWidth : 0
          const max = Math.max(DOCK_MIN, Math.min(DOCK_MAX, total - other - CENTER_MIN))
          finalWidth = clampWidth(startW - dx, DOCK_MIN, max)
          if (side === 'agent') setAgentWidth(finalWidth)
          else {
            dockTouched.current = true
            setDockWidth(finalWidth)
          }
        }
      }
      const onUp = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        document.body.classList.remove('is-resizing')
        setResizing(null)
        if (side === 'left') api?.setConfig({ sidebarWidth: finalWidth })
        else if (side === 'agent') api?.setConfig({ agentWidth: finalWidth })
        else api?.setConfig({ dockWidth: finalWidth })
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    },
    [sidebarWidth, dockWidth, agentWidth, dockOpen, sidebarOpen, isMd, agentable, agentPanelOpen, browserActive],
  )

  /* 双击分隔条：恢复默认宽度 */
  const resetResize = useCallback(
    (side) => {
      if (side === 'left') {
        setSidebarWidth(SIDEBAR_DEFAULT)
        api?.setConfig({ sidebarWidth: SIDEBAR_DEFAULT })
      } else if (side === 'agent') {
        setAgentWidth(DOCK_AI_DEFAULT)
        api?.setConfig({ agentWidth: DOCK_AI_DEFAULT })
      } else {
        const w = dockTab === 'ai' ? DOCK_AI_DEFAULT : DOCK_DEFAULT
        dockTouched.current = false
        setDockWidth(w)
        api?.setConfig({ dockWidth: w })
      }
    },
    [dockTab],
  )

  /* 中间阅读区的左右留白：面板拖宽 / 窗口变窄时自动收紧 */
  const editorPad = mainWidth ? (mainWidth < 520 ? 14 : mainWidth < 760 ? 20 : 28) : 28

  /* ---------------------------------------------------------- */
  /* 渲染                                                          */
  /* ---------------------------------------------------------- */
  if (!ready) return <div className="app" />

  if (!root) {
    return (
      <div className="app">
        <div className="main">
          <div className="welcome">
            <div className="welcome-card">
              <div className="welcome-logo">N</div>
              <h1>AiNotes</h1>
              <p>
                纯 Markdown 的本地笔记本。文件就存在你自己的文件夹里，
                随时可以用 Typora、Obsidian 或任意编辑器打开。
              </p>
              <div className="actions">
                <button className="btn primary" onClick={chooseWorkspace}>
                  选择笔记库文件夹
                </button>
              </div>
              <div className="welcome-hints">
                <div className="hint">
                  <b>所见即所得</b>
                  默认像 Typora 一样渲染标题、粗体、代码、图片，光标所在行才露出语法记号。
                </div>
                <div className="hint">
                  <b>一键切源码</b>
                  Ctrl + / 切到 Markdown 源码模式，改复杂格式更精确。
                </div>
                <div className="hint">
                  <b>AI 伴读</b>
                  选中文字就能润色、缩写、扩写、续写；修改先变成建议，你点头才写进笔记。
                </div>
                <div className="hint">
                  <b>笔记互联</b>
                  用 [[笔记名]] 建立双链，右侧能看到谁链接了这篇笔记。
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  /* 统一的 AI 面板（Agent）：所有非 PDF 文件共用；Markdown 放在右侧「AI」页签，其他文件独占右栏。
     当前文件挂载它最近一次会话（或从历史里点选的会话）；面板首次发消息时才创建会话记录。 */
  const activeSession = activeSessionId
    ? sessions.find((item) => item.id === activeSessionId) || null
    : null
  const fileSession =
    activeSession && currentFile && normPath(activeSession.filePath) === normPath(currentFile)
      ? activeSession
      : null
  const agentSession = fileSession && fileSession.kind === 'agent' ? fileSession : null
  const pdfSession = fileSession && fileSession.kind === 'pdf' ? fileSession : null
  const agentPanel = currentFile ? (
    <AgentPanel
      key={`${currentFile}:${sessionEpoch}`}
      session={agentSession}
      onEnsureSession={() => ensureSession({ filePath: currentFile, kind: 'agent' })}
      onUpdateSession={syncSession}
      onNewSession={startNewSession}
      filePath={currentFile}
      relPath={relFile}
      kind={currentKind}
      kindLabel={kindLabelOfPath(currentFile)}
      selection={selection}
      content={isEditable ? content : ''}
      settings={aiSettings}
      engine={aiSettings?.engine === 'dsh' ? 'dsh' : 'builtin'}
      beforeRun={flushSave}
      onOpenSettings={() => setShowAiSettings(true)}
      onOpenExternal={(url) => api?.openExternal(url)}
      onNotify={notify}
      onFilesChanged={handleAgentFilesChanged}
      onOpenFile={(target) => openFile(target)}
    />
  ) : null

  const webUrl =
    web.activeTab?.url && web.activeTab.url !== 'about:blank' ? web.activeTab.url : ''
  const webSession =
    activeSession &&
    activeSession.kind === 'web' &&
    webUrl &&
    pageKey(activeSession.url || activeSession.filePath) === pageKey(webUrl)
      ? activeSession
      : null
  const webPanel = (
    <WebAiPanel
      key={`web:${web.activeTabId || 'none'}:${sessionEpoch}`}
      session={webSession}
      onEnsureSession={() => {
        const url =
          web.activeTab?.url && web.activeTab.url !== 'about:blank' ? web.activeTab.url : ''
        if (!url) {
          notify('先在地址栏输入网址打开一个网页，再向 AI 提问')
          return null
        }
        return ensureSession({
          filePath: url,
          kind: 'web',
          url,
          pageTitle: web.activeTab?.title || '',
          relPath: displayUrl(url),
        })
      }}
      onUpdateSession={syncSession}
      onNewSession={startNewSession}
      settings={aiSettings}
      selection={web.selection}
      pageInfo={{ tabId: web.activeTabId, url: webUrl, title: web.activeTab?.title || '' }}
      getPageText={() =>
        web.activeTabId && api?.web?.getPageText
          ? api.web.getPageText(web.activeTabId)
          : Promise.resolve('')
      }
      request={webRequest}
      onRequestConsumed={() => setWebRequest(null)}
      onOpenSettings={() => setShowAiSettings(true)}
      onOpenExternal={(url) => api?.openExternal(url)}
      onNotify={notify}
    />
  )

  const dockPanels = {
    outline: <Outline items={outline} onJump={(pos) => editorRef.current?.goTo(pos)} />,
    ai: agentPanel,
    links: (
      <LinksPanel
        content={content}
        resolve={resolve}
        backlinks={backlinks}
        vaultTags={vaultTags}
        tagFilter={tagFilter}
        tagNotes={tagNotes}
        onOpenFile={(path) => openFile(path)}
        onCreateFromLink={openLink}
        onOpenTag={openTag}
        onClearTagFilter={() => setTagFilter(null)}
        onSetProperty={setProperty}
        onRemoveProperty={removeProperty}
      />
    ),
  }

  return (
    <div className="app">
      <aside
        className={`sidebar${sidebarOpen ? '' : ' is-hidden'}`}
        style={sidebarOpen ? { width: sidebarWidth, minWidth: sidebarWidth } : undefined}
      >
        <div className="sidebar-nav" role="tablist" aria-label="侧栏切换">
          {SIDEBAR_TABS.map(({ key, label, Icon }) => {
            const active = sidebarTab === key
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                className={`sidebar-nav-item${active ? ' is-active' : ''}`}
                title={label}
                onClick={() => switchSidebarTab(key)}
              >
                <Icon />
                {active ? <span>{label}</span> : null}
              </button>
            )
          })}
        </div>
        {sidebarTab === 'browser' ? (
          <BrowserSidebar
            tabs={web.tabs}
            activeTabId={web.activeTabId}
            onNewTab={() => web.createTab('')}
            onSelectTab={web.selectTab}
            onCloseTab={web.closeTab}
            bookmarks={web.bookmarks}
            onOpenBookmark={(url) => web.openUrl(url)}
            onRemoveBookmark={web.removeBookmark}
            history={web.history}
            onOpenHistory={(url) => web.openUrl(url)}
            onClearHistory={web.clearHistory}
            downloads={web.downloads}
            onOpenDownloadFolder={web.openDownloadFolder}
            onRemoveDownload={web.removeDownload}
          />
        ) : sidebarTab === 'sessions' ? (
          <SessionHistory
            sessions={sessions}
            activeId={activeSessionId}
            workspaceRoot={root}
            onOpen={openSession}
            onRename={renameSession}
            onDelete={deleteSession}
          />
        ) : (
          <>
            <div className="sidebar-head">
              <div
                className="workspace-name"
                title={root}
                onContextMenu={(e) => {
                  e.preventDefault()
                  openBlankMenu(e)
                }}
              >
                <BookIcon />
                <span>{baseName(root)}</span>
              </div>
              <div className="sidebar-actions">
                <button className="btn primary" onClick={createNoteHere}>
                  <PlusIcon />
                  新建
                </button>
                <button
                  className="btn ghost"
                  title="新建文件夹"
                  onClick={() => createEntry(currentFile ? dirOf(currentFile) : root, true)}
                >
                  <FolderPlusIcon />
                </button>
                <button
                  className="btn ghost icon"
                  title="打开其他笔记库"
                  onClick={chooseWorkspace}
                >
                  <SidebarIcon />
                </button>
              </div>
              <button className="search-trigger" onClick={() => setShowSearch(true)}>
                <SearchIcon />
                搜索笔记
                <kbd>Ctrl Shift F</kbd>
              </button>
            </div>
            <div className="tree-scroll" onContextMenu={openBlankMenu}>
              <FileTree
                nodes={tree}
                activePath={currentFile}
                onOpen={(p) => openFile(p)}
                onMenu={openNodeMenu}
                renamePath={renamePath}
                renameIsNew={renameIsNew}
                onRename={doRename}
                onCancelRename={() => {
                  setRenamePath(null)
                  setRenameIsNew(false)
                }}
              />
            </div>
          </>
        )}
      </aside>

      {sidebarOpen ? (
        <div
          className={`resizer resizer-left${resizing === 'left' ? ' is-active' : ''}`}
          role="separator"
          aria-orientation="vertical"
          title="拖动调整侧栏宽度，双击恢复默认"
          onMouseDown={(e) => startResize('left', e)}
          onDoubleClick={() => resetResize('left')}
        />
      ) : null}

      <main
        className="main"
        ref={setMainNode}
        style={{ '--editor-pad': `${editorPad}px` }}
      >
        <header className="titlebar">
          <button
            className="btn icon"
            title="显示/隐藏侧栏 (Ctrl+\)"
            onClick={() => setSidebarOpen((v) => !v)}
          >
            <SidebarIcon />
          </button>
          {browserActive ? (
            <>
              <div className="doc-title">{web.activeTab?.title || '浏览'}</div>
              <div className="doc-path">
                {web.activeTab?.url && web.activeTab.url !== 'about:blank'
                  ? displayUrl(web.activeTab.url)
                  : '新标签页'}
              </div>
            </>
          ) : currentFile ? (
            <>
              <div className="doc-title">
                {baseName(currentFile)}
                {dirty ? <span className="dot" /> : null}
              </div>
              {relDir ? <div className="doc-path">{relDir}</div> : <div className="doc-path" />}
            </>
          ) : (
            <div className="doc-path">未打开笔记</div>
          )}
          <div className="titlebar-right">
            {!browserActive && currentFile && isMd ? (
              <div className="segmented" role="group" aria-label="编辑模式">
                <button
                  className={`icon-only${mode === 'wysiwyg' ? ' active' : ''}`}
                  onClick={() => changeMode('wysiwyg')}
                  title="所见即所得（实时渲染）"
                  aria-label="所见即所得"
                  aria-pressed={mode === 'wysiwyg'}
                >
                  <PreviewModeIcon />
                </button>
                <button
                  className={`icon-only${mode === 'source' ? ' active' : ''}`}
                  onClick={() => changeMode('source')}
                  title="Markdown 源码（Ctrl+/）"
                  aria-label="Markdown 源码"
                  aria-pressed={mode === 'source'}
                >
                  <SourceModeIcon />
                </button>
              </div>
            ) : !browserActive && currentFile && isHtml ? (
              <div className="segmented" role="group" aria-label="HTML 视图">
                <button
                  className={`icon-only${htmlView === 'preview' ? ' active' : ''}`}
                  onClick={() => changeHtmlView('preview')}
                  title="HTML 预览（沙箱）"
                  aria-label="HTML 预览"
                  aria-pressed={htmlView === 'preview'}
                >
                  <PreviewModeIcon />
                </button>
                <button
                  className={`icon-only${htmlView === 'source' ? ' active' : ''}`}
                  onClick={() => changeHtmlView('source')}
                  title="HTML 源码（Ctrl+/）"
                  aria-label="HTML 源码"
                  aria-pressed={htmlView === 'source'}
                >
                  <SourceModeIcon />
                </button>
              </div>
            ) : null}
            {browserActive ? null : (
              <button
                className="btn icon"
                title="主题设置"
                aria-label="主题设置"
                onClick={() => setShowThemeSettings(true)}
              >
                <ThemeIcon />
              </button>
            )}
            {browserActive ? null : (
              <button
                className="btn icon"
                title="图片保存位置设置"
                onClick={() => setShowImageSettings(true)}
              >
                <SettingsIcon />
              </button>
            )}
            {browserActive ? (
              <button
                className="btn icon"
                title={agentPanelOpen ? '隐藏 AI 助手面板' : '显示 AI 助手面板'}
                aria-label="显示或隐藏 AI 助手面板"
                onClick={toggleAgentPanel}
              >
                <PanelIcon />
              </button>
            ) : currentFile ? (
              <button
                className="btn icon"
                title={
                  isPdf
                    ? pdfPanelOpen
                      ? '隐藏 PDF 右侧面板（划线 · 笔记 · AI）'
                      : '显示 PDF 右侧面板（划线 · 笔记 · AI）'
                    : isMd
                      ? '显示/隐藏右侧面板'
                      : agentPanelOpen
                        ? '隐藏 AI 助手面板'
                        : '显示 AI 助手面板'
                }
                aria-label={isPdf ? '显示或隐藏 PDF 右侧面板' : isMd ? '显示或隐藏右侧面板' : '显示或隐藏 AI 助手面板'}
                onClick={() => {
                  if (isPdf) setPdfPanelOpen((v) => !v)
                  else if (isMd) {
                    if (dockOpen) closeDock()
                    else switchDock(dockTab)
                  } else toggleAgentPanel()
                }}
              >
                <PanelIcon />
              </button>
            ) : null}
          </div>
        </header>

        <div className="editor-area">
          {browserActive ? (
            <BrowserWorkspace web={web} searchEngine={web.searchEngine} />
          ) : currentFile && isPdf ? (
            <PdfViewer
              key={currentFile}
              session={pdfSession}
              sessionKey={sessionEpoch}
              onEnsureSession={() => ensureSession({ filePath: currentFile, kind: 'pdf' })}
              onUpdateSession={syncSession}
              onNewSession={startNewSession}
              filePath={currentFile}
              relPath={relFile}
              files={files}
              panelOpen={pdfPanelOpen}
              onPanelOpenChange={setPdfPanelOpen}
              onNotify={notify}
              onOpenNote={openFile}
              aiSettings={aiSettings}
              onOpenAiSettings={() => setShowAiSettings(true)}
              onOpenLink={openLink}
              resolveLink={resolve}
              onOpenTag={openTag}
              onEditorMenu={(payload) => setMenu(payload)}
              onOpenImageSettings={() => setShowImageSettings(true)}
              onNoteCreated={() => {
                refreshTree()
                scheduleVaultScan()
              }}
            />
          ) : currentFile && isMd ? (
            <EditorPane
              key={currentFile}
              ref={editorRef}
              filePath={currentFile}
              content={content}
              mode={mode}
              fontSize={fontSize}
              onChange={setContent}
              onCursor={setCursor}
              onOutline={setOutline}
              onSelection={handleSelection}
              onOpenLink={openLink}
              onOpenTag={openTag}
              onOpenMdLink={openMarkdownLink}
              onOpenExternal={(url) => api?.openExternal(url)}
              resolveLink={resolve}
              onMenu={(payload) => setMenu(payload)}
              onNotify={notify}
              onOpenImageSettings={() => setShowImageSettings(true)}
            />
          ) : currentFile && isHtml && htmlView === 'preview' ? (
            <HtmlPreview
              key={`${currentFile}:${fileVersion}`}
              filePath={currentFile}
              relPath={relFile}
              zoom={htmlZoom}
              onZoomChange={changeHtmlZoom}
              onSelection={handleSelection}
              onNotify={notify}
            />
          ) : currentFile && isEditable ? (
            <div className="code-pane">
              <div className="pane-toolbar">
                <div className="pane-meta">
                  <span className="image-badge">
                    {isHtml ? 'HTML 源码' : kindLabelOfPath(currentFile)}
                  </span>
                  <span className="pane-hint">Ctrl + 滚轮可缩放字号</span>
                </div>
                <ZoomControls
                  zoom={codeZoom}
                  onStep={(dir) => stepCodeZoom(dir)}
                  onReset={resetCodeView}
                  resetTitle="字号恢复 100%"
                />
              </div>
              <EditorPane
                key={`${currentFile}:${isHtml ? 'html-src' : 'code'}`}
                ref={editorRef}
                filePath={currentFile}
                content={content}
                variant="code"
                lang={languageOfPath(currentFile)}
                fontSize={Math.max(9, Math.min(48, Math.round(fontSize * codeZoom)))}
                onChange={setContent}
                onCursor={setCursor}
                onOutline={setOutline}
                onSelection={handleSelection}
                onMenu={(payload) => setMenu(payload)}
                onNotify={notify}
                onZoomWheel={stepCodeZoom}
              />
            </div>
          ) : currentFile && isImage ? (
            <ImagePreview
              key={`${currentFile}:${fileVersion}`}
              filePath={currentFile}
              onNotify={notify}
            />
          ) : currentFile ? (
            <UnsupportedFile filePath={currentFile} onNotify={notify} />
          ) : (
            <div className="editor-placeholder">
              <div className="big">还没有打开笔记</div>
              <div>
                从左侧选一篇，或者按 <b>Ctrl + N</b> 新建一条
              </div>
            </div>
          )}
        </div>

        <footer className="statusbar">
          {browserActive ? (
            <>
              <span>网页浏览</span>
              <span>{web.tabs.length} 个标签页</span>
              {web.activeTab?.loading ? <span>加载中…</span> : null}
              <span className="sep" />
              <span>缩放 {Math.round((web.activeTab?.zoom || 1) * 100)}%</span>
            </>
          ) : isPdf ? (
            <span>PDF 文档</span>
          ) : isImage ? (
            <span>{kindLabelOfPath(currentFile)}</span>
          ) : isUnsupported ? (
            <span>{kindLabelOfPath(currentFile) || '未知类型文件'}</span>
          ) : (
            <>
              <span>{stats.words} 字</span>
              <span>{stats.chars} 字符</span>
              <span>
                第 {cursor.line} 行 第 {cursor.col} 列
              </span>
            </>
          )}
          {!browserActive ? <span className="sep" /> : null}
          {!isEditable || browserActive ? null : (
            <>
              <span className={`state${saveState === 'pending' || saveState === 'saving' ? ' saving' : ''}`}>
                {saveState === 'saving'
                  ? '保存中…'
                  : saveState === 'pending'
                    ? '待保存'
                    : saveState === 'error'
                      ? '保存失败'
                      : dirty
                        ? '未保存'
                        : '已保存'}
              </span>
              <span>
                {isMd
                  ? mode === 'wysiwyg'
                    ? '实时渲染'
                    : '源码'
                  : isHtml
                    ? htmlView === 'preview'
                      ? '预览'
                      : '源码'
                    : kindLabelOfPath(currentFile)}
              </span>
            </>
          )}
          {!isEditable || browserActive ? null : (
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button className="btn icon" style={{ width: 20, height: 18 }} onClick={() => changeFontSize(-1)}>
                A-
              </button>
              <span style={{ width: 18, textAlign: 'center' }}>{fontSize}</span>
              <button className="btn icon" style={{ width: 20, height: 18 }} onClick={() => changeFontSize(1)}>
                A+
              </button>
            </span>
          )}
        </footer>
      </main>

      {dockShown ? (
        <>
          <div
            className={`resizer resizer-right${resizing === 'right' || resizing === 'agent' ? ' is-active' : ''}`}
            role="separator"
            aria-orientation="vertical"
            title="拖动调整右侧面板宽度，双击恢复默认"
            onMouseDown={(e) => startResize(isMd && !browserActive ? 'right' : 'agent', e)}
            onDoubleClick={() => resetResize(isMd && !browserActive ? 'right' : 'agent')}
          />
          {browserActive ? (
            <RightDock
              tab="ai"
              tabs={AGENT_ONLY_TABS}
              width={agentWidth}
              onTab={() => {}}
              onClose={closeAgentPanel}
              panels={{ ai: webPanel }}
            />
          ) : isMd ? (
            <RightDock
              tab={dockTab}
              width={dockWidth}
              onTab={switchDock}
              onClose={closeDock}
              panels={dockPanels}
              badges={{ links: backlinks.length || 0 }}
            />
          ) : (
            <RightDock
              tab="ai"
              tabs={AGENT_ONLY_TABS}
              width={agentWidth}
              onTab={() => {}}
              onClose={closeAgentPanel}
              panels={{ ai: agentPanel }}
            />
          )}
        </>
      ) : null}

      {showQuickOpen ? (
        <QuickOpen
          files={files}
          onPick={(file) => {
            setShowQuickOpen(false)
            openFile(file.path)
          }}
          onClose={() => setShowQuickOpen(false)}
        />
      ) : null}

      {showSearch ? (
        <SearchModal
          onPick={(hit) => {
            setShowSearch(false)
            openFile(hit.path, hit.line)
          }}
          onClose={() => setShowSearch(false)}
        />
      ) : null}

      {showAiSettings ? (
        <AiSettings
          onClose={() => setShowAiSettings(false)}
          onSaved={(settings) => setAiSettings(settings)}
        />
      ) : null}

      {showThemeSettings ? (
        <ThemeSettings
          theme={theme}
          onPick={(key) => {
            changeTheme(key)
            const found = THEMES.find((item) => item.key === key)
            if (found) notify(`已切换到「${found.label}」主题`)
          }}
          onClose={() => setShowThemeSettings(false)}
        />
      ) : null}

      {showImageSettings ? (
        <ImageSettings
          root={root}
          currentFile={isMd ? currentFile : ''}
          onClose={() => setShowImageSettings(false)}
          onSaved={(cfg) => notify(`图片保存位置已更新：${imageDirHint(cfg)}`)}
        />
      ) : null}

      {menu ? <ContextMenu {...menu} onClose={() => setMenu(null)} /> : null}
      {toast ? (
        <div className={`toast${toast.type === 'error' ? ' error' : ''}${browserActive ? ' is-top' : ''}`}>
          {toast.message}
        </div>
      ) : null}
    </div>
  )
}
