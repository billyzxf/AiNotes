import React from 'react'
import css from './styles.css'
import katexCss from './generated-katex-css.js'
import { BookMarkIcon } from './icons.jsx'
import { createWorkspaceStore } from './store.js'
import { NotesWorkspace } from './Workspace.jsx'
import { LibrarySidebar } from './LibrarySidebar.jsx'

export const inject = ['slots', 'layout', 'uiWorkspace']

const PANEL_ID = 'ainotes-library'
const OLD_TAB_KIND = 'ainotes-learning'

class NotesBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('[ainotes-learning] 笔记库渲染失败', error, info)
  }

  render() {
    if (this.state.error) {
      return React.createElement('div', { className: 'al-root' },
        React.createElement('div', { className: 'al-splash al-crash' },
          React.createElement('div', { className: 'al-crash-title' }, '笔记库暂时无法显示'),
          React.createElement('div', { className: 'al-crash-message' }, String(this.state.error?.message || this.state.error)),
          React.createElement('button', {
            type: 'button', className: 'al-btn al-btn-primary',
            onClick: () => window.location.reload(),
          }, '重新加载页面'),
        ),
      )
    }
    return this.props.children
  }
}

function NotesPanelIcon({ size = 18 }) {
  return React.createElement(BookMarkIcon, { size })
}

function WorkspacePanel({ store }) {
  return React.createElement(NotesBoundary, null,
    React.createElement(NotesWorkspace, { store }))
}

function SidebarPanel({ store, ...props }) {
  return React.createElement(NotesBoundary, null,
    React.createElement(LibrarySidebar, { ...props, store }))
}

export function apply(ctx) {
  const store = createWorkspaceStore(ctx)
  ctx.effect(() => () => store.dispose(), 'ainotes-learning: workspace store')

  ctx.effect(() => {
    const element = document.createElement('style')
    element.id = 'ainotes-learning-style'
    element.dataset.ainotesLearning = 'style'
    element.textContent = `${katexCss}\n${css}`
    document.head.appendChild(element)
    return () => element.remove()
  }, 'ainotes-learning: styles')

  // Close old right-sidebar learning tabs left by the previous version of this
  // plugin. The tab kind is intentionally no longer registered.
  try {
    const sidebar = ctx.get('sidebarRight')
    for (const tab of sidebar?.openTabs?.getSnapshot?.() || []) {
      if (tab.kind === OLD_TAB_KIND) {
        try { sidebar.closeIn(tab.sessionId, tab.tabId) } catch {}
      }
    }
  } catch {}

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 20,
    label: () => '笔记库',
  }, NotesPanelIcon))

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
  }, () => React.createElement(WorkspacePanel, { store })))

  // While the notes panel is active, lend the workspace/session sidebar region
  // to the folder tree. Leaving the panel restores the shipped workspace list.
  ctx.slots.inject('sidebar.workspaces', () => {
    let disposeOccupant = null
    const sync = () => {
      const active = ctx.layout.panelInfo.getSnapshot().activePanelId === PANEL_ID
      if (active && !disposeOccupant) {
        disposeOccupant = ctx.slots.register({
          name: 'sidebar.workspaces',
          priority: -1,
        }, props => React.createElement(SidebarPanel, { ...props, store }))
      } else if (!active && disposeOccupant) {
        const dispose = disposeOccupant
        disposeOccupant = null
        try { dispose() } catch (error) { console.warn('[ainotes-learning] sidebar restore failed', error) }
      }
    }
    const off = ctx.layout.panelInfo.subscribe(sync)
    sync()
    return () => {
      off()
      if (disposeOccupant) {
        try { disposeOccupant() } catch {}
        disposeOccupant = null
      }
    }
  })
}
