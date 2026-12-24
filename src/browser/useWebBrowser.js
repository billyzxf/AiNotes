/* 内嵌浏览器的状态管理：标签页、地址归一化、前进后退、收藏、历史、下载、
   选区同步、页面视图的显示/隐藏与边界同步、配置持久化。
   真正的网页渲染在 electron/browser.js（WebContentsView），这里只通过 window.native.web 通信。 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_SEARCH_ENGINE,
  SEARCH_ENGINES,
  displayUrl,
  hostOf,
  isWebUrl,
  normalizeUrl,
  pageKey,
} from '../ai/web.js'

const api = typeof window !== 'undefined' ? window.native : undefined

let tabSeq = 0
function newTabId() {
  tabSeq += 1
  return `wt_${Date.now().toString(36)}_${tabSeq}_${Math.random().toString(36).slice(2, 5)}`
}

function blankTab() {
  return {
    id: newTabId(),
    url: '',
    title: '',
    favicon: '',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    zoom: 1,
    error: null,
  }
}

function sanitizeHistory(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item) => item && typeof item.url === 'string' && isWebUrl(item.url))
    .map((item) => ({
      url: item.url,
      title: String(item.title || displayUrl(item.url)),
      visitedAt: Number(item.visitedAt) || Date.now(),
    }))
    .sort((a, b) => b.visitedAt - a.visitedAt)
    .slice(0, 200)
}

function sanitizeBookmarks(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item) => item && typeof item.url === 'string' && isWebUrl(item.url))
    .map((item) => ({
      url: item.url,
      title: String(item.title || displayUrl(item.url)),
      addedAt: Number(item.addedAt) || Date.now(),
    }))
    .slice(0, 100)
}

export function useWebBrowser({ visible, notify, onAsk }) {
  const [tabs, setTabs] = useState([])
  const [activeTabId, setActiveTabId] = useState(null)
  const [history, setHistory] = useState([])
  const [bookmarks, setBookmarks] = useState([])
  const [searchEngine, setSearchEngineState] = useState(DEFAULT_SEARCH_ENGINE)
  const [selection, setSelection] = useState('')
  const [foundInfo, setFoundInfo] = useState({ active: 0, matches: 0 })
  const [downloads, setDownloads] = useState([])
  const [focusSignal, setFocusSignal] = useState(null)
  const [hydrated, setHydrated] = useState(false)

  const tabsRef = useRef([])
  const activeRef = useRef(null)
  const historyRef = useRef([])
  const bookmarksRef = useRef([])
  const engineRef = useRef(DEFAULT_SEARCH_ENGINE)
  const visibleRef = useRef(false)
  const boundsRef = useRef(null)
  const viewsRef = useRef(new Set())
  const navigatedRef = useRef(new Set())
  const hydratedRef = useRef(false)
  const askRef = useRef(onAsk)
  askRef.current = onAsk
  const notifyRef = useRef(notify)
  notifyRef.current = notify

  const commitTabs = useCallback((updater) => {
    const prev = tabsRef.current
    const next = typeof updater === 'function' ? updater(prev) : updater
    tabsRef.current = next
    setTabs(next)
  }, [])

  const patchTab = useCallback(
    (id, patch) => {
      let changed = false
      const next = tabsRef.current.map((tab) => {
        if (tab.id !== id) return tab
        const value = typeof patch === 'function' ? patch(tab) : patch
        if (!value) return tab
        let same = true
        for (const key of Object.keys(value)) {
          if (tab[key] !== value[key]) {
            same = false
            break
          }
        }
        if (same) return tab
        changed = true
        return { ...tab, ...value }
      })
      if (changed) {
        tabsRef.current = next
        setTabs(next)
      }
    },
    [],
  )

  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) || null,
    [tabs, activeTabId],
  )
  const activeError = activeTab?.error || null

  const applyVisibility = useCallback(() => {
    if (!api?.web) return
    const id = activeRef.current
    const tab = tabsRef.current.find((item) => item.id === id)
    const hasPage = Boolean(tab && tab.url && tab.url !== 'about:blank' && !/^about:/i.test(tab.url))
    const show = Boolean(visibleRef.current && id && tab && !tab.error && hasPage)
    try {
      api.web.setVisible(show)
      if (show) {
        api.web.setActive(id)
        if (boundsRef.current) api.web.setBounds(boundsRef.current)
      }
    } catch {
      /* 忽略 */
    }
  }, [])

  const ensureView = useCallback(
    async (id) => {
      if (!api?.web || !id || viewsRef.current.has(id)) return
      viewsRef.current.add(id)
      try {
        const res = await api.web.create(id)
        if (res && !res.ok) {
          viewsRef.current.delete(id)
          notifyRef.current?.(res.error || '创建网页视图失败', 'error')
        }
      } catch (err) {
        viewsRef.current.delete(id)
        notifyRef.current?.(`创建网页视图失败：${err?.message || err}`, 'error')
      }
    },
    [],
  )

  const recordHistory = useCallback((url, title) => {
    if (!url || !isWebUrl(url)) return
    const key = pageKey(url)
    const cleanTitle = String(title || '').trim()
    const list = historyRef.current
    const top = list[0]
    if (top && pageKey(top.url) === key && top.title === (cleanTitle || top.title) && top.url === url) return
    const idx = list.findIndex((item) => pageKey(item.url) === key)
    const now = Date.now()
    let item
    let rest
    if (idx >= 0) {
      const old = list[idx]
      item = {
        url,
        title: cleanTitle || old.title || displayUrl(url),
        visitedAt: now - old.visitedAt < 60000 ? old.visitedAt : now,
      }
      rest = list.filter((_, i) => i !== idx)
    } else {
      item = { url, title: cleanTitle || displayUrl(url), visitedAt: now }
      rest = list
    }
    const next = [item, ...rest].slice(0, 200)
    historyRef.current = next
    setHistory(next)
  }, [])

  const handleDownloadEvent = useCallback((ev) => {
    const entry = {
      id: `${ev.filename}_${ev.totalBytes || 0}`,
      filename: ev.filename || '下载文件',
      receivedBytes: Number(ev.receivedBytes) || 0,
      totalBytes: Number(ev.totalBytes) || 0,
      savePath: ev.savePath || '',
      state: ev.state === 'done' ? ev.result || 'completed' : ev.state || 'started',
      at: Date.now(),
    }
    if (ev.state === 'started') {
      notifyRef.current?.(`开始下载：${entry.filename}`)
      setDownloads((prev) => [entry, ...prev.filter((item) => item.id !== entry.id)].slice(0, 20))
      return
    }
    setDownloads((prev) => {
      const exists = prev.some((item) => item.id === entry.id)
      const next = exists
        ? prev.map((item) => (item.id === entry.id ? { ...item, ...entry } : item))
        : [entry, ...prev].slice(0, 20)
      return next
    })
    if (ev.state === 'done') {
      if (ev.result === 'completed') {
        notifyRef.current?.(`下载完成：${entry.filename}`)
      } else {
        notifyRef.current?.(`下载未完成：${entry.filename}`, 'error')
      }
    }
  }, [])

  /* 主进程事件：标签页状态、加载失败、新窗口、选区、页面浮条动作、页内查找、下载、快捷键 */
  useEffect(() => {
    if (!api?.web?.onEvent) return undefined
    const off = api.web.onEvent((ev) => {
      if (!ev || !ev.type) return
      if (ev.type === 'state') {
        const tab = tabsRef.current.find((item) => item.id === ev.tabId)
        if (!tab) return
        const s = ev.state || {}
        const nextUrl = s.url || tab.url
        patchTab(ev.tabId, {
          url: nextUrl,
          title: s.title || (nextUrl === tab.url ? tab.title : ''),
          favicon: s.favicon || '',
          loading: Boolean(s.loading),
          canGoBack: Boolean(s.canGoBack),
          canGoForward: Boolean(s.canGoForward),
          zoom: typeof s.zoom === 'number' ? s.zoom : tab.zoom,
          error: s.loading ? null : tab.error,
        })
        if (ev.tabId === activeRef.current) applyVisibility()
        if (s.url && s.title && !s.loading) recordHistory(s.url, s.title)
        return
      }
      if (ev.type === 'load-error') {
        patchTab(ev.tabId, {
          loading: false,
          error: { desc: ev.errorDescription || '页面打不开', code: ev.errorCode || 0, url: ev.url || '' },
        })
        if (ev.tabId === activeRef.current) applyVisibility()
        return
      }
      if (ev.type === 'new-window') {
        if (ev.url) createTabRef.current?.(ev.url)
        return
      }
      if (ev.type === 'selection') {
        if (ev.tabId === activeRef.current) setSelection(String(ev.text || ''))
        return
      }
      if (ev.type === 'ask') {
        if (ev.tabId === activeRef.current) {
          setSelection(String(ev.text || ''))
          askRef.current?.({ tabId: ev.tabId, action: ev.action || 'ask', text: String(ev.text || '') })
        }
        return
      }
      if (ev.type === 'found') {
        if (ev.tabId === activeRef.current) {
          setFoundInfo({ active: ev.activeMatchOrdinal || 0, matches: ev.matches || 0 })
        }
        return
      }
      if (ev.type === 'shortcut') {
        if (ev.tabId === activeRef.current) {
          setFocusSignal({ seq: Date.now(), kind: ev.name })
        }
        return
      }
      if (ev.type === 'download') {
        handleDownloadEvent(ev)
      }
    })
    return off
  }, [applyVisibility, patchTab, recordHistory, handleDownloadEvent])

  const navigate = useCallback(
    async (id, input) => {
      if (!api?.web || !id) return ''
      const target = normalizeUrl(input, engineRef.current)
      if (!target) return ''
      navigatedRef.current.add(id)
      patchTab(id, { url: target, title: '', loading: true, error: null, canGoBack: false, canGoForward: false })
      setFoundInfo({ active: 0, matches: 0 })
      await ensureView(id)
      try {
        api.web.setActive(id)
      } catch {
        /* 忽略 */
      }
      try {
        const res = await api.web.navigate(id, target)
        if (res && !res.ok) {
          patchTab(id, { loading: false, error: { desc: res.error || '打开失败', code: 0, url: target } })
          if (id === activeRef.current) applyVisibility()
        }
      } catch (err) {
        patchTab(id, { loading: false, error: { desc: err?.message || String(err), code: 0, url: target } })
        if (id === activeRef.current) applyVisibility()
      }
      return target
    },
    [applyVisibility, ensureView, patchTab],
  )

  const selectTab = useCallback(
    async (id) => {
      if (!id || id === activeRef.current) return
      activeRef.current = id
      setActiveTabId(id)
      setSelection('')
      setFoundInfo({ active: 0, matches: 0 })
      await ensureView(id)
      if (!api?.web) return
      const tab = tabsRef.current.find((item) => item.id === id)
      if (tab && tab.url && !navigatedRef.current.has(id)) {
        await navigate(id, tab.url)
        return
      }
      try {
        api.web.setActive(id)
        applyVisibility()
        const text = await api.web.getSelection(id)
        if (activeRef.current === id) setSelection(String(text || ''))
      } catch {
        /* 忽略 */
      }
    },
    [applyVisibility, ensureView, navigate],
  )

  const createTab = useCallback(
    async (url = '', { activate = true } = {}) => {
      const tab = blankTab()
      commitTabs((prev) => [...prev, tab].slice(-16))
      if (activate) {
        activeRef.current = tab.id
        setActiveTabId(tab.id)
        setSelection('')
        setFoundInfo({ active: 0, matches: 0 })
      }
      if (url) {
        await navigate(tab.id, url)
      } else if (activate && visibleRef.current) {
        await ensureView(tab.id)
        try {
          api?.web?.setActive(tab.id)
        } catch {
          /* 忽略 */
        }
        applyVisibility()
      }
      return tab.id
    },
    [applyVisibility, commitTabs, ensureView, navigate],
  )
  const createTabRef = useRef(null)
  createTabRef.current = createTab

  const closeTab = useCallback(
    (id) => {
      const list = tabsRef.current
      const idx = list.findIndex((item) => item.id === id)
      if (idx < 0) return
      try {
        api?.web?.close(id)
      } catch {
        /* 忽略 */
      }
      viewsRef.current.delete(id)
      navigatedRef.current.delete(id)
      const rest = list.filter((item) => item.id !== id)
      if (!rest.length) {
        const fresh = blankTab()
        tabsRef.current = [fresh]
        setTabs([fresh])
        activeRef.current = fresh.id
        setActiveTabId(fresh.id)
        setSelection('')
        setFoundInfo({ active: 0, matches: 0 })
        if (visibleRef.current) {
          ensureView(fresh.id).then(() => applyVisibility())
        }
        return
      }
      tabsRef.current = rest
      setTabs(rest)
      if (activeRef.current === id) {
        const pick = rest[Math.min(idx, rest.length - 1)]
        activeRef.current = pick.id
        setActiveTabId(pick.id)
        setSelection('')
        setFoundInfo({ active: 0, matches: 0 })
        ensureView(pick.id).then(() => {
          try {
            api?.web?.setActive(pick.id)
          } catch {
            /* 忽略 */
          }
          applyVisibility()
        })
      }
    },
    [applyVisibility, ensureView],
  )

  const openUrl = useCallback(
    async (url) => {
      const current = tabsRef.current.find((tab) => tab.id === activeRef.current)
      if (current && (!current.url || pageKey(current.url) === pageKey(url))) {
        await navigate(current.id, url)
        return current.id
      }
      return createTab(url)
    },
    [createTab, navigate],
  )

  /* 可见性 / 当前标签变化时通知主进程（错误页时隐藏原生视图，让 DOM 错误层露出来） */
  useEffect(() => {
    visibleRef.current = Boolean(visible)
    if (!api?.web) return
    const id = activeRef.current
    if (visible && id) {
      const tab = tabsRef.current.find((item) => item.id === id)
      if (tab && tab.url && !navigatedRef.current.has(id)) {
        navigate(id, tab.url)
      } else {
        ensureView(id).then(() => applyVisibility())
      }
    } else {
      try {
        api.web.setVisible(false)
      } catch {
        /* 忽略 */
      }
    }
  }, [visible, activeTabId, activeError, applyVisibility, ensureView, navigate])

  const setBounds = useCallback(
    (rect) => {
      if (!rect) return
      const next = {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
      const prev = boundsRef.current
      if (prev && prev.x === next.x && prev.y === next.y && prev.width === next.width && prev.height === next.height) {
        return
      }
      boundsRef.current = next
      try {
        api?.web?.setBounds(next)
      } catch {
        /* 忽略 */
      }
    },
    [],
  )

  const hydrate = useCallback((config) => {
    if (hydratedRef.current || !config) return
    hydratedRef.current = true
    const rawTabs = Array.isArray(config.webTabs) ? config.webTabs.filter((t) => t && isWebUrl(t.url)).slice(0, 12) : []
    const restored = rawTabs.map((item) => ({
      ...blankTab(),
      url: item.url,
      title: String(item.title || displayUrl(item.url)),
    }))
    if (restored.length) {
      tabsRef.current = restored
      setTabs(restored)
      const idx = Math.min(Math.max(0, Number(config.webActiveIndex) || 0), restored.length - 1)
      activeRef.current = restored[idx].id
      setActiveTabId(restored[idx].id)
    }
    const hist = sanitizeHistory(config.webHistory)
    historyRef.current = hist
    setHistory(hist)
    const marks = sanitizeBookmarks(config.webBookmarks)
    bookmarksRef.current = marks
    setBookmarks(marks)
    const engine = SEARCH_ENGINES[config.webSearchEngine] ? config.webSearchEngine : DEFAULT_SEARCH_ENGINE
    engineRef.current = engine
    setSearchEngineState(engine)
    setHydrated(true)
  }, [])

  /* 持久化：标签页、当前标签、历史、收藏、搜索引擎（防抖写 config.json） */
  useEffect(() => {
    if (!hydrated || !api?.setConfig) return undefined
    const timer = setTimeout(() => {
      const index = Math.max(0, tabsRef.current.findIndex((tab) => tab.id === activeRef.current))
      try {
        Promise.resolve(
          api.setConfig({
            webTabs: tabsRef.current.filter((tab) => tab.url).map((tab) => ({ url: tab.url, title: tab.title || '' })),
            webActiveIndex: index,
            webHistory: historyRef.current.slice(0, 200),
            webBookmarks: bookmarksRef.current,
            webSearchEngine: engineRef.current,
          }),
        ).catch(() => {})
      } catch {
        /* 忽略 */
      }
    }, 350)
    return () => clearTimeout(timer)
  }, [hydrated, tabs, activeTabId, history, bookmarks, searchEngine])

  const setSearchEngine = useCallback((engine) => {
    if (!SEARCH_ENGINES[engine]) return
    engineRef.current = engine
    setSearchEngineState(engine)
  }, [])

  const toggleBookmark = useCallback(() => {
    const tab = tabsRef.current.find((item) => item.id === activeRef.current)
    if (!tab || !isWebUrl(tab.url)) return false
    const key = pageKey(tab.url)
    const exists = bookmarksRef.current.some((item) => pageKey(item.url) === key)
    let next
    if (exists) {
      next = bookmarksRef.current.filter((item) => pageKey(item.url) !== key)
    } else {
      next = [
        { url: tab.url, title: tab.title || displayUrl(tab.url), addedAt: Date.now() },
        ...bookmarksRef.current,
      ].slice(0, 100)
    }
    bookmarksRef.current = next
    setBookmarks(next)
    notifyRef.current?.(exists ? '已取消收藏' : '已收藏到浏览侧栏')
    return !exists
  }, [])

  const removeBookmark = useCallback((url) => {
    const key = pageKey(url)
    const next = bookmarksRef.current.filter((item) => pageKey(item.url) !== key)
    bookmarksRef.current = next
    setBookmarks(next)
  }, [])

  const clearHistory = useCallback(() => {
    historyRef.current = []
    setHistory([])
  }, [])

  const removeDownload = useCallback((id) => {
    setDownloads((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const openDownloadFolder = useCallback((savePath) => {
    if (savePath) api?.web?.showItemInFolder?.(savePath)
  }, [])

  const back = useCallback(() => {
    const id = activeRef.current
    if (id) api?.web?.back(id)
  }, [])
  const forward = useCallback(() => {
    const id = activeRef.current
    if (id) api?.web?.forward(id)
  }, [])
  const reload = useCallback(() => {
    const id = activeRef.current
    if (!id) return
    const tab = tabsRef.current.find((item) => item.id === id)
    if (tab?.error) {
      const target = tab.error.url || tab.url
      if (target) navigate(id, target)
      return
    }
    api?.web?.reload(id)
  }, [navigate])
  const stop = useCallback(() => {
    const id = activeRef.current
    if (id) api?.web?.stop(id)
  }, [])

  const zoomStep = useCallback((dir) => {
    const id = activeRef.current
    if (id) api?.web?.zoomStep(id, dir)
  }, [])
  const zoomReset = useCallback(() => {
    const id = activeRef.current
    if (id) api?.web?.setZoom(id, 1)
  }, [])

  const find = useCallback((text, forwardDir = true, findNext = false) => {
    const id = activeRef.current
    if (!id) return
    api?.web?.find(id, text, forwardDir, findNext)
  }, [])
  const stopFind = useCallback(() => {
    const id = activeRef.current
    if (id) api?.web?.stopFind(id)
    setFoundInfo({ active: 0, matches: 0 })
  }, [])

  const isBookmarked = useMemo(() => {
    if (!activeTab || !isWebUrl(activeTab.url)) return false
    const key = pageKey(activeTab.url)
    return bookmarks.some((item) => pageKey(item.url) === key)
  }, [activeTab, bookmarks])

  const activeHost = activeTab && isWebUrl(activeTab.url) ? hostOf(activeTab.url) : ''

  return {
    hydrated,
    tabs,
    activeTab,
    activeTabId,
    activeHost,
    history,
    bookmarks,
    isBookmarked,
    searchEngine,
    selection,
    foundInfo,
    downloads,
    focusSignal,
    hydrate,
    createTab,
    closeTab,
    selectTab,
    navigate,
    openUrl,
    back,
    forward,
    reload,
    stop,
    zoomStep,
    zoomReset,
    find,
    stopFind,
    toggleBookmark,
    removeBookmark,
    clearHistory,
    setSearchEngine,
    removeDownload,
    openDownloadFolder,
    setBounds,
    setSelection,
    setFoundInfo,
  }
}
