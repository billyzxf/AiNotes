import { PanelIcon } from './Icons.jsx'

const TABS = [
  { key: 'outline', label: '大纲' },
  { key: 'ai', label: 'AI' },
  { key: 'links', label: '链接' },
]

/* 右侧面板容器：Markdown 下多个页签共用一块区域，非 Markdown 文件只显示「AI 助手」一个页签；
   宽度可由左侧分隔条拖拉（默认 AI 页签更宽）。tabs 可由外部传入自定义页签列表。 */

export default function RightDock({ tab, width, onTab, onClose, panels, badges = {}, tabs = TABS }) {
  return (
    <aside
      className={`dock dock-${tab}`}
      style={width ? { width, minWidth: width, maxWidth: width } : undefined}
    >
      <div className="dock-head">
        <div className="dock-tabs">
          {tabs.map((item) => (
            <button
              key={item.key}
              className={`dock-tab${tab === item.key ? ' active' : ''}`}
              onClick={() => onTab(item.key)}
            >
              {item.label}
              {badges[item.key] ? <span className="dock-badge">{badges[item.key]}</span> : null}
            </button>
          ))}
        </div>
        <button className="btn icon" title="隐藏面板" onClick={onClose}>
          <PanelIcon />
        </button>
      </div>
      <div className="dock-body">{panels[tab]}</div>
    </aside>
  )
}
