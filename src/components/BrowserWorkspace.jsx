import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CloseIcon,
  GlobeIcon,
  ReloadIcon,
  SearchIcon,
  StarIcon,
  StopIcon,
} from './Icons.jsx'
import { SEARCH_ENGINES, displayUrl, hostOf, isWebUrl, pageKey } from '../ai/web.js'

/* 中间浏览区：工具条（前进后退、地址栏、收藏、缩放、页内查找）+ 网页视图占位 +
   新标签页（搜索框、快捷访问、最近浏览）+ 加载进度 / 加载失败提示。
   真正的网页由主进程 WebContentsView 覆盖在 .web-stage 上，这里负责把它的边界同步过去。 */

const DEFAULT_QUICK_LINKS = [
  { title: 'GitHub', url: 'https://github.com' },
  { title: '百度', url: 'https://www.baidu.com' },
  { title: '哔哩哔哩', url: 'https://www.bilibili.com' },
  { title: '知乎', url: 'https://www.zhihu.com' },
  { title: 'Google', url: 'https://www.google.com' },
  { title: 'DeepSeek', url: 'https://chat.deepseek.com' },
]

export default function BrowserWorkspace({ web, searchEngine }) {
  const {
    activeTab,
    activeTabId,
    bookmarks,
    history,
    foundInfo,
    focusSignal,
    navigate,
    createTab,
    closeTab,
    back,
    forward,
    reload,
    stop,
    zoomStep,
    zoomReset,
    find,
    stopFind,
    toggleBookmark,
    isBookmarked,
    setBounds,
  } = web

  const stageRef = useRef(null)
  const addressRef = useRef(null)
  const findRef = useRef(null)
  const heroInputRef = useRef(null)
  const [address, setAddress] = useState('')
  const [addressFocused, setAddressFocused] = useState(false)
  const [heroValue, setHeroValue] = useState('')
  const [findOpen, setFindOpen] = useState(false)
  const [findText, setFindText] = useState('')

  const hasUrl = Boolean(activeTab?.url && activeTab.url !== 'about:blank')
  const showNewTab = !activeTab || !hasUrl
  const activeError = activeTab?.error || null

  /* 地址栏跟随当前标签页；用户正在输入时不覆盖 */
  useEffect(() => {
    if (addressFocused) return
    setAddress(hasUrl ? activeTab.url : '')
  }, [activeTabId, activeTab?.url, hasUrl, addressFocused])

  /* 新标签页切换时清空查找 */
  useEffect(() => {
    setFindOpen(false)
    setFindText('')
    stopFind()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId])

  /* 把 .web-stage 的矩形同步给主进程，网页视图就贴在这块区域里 */
  const syncBounds = useCallback(() => {
    const node = stageRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return
    setBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })
  }, [setBounds])

  useEffect(() => {
    const node = stageRef.current
    if (!node) return undefined
    const raf = requestAnimationFrame(syncBounds)
    let ro = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        requestAnimationFrame(syncBounds)
      })
      ro.observe(node)
    }
    window.addEventListener('resize', syncBounds)
    return () => {
      cancelAnimationFrame(raf)
      if (ro) ro.disconnect()
      window.removeEventListener('resize', syncBounds)
    }
  }, [syncBounds])

  useEffect(() => {
    const raf = requestAnimationFrame(syncBounds)
    return () => cancelAnimationFrame(raf)
  }, [activeTabId, activeTab?.url, activeError, syncBounds])

  /* 页内快捷键：Ctrl+F 打开查找、Ctrl+L 聚焦地址栏 */
  useEffect(() => {
    if (!focusSignal) return
    if (focusSignal.kind === 'find') {
      setFindOpen(true)
      requestAnimationFrame(() => {
        findRef.current?.focus()
        findRef.current?.select()
      })
    } else if (focusSignal.kind === 'address') {
      requestAnimationFrame(() => {
        addressRef.current?.focus()
        addressRef.current?.select()
      })
    }
  }, [focusSignal])

  useEffect(() => {
    if (!findOpen) return
    requestAnimationFrame(() => {
      findRef.current?.focus()
      findRef.current?.select()
    })
  }, [findOpen])

  const submitAddress = (event) => {
    event?.preventDefault()
    const value = address.trim()
    if (!value) return
    addressRef.current?.blur()
    if (activeTab) navigate(activeTab.id, value)
    else createTab(value)
  }

  const submitHero = (event) => {
    event?.preventDefault()
    const value = heroValue.trim()
    if (!value) return
    setHeroValue('')
    if (activeTab) navigate(activeTab.id, value)
    else createTab(value)
  }

  const runFind = (text, forwardDir = true, findNext = false) => {
    if (!text) {
      stopFind()
      return
    }
    find(text, forwardDir, findNext)
  }

  const closeFind = () => {
    setFindOpen(false)
    setFindText('')
    stopFind()
  }

  const quickLinks = useMemo(() => {
    const seen = new Set()
    const out = []
    for (const item of [...bookmarks, ...DEFAULT_QUICK_LINKS]) {
      const key = pageKey(item.url)
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push(item)
    }
    return out.slice(0, 10)
  }, [bookmarks])

  const recent = useMemo(() => history.slice(0, 6), [history])
  const zoomPercent = Math.round((activeTab?.zoom || 1) * 100)
  const canBack = Boolean(activeTab?.canGoBack)
  const canForward = Boolean(activeTab?.canGoForward)
  const loading = Boolean(activeTab?.loading)
  const bookmarked = isBookmarked

  return (
    <div className="browser-pane">
      <div className="browser-toolbar">
        <div className="browser-nav">
          <button
            className="btn ghost icon browser-nav-btn"
            title="后退 (Alt+←)"
            disabled={!canBack}
            onClick={back}
          >
            <ArrowLeftIcon />
          </button>
          <button
            className="btn ghost icon browser-nav-btn"
            title="前进 (Alt+→)"
            disabled={!canForward}
            onClick={forward}
          >
            <ArrowRightIcon />
          </button>
          {loading ? (
            <button className="btn ghost icon browser-nav-btn" title="停止加载" onClick={stop}>
              <StopIcon />
            </button>
          ) : (
            <button
              className="btn ghost icon browser-nav-btn"
              title="刷新 (Ctrl+R)"
              onClick={reload}
            >
              <ReloadIcon />
            </button>
          )}
        </div>

        <form className="browser-address" onSubmit={submitAddress}>
          <span className="browser-address-icon" title={isWebUrl(activeTab?.url) ? '安全连接' : '搜索或输入网址'}>
            {isWebUrl(activeTab?.url) ? <GlobeIcon size={13} /> : <SearchIcon size={13} />}
          </span>
          <input
            ref={addressRef}
            value={address}
            spellCheck={false}
            placeholder={`搜索或输入网址（${SEARCH_ENGINES[searchEngine]?.label || '百度'}）`}
            onChange={(event) => setAddress(event.target.value)}
            onFocus={(event) => {
              setAddressFocused(true)
              event.target.select()
            }}
            onBlur={() => {
              setAddressFocused(false)
              setAddress(hasUrl ? activeTab.url : '')
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.currentTarget.blur()
              }
            }}
          />
          {address ? (
            <button
              type="button"
              className="browser-address-clear"
              title="清空地址"
              onClick={() => {
                setAddress('')
                addressRef.current?.focus()
              }}
            >
              <CloseIcon size={10} />
            </button>
          ) : null}
        </form>

        <div className="browser-tools">
          <button
            className={`btn ghost icon browser-tool-btn${bookmarked ? ' is-on' : ''}`}
            title={bookmarked ? '取消收藏' : '收藏当前网页'}
            disabled={!hasUrl}
            onClick={() => toggleBookmark()}
          >
            <StarIcon filled={bookmarked} />
          </button>
          <div className="browser-zoom" title="网页缩放（Ctrl+滚轮 / Ctrl+加号减号）">
            <button className="browser-zoom-btn" title="缩小" onClick={() => zoomStep(-1)}>
              −
            </button>
            <button className="browser-zoom-val" title="恢复 100%" onClick={() => zoomReset()}>
              {zoomPercent}%
            </button>
            <button className="browser-zoom-btn" title="放大" onClick={() => zoomStep(1)}>
              +
            </button>
          </div>
          <button
            className={`btn ghost icon browser-tool-btn${findOpen ? ' is-on' : ''}`}
            title="页内查找 (Ctrl+F)"
            disabled={!hasUrl}
            onClick={() => {
              if (findOpen) closeFind()
              else setFindOpen(true)
            }}
          >
            <SearchIcon size={14} />
          </button>
        </div>
      </div>

      {findOpen ? (
        <div className="browser-findbar">
          <SearchIcon size={13} />
          <input
            ref={findRef}
            value={findText}
            placeholder="在当前页面中查找…"
            onChange={(event) => {
              const value = event.target.value
              setFindText(value)
              runFind(value, true, false)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                runFind(findText, !event.shiftKey, true)
              } else if (event.key === 'Escape') {
                closeFind()
              }
            }}
          />
          <span className="browser-find-count">
            {findText ? (foundInfo.matches ? `${foundInfo.active}/${foundInfo.matches}` : '无匹配') : ''}
          </span>
          <button
            className="btn ghost icon browser-find-btn"
            title="上一个 (Shift+Enter)"
            disabled={!findText}
            onClick={() => runFind(findText, false, true)}
          >
            <ArrowLeftIcon size={13} />
          </button>
          <button
            className="btn ghost icon browser-find-btn"
            title="下一个 (Enter)"
            disabled={!findText}
            onClick={() => runFind(findText, true, true)}
          >
            <ArrowRightIcon size={13} />
          </button>
          <button className="btn ghost icon browser-find-btn" title="关闭查找" onClick={closeFind}>
            <CloseIcon size={12} />
          </button>
        </div>
      ) : null}

      <div className="web-stage" ref={stageRef}>
        {loading && hasUrl ? <div className="web-progress" /> : null}

        {showNewTab ? (
          <div className="browser-newtab">
            <div className="browser-newtab-inner">
              <div className="browser-newtab-logo">
                <GlobeIcon size={22} />
                <span>浏览</span>
              </div>
              <form className="browser-newtab-search" onSubmit={submitHero}>
                <SearchIcon size={15} />
                <input
                  ref={heroInputRef}
                  value={heroValue}
                  placeholder={`搜索或输入网址（${SEARCH_ENGINES[searchEngine]?.label || '百度'}）`}
                  onChange={(event) => setHeroValue(event.target.value)}
                />
                <select
                  className="browser-engine"
                  value={searchEngine}
                  onChange={(event) => web.setSearchEngine(event.target.value)}
                  title="默认搜索引擎"
                >
                  {Object.entries(SEARCH_ENGINES).map(([key, item]) => (
                    <option key={key} value={key}>
                      {item.label}
                    </option>
                  ))}
                </select>
                <button type="submit" className="btn primary tiny" disabled={!heroValue.trim()}>
                  访问
                </button>
              </form>

              <div className="browser-quick">
                <div className="browser-quick-label">快捷访问</div>
                <div className="browser-quick-grid">
                  {quickLinks.map((item) => (
                    <button
                      key={item.url}
                      className="browser-quick-item"
                      title={item.url}
                      onClick={() => {
                        if (activeTab) navigate(activeTab.id, item.url)
                        else createTab(item.url)
                      }}
                    >
                      <span className="browser-quick-avatar">
                        {(item.title || hostOf(item.url)).slice(0, 1).toUpperCase()}
                      </span>
                      <span className="browser-quick-name">{item.title || hostOf(item.url)}</span>
                    </button>
                  ))}
                </div>
              </div>

              {recent.length ? (
                <div className="browser-recent">
                  <div className="browser-quick-label">最近浏览</div>
                  {recent.map((item) => (
                    <button
                      key={`${item.url}_${item.visitedAt}`}
                      className="browser-recent-item"
                      title={item.url}
                      onClick={() => {
                        if (activeTab) navigate(activeTab.id, item.url)
                        else createTab(item.url)
                      }}
                    >
                      <span className="browser-recent-title">{item.title || displayUrl(item.url)}</span>
                      <span className="browser-recent-host">{hostOf(item.url)}</span>
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="browser-newtab-hint">
                提示：在网页中选中文字，会浮出「问 AI / 解释 / 翻译」，也可以直接让右侧 AI 总结当前网页。
              </div>
            </div>
          </div>
        ) : null}

        {activeError ? (
          <div className="browser-error">
            <div className="browser-error-card">
              <div className="browser-error-title">页面打不开</div>
              <div className="browser-error-url">{activeError.url || activeTab?.url}</div>
              <div className="browser-error-desc">
                {activeError.desc || '网络不可用或网站拒绝了连接'}
                {activeError.code ? `（错误码 ${activeError.code}）` : ''}
              </div>
              <div className="browser-error-actions">
                <button className="btn primary" onClick={reload}>
                  重试
                </button>
                <button
                  className="btn ghost"
                  onClick={() => {
                    const id = activeTab?.id
                    createTab('')
                    if (id) closeTab(id)
                  }}
                >
                  新建标签页
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {loading && !showNewTab && !activeError ? (
          <div className="browser-stage-blank">
            <GlobeIcon size={18} />
            <span>正在加载网页…</span>
          </div>
        ) : null}
      </div>

    </div>
  )
}
