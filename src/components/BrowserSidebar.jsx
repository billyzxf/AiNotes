import { useMemo } from 'react'
import {
  CloseIcon,
  DownloadIcon,
  GlobeIcon,
  HistoryIcon,
  PlusIcon,
  StarIcon,
} from './Icons.jsx'
import { displayUrl, hostOf, isWebUrl } from '../ai/web.js'

/* 左侧「浏览」页签：新建标签页、标签页列表、收藏、最近浏览、下载记录。 */

function formatTime(ts) {
  const d = new Date(ts || 0)
  const now = new Date()
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (d.toDateString() === now.toDateString()) return hm
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}/${d.getDate()} ${hm}`
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export default function BrowserSidebar({
  tabs = [],
  activeTabId,
  onNewTab,
  onSelectTab,
  onCloseTab,
  bookmarks = [],
  onOpenBookmark,
  onRemoveBookmark,
  history = [],
  onOpenHistory,
  onClearHistory,
  downloads = [],
  onOpenDownloadFolder,
  onRemoveDownload,
}) {
  const recent = useMemo(() => history.slice(0, 40), [history])

  return (
    <div className="browser-side">
      <div className="browser-side-head">
        <div className="browser-side-title">
          <GlobeIcon />
          <span>浏览</span>
        </div>
        <button className="btn primary tiny" onClick={onNewTab} title="新建标签页 (Ctrl+T)">
          <PlusIcon />
          新建标签页
        </button>
      </div>
      <div className="browser-side-scroll">
        <div className="browser-side-section">
          <div className="browser-side-label">标签页</div>
          {tabs.length ? (
            tabs.map((tab) => {
              const active = tab.id === activeTabId
              const hasUrl = tab.url && tab.url !== 'about:blank'
              return (
                <div
                  key={tab.id}
                  data-tab-id={tab.id}
                  className={`browser-tab-item${active ? ' is-active' : ''}`}
                  role="button"
                  tabIndex={0}
                  title={tab.url || '新标签页'}
                  onClick={() => onSelectTab?.(tab.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') onSelectTab?.(tab.id)
                  }}
                >
                  <span className="browser-tab-icon">
                    {tab.loading ? (
                      <span className="browser-tab-spinner" />
                    ) : tab.favicon ? (
                      <img
                        src={tab.favicon}
                        alt=""
                        onError={(event) => {
                          event.currentTarget.style.display = 'none'
                        }}
                      />
                    ) : (
                      <GlobeIcon size={13} />
                    )}
                  </span>
                  <span className="browser-tab-text">
                    <span className="browser-tab-title">
                      {tab.title || (hasUrl ? displayUrl(tab.url) : '新标签页')}
                    </span>
                    {hasUrl ? <span className="browser-tab-host">{hostOf(tab.url)}</span> : null}
                  </span>
                  <button
                    className="browser-tab-close"
                    title="关闭标签页"
                    onClick={(event) => {
                      event.stopPropagation()
                      onCloseTab?.(tab.id)
                    }}
                  >
                    <CloseIcon size={11} />
                  </button>
                </div>
              )
            })
          ) : (
            <div className="browser-side-empty">还没有标签页</div>
          )}
        </div>

        {bookmarks.length ? (
          <div className="browser-side-section">
            <div className="browser-side-label">收藏</div>
            {bookmarks.map((item) => (
              <div
                key={item.url}
                className="browser-side-link"
                role="button"
                tabIndex={0}
                title={item.url}
                onClick={() => onOpenBookmark?.(item.url)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') onOpenBookmark?.(item.url)
                }}
              >
                <StarIcon size={12} filled />
                <span className="browser-side-link-title">{item.title || displayUrl(item.url)}</span>
                <button
                  className="browser-side-link-act"
                  title="取消收藏"
                  onClick={(event) => {
                    event.stopPropagation()
                    onRemoveBookmark?.(item.url)
                  }}
                >
                  <CloseIcon size={10} />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {recent.length ? (
          <div className="browser-side-section">
            <div className="browser-side-label">
              <span>最近浏览</span>
              <button
                className="browser-side-clear"
                title="清空浏览历史"
                onClick={() => {
                  if (window.confirm('清空浏览历史？此操作不可恢复。')) onClearHistory?.()
                }}
              >
                清空
              </button>
            </div>
            {recent.map((item) => (
              <div
                key={`${item.url}_${item.visitedAt}`}
                className="browser-side-link browser-history-item"
                role="button"
                tabIndex={0}
                title={item.url}
                onClick={() => onOpenHistory?.(item.url)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') onOpenHistory?.(item.url)
                }}
              >
                <HistoryIcon />
                <span className="browser-side-link-title">
                  {item.title || displayUrl(item.url)}
                  <em>{hostOf(item.url)}</em>
                </span>
                <span className="browser-side-time">{formatTime(item.visitedAt)}</span>
              </div>
            ))}
          </div>
        ) : null}

        {downloads.length ? (
          <div className="browser-side-section">
            <div className="browser-side-label">下载</div>
            {downloads.map((item) => (
              <div key={item.id} className="browser-side-link browser-download-item" title={item.savePath || item.filename}>
                <DownloadIcon />
                <span className="browser-side-link-title">
                  {item.filename}
                  <em>
                    {item.state === 'completed'
                      ? formatBytes(item.totalBytes || item.receivedBytes)
                      : item.state === 'progressing' || item.state === 'started'
                        ? `下载中 ${item.totalBytes ? `${Math.min(100, Math.round((item.receivedBytes / item.totalBytes) * 100))}%` : ''}`
                        : '未完成'}
                  </em>
                </span>
                {item.savePath && item.state === 'completed' ? (
                  <button
                    className="browser-side-link-act"
                    title="在文件夹中显示"
                    onClick={(event) => {
                      event.stopPropagation()
                      onOpenDownloadFolder?.(item.savePath)
                    }}
                  >
                    ↗
                  </button>
                ) : null}
                <button
                  className="browser-side-link-act"
                  title="移除记录"
                  onClick={(event) => {
                    event.stopPropagation()
                    onRemoveDownload?.(item.id)
                  }}
                >
                  <CloseIcon size={10} />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <div className="browser-side-tip">
          在网页里选中文字，会浮出「问 AI / 解释 / 翻译」；也可以直接在右侧面板提问，AI 会结合当前网页正文回答。
        </div>
      </div>
    </div>
  )
}
