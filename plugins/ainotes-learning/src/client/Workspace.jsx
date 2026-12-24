import React, { useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api.js'
import { useWorkspaceStore } from './store.js'
import { MarkdownView } from './markdown.jsx'
import { PdfReader } from './pdf.jsx'
import { AssistantPanel } from './AssistantPanel.jsx'
import {
  BookMarkIcon, CloseIcon, EditIcon, ListIcon, NoteIcon, RefreshIcon,
  SparkIcon, TrashIcon,
} from './icons.jsx'

const COLORS = [
  { id: 'yellow', label: '黄色' },
  { id: 'green', label: '绿色' },
  { id: 'blue', label: '蓝色' },
  { id: 'pink', label: '粉色' },
]
const QUOTE_LIMIT = 6000
const PROMPTS = {
  explain: '请解释上面这段内容：先用通俗语言概括它在说什么，再解释关键概念、符号或公式，必要时结合上下文举例。',
  translate: '请把上面这段内容翻译成中文（若原文是中文则翻译成英文），保留公式、术语和引用编号。',
  guide: '请用苏格拉底式引导帮助我理解上面这段内容：先不要直接给完整答案，先说明必要的背景，再问我一个问题，并根据我的回答继续。',
  ask: '请结合上下文回答我关于上面这段内容的问题。',
}

function baseName(value) {
  const clean = String(value || '').replace(/[\\/]+$/, '')
  const index = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
  return index >= 0 ? clean.slice(index + 1) : clean
}

function titleOfPath(value) {
  return baseName(value).replace(/\.(?:md|markdown|pdf)$/i, '')
}

function formatTime(ms) {
  if (!ms) return ''
  try {
    return new Date(ms).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch { return '' }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function messageOf(error) {
  return error?.message || String(error)
}

function removeGlobalSelection() {
  try { window.getSelection()?.removeAllRanges() } catch {}
}

function safeFileName(value) {
  return String(value || '网页文章')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, 80) || '网页文章'
}

function cleanQuotedText(value) {
  const text = String(value || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim()
  return text.length > QUOTE_LIMIT ? text.slice(0, QUOTE_LIMIT) : text
}

function renderParagraphs(text) {
  return String(text || '').split(/\n{2,}/).map(part => part.trim()).filter(Boolean).map((part, index) =>
    React.createElement('p', { key: index }, part))
}

function outlineOf(text) {
  const result = []
  let inFence = false
  for (const line of String(text || '').split(/\r?\n/)) {
    if (/^\s*```/.test(line)) { inFence = !inFence; continue }
    if (inFence) continue
    const match = /^(#{1,6})[ \t]+(.+?)\s*$/.exec(line)
    if (match) result.push({ level: match[1].length, text: match[2].replace(/\s+#+\s*$/, '').trim() })
  }
  return result
}

/* ------------------------------------------------------------------------- */
/* Markdown reader                                                           */
/* ------------------------------------------------------------------------- */

function MarkdownReader({ vault, path, reloadToken, onNotify, onOpenNote, onOpenLink, onDirtyChange, onBeginEditing }) {
  const [note, setNote] = useState(null)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [localReload, setLocalReload] = useState(0)
  const dirty = Boolean(editing && note && draft !== note.content)

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    setEditing(false)
    ;(async () => {
      try {
        const next = await api.readNote(vault, path)
        if (cancelled) return
        setNote(next)
        setDraft(next.content)
      } catch (err) {
        if (!cancelled) setError(messageOf(err))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [vault, path, reloadToken, localReload])

  async function save() {
    if (!note || saving) return
    setSaving(true)
    setError('')
    try {
      const saved = await api.saveNote(vault, path, draft, note.mtimeMs)
      setNote(saved)
      setDraft(saved.content)
      setEditing(false)
      onNotify?.('笔记已保存')
    } catch (err) {
      setError(err?.code === 'STALE'
        ? '文件已被其他操作（可能是 AI）修改。你的编辑还在编辑框里；请先复制需要的内容，再点「重新加载」。'
        : messageOf(err))
    } finally {
      setSaving(false)
    }
  }

  function startEditing() {
    if (!note) return
    onBeginEditing?.()
    setDraft(note.content)
    setEditing(true)
    setError('')
  }

  function cancelEditing() {
    if (!note) return
    setDraft(note.content)
    setEditing(false)
    setError('')
  }

  function handleEditorKeyDown(event) {
    if (saving) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault()
      if (event.key === 'Escape') event.preventDefault()
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      save()
    }
    if (event.key === 'Escape') cancelEditing()
  }

  if (loading) return React.createElement('div', { className: 'al-doc-state', role: 'status' }, '正在加载 Markdown…')
  if (!note) {
    return React.createElement('div', { className: 'al-doc-state al-error-state' },
      React.createElement('div', null, error || '笔记无法打开'),
      React.createElement('button', { type: 'button', className: 'al-btn', onClick: () => setLocalReload(value => value + 1) }, '重试'))
  }

  return React.createElement('div', { className: 'al-md-reader' },
    React.createElement('div', { className: 'al-subbar' },
      React.createElement('span', { className: 'al-doc-meta' },
        `Markdown · ${formatBytes(note.size)}${note.mtimeMs ? ` · ${formatTime(note.mtimeMs)}` : ''}`),
      React.createElement('span', { className: 'al-toolbar-grow' }),
      editing
        ? React.createElement(React.Fragment, null,
            React.createElement('button', { type: 'button', className: 'al-btn al-btn-small', onClick: cancelEditing, disabled: saving }, '取消'),
            React.createElement('button', { type: 'button', className: 'al-btn al-btn-small al-btn-primary', onClick: save, disabled: saving }, saving ? '保存中…' : '保存'),
          )
        : React.createElement('button', { type: 'button', className: 'al-btn al-btn-small', onClick: startEditing },
            React.createElement(EditIcon, { size: 13 }), '编辑源码'),
    ),
    error && React.createElement('div', { className: 'al-inline-error al-reader-error', role: 'alert' },
      React.createElement('span', null, error)),
    error && React.createElement('div', { className: 'al-reader-error-actions' },
      React.createElement('button', {
        type: 'button', className: 'al-btn al-btn-small',
        onClick: () => { setError(''); setLocalReload(value => value + 1) },
      }, '重新加载'),
    ),
    editing
      ? React.createElement('div', { className: 'al-md-editor-wrap' },
          React.createElement('textarea', {
            className: 'al-md-editor', value: draft, spellCheck: false, 'aria-label': 'Markdown 源码', readOnly: saving,
            onChange: event => setDraft(event.target.value), onKeyDown: handleEditorKeyDown,
          }),
          React.createElement('div', { className: 'al-editor-hint' }, 'Ctrl + S 保存 · Esc 取消 · Markdown 源文件会直接写回磁盘'),
        )
      : React.createElement('div', { className: 'al-md-scroll' },
          React.createElement(MarkdownView, {
            content: note.content, vault, notePath: path, onOpenNote, onOpenLink,
          }),
        ),
  )
}

/* ------------------------------------------------------------------------- */
/* Annotations                                                               */
/* ------------------------------------------------------------------------- */

function AnnotationCard({ annotation, selected, showPath, onFocus, onUpdate, onDelete }) {
  const [note, setNote] = useState(annotation.note || '')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setNote(annotation.note || '') }, [annotation.note])

  async function changeColor(color) {
    if (busy) return
    setBusy(true)
    try { await onUpdate({ color, note }) } catch { /* parent already notified */ }
    finally { setBusy(false) }
  }

  async function saveNote() {
    if (busy) return
    setBusy(true)
    try { await onUpdate({ color: annotation.color, note }) } catch { /* parent already notified */ }
    finally { setBusy(false) }
  }

  return React.createElement('div', { className: `al-ann-card${selected ? ' is-selected' : ''}` },
    React.createElement('div', { className: 'al-ann-card-head' },
      React.createElement('button', { type: 'button', className: 'al-ann-jump', onClick: () => onFocus(annotation) },
        React.createElement('span', { className: `al-color-dot al-color-${annotation.color || 'yellow'}` }),
        showPath ? `${baseName(annotation.path)} · 第 ${annotation.page} 页` : `第 ${annotation.page} 页`),
      React.createElement('div', { className: 'al-ann-colors', role: 'group', 'aria-label': '高亮颜色' },
        COLORS.map(color => React.createElement('button', {
          key: color.id, type: 'button', title: color.label, 'aria-label': `${color.label}高亮`,
          'aria-pressed': annotation.color === color.id,
          className: `al-color-choice al-color-${color.id}${annotation.color === color.id ? ' is-active' : ''}`,
          disabled: busy, onClick: () => changeColor(color.id),
        })),
      ),
    ),
    React.createElement('div', { className: 'al-ann-quote' }, annotation.text),
    React.createElement('textarea', {
      className: 'al-ann-note', value: note, placeholder: '写一句备注：为什么这段重要？', 'aria-label': '这条划线的备注',
      onChange: event => setNote(event.target.value),
    }),
    React.createElement('div', { className: 'al-ann-actions' },
      React.createElement('button', { type: 'button', className: 'al-btn al-btn-small', onClick: saveNote, disabled: busy }, busy ? '保存中…' : '保存备注'),
      React.createElement('span', { className: 'al-toolbar-grow' }),
      React.createElement('button', {
        type: 'button', className: `al-iconbtn al-danger${confirmDelete ? ' is-armed' : ''}`,
        title: confirmDelete ? '再点一次确认删除' : '删除这条划线',
        'aria-label': confirmDelete ? '确认删除这条划线' : '删除这条划线',
        onClick: () => {
          if (!confirmDelete) { setConfirmDelete(true); return }
          setBusy(true)
          Promise.resolve(onDelete(annotation.id)).catch(() => {}).finally(() => { setBusy(false); setConfirmDelete(false) })
        },
      }, confirmDelete ? '确认删除？' : React.createElement(TrashIcon, { size: 14 })),
    ),
  )
}

function AnnotationsTab({ state, store, selectedId, onFocus, onUpdate, onDelete }) {
  const [scope, setScope] = useState('current')
  const all = state.data?.annotations || []
  const active = state.active
  const current = active?.kind === 'pdf' ? all.filter(annotation => annotation.path === active.path) : []
  const annotations = scope === 'all' ? all : current
  const sorted = [...annotations].sort((a, b) => (a.page - b.page) || ((a.createdAt || 0) - (b.createdAt || 0)))

  return React.createElement('div', { className: 'al-ann-tab' },
    React.createElement('div', { className: 'al-ann-scope' },
      React.createElement('button', {
        type: 'button', className: `al-seg-btn${scope === 'current' ? ' is-active' : ''}`, onClick: () => setScope('current'),
      }, `当前文件 ${current.length}`),
      React.createElement('button', {
        type: 'button', className: `al-seg-btn${scope === 'all' ? ' is-active' : ''}`, onClick: () => setScope('all'),
      }, `全部 ${all.length}`),
    ),
    sorted.length === 0
      ? React.createElement('div', { className: 'al-ann-empty' },
          active?.kind === 'pdf'
            ? '在中间拖选 PDF 文字，再点顶部颜色，就能把高亮和备注存到这里。'
            : '打开一份 PDF 后，可以在这里查看它的划线和备注；也可以切到「全部」查看整个笔记库的摘录。')
      : React.createElement('div', { className: 'al-ann-list' },
          sorted.map(annotation => React.createElement(AnnotationCard, {
            key: `${annotation.path}:${annotation.id}`, annotation,
            selected: annotation.path === active?.path && annotation.id === selectedId,
            showPath: scope === 'all',
            onFocus,
            onUpdate: patch => onUpdate(annotation, patch),
            onDelete: () => onDelete(annotation),
          })),
        ),
  )
}

/* ------------------------------------------------------------------------- */
/* Excerpt dialog                                                            */
/* ------------------------------------------------------------------------- */

function ExcerptDialog({ selection, files, defaultTarget, onClose, onSubmit }) {
  const [target, setTarget] = useState(defaultTarget || '阅读摘录.md')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event?.preventDefault?.()
    const cleanTarget = target.trim()
    if (!cleanTarget) { setError('请输入要写入的笔记路径'); return }
    setBusy(true)
    setError('')
    try {
      await onSubmit(cleanTarget, note)
    } catch (err) {
      setError(messageOf(err))
      setBusy(false)
    }
  }

  return React.createElement('div', {
    className: 'al-modal-backdrop', role: 'presentation',
    onMouseDown: event => { if (event.target === event.currentTarget && !busy) onClose() },
  },
    React.createElement('form', { className: 'al-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '摘录到笔记', onSubmit: submit },
      React.createElement('div', { className: 'al-modal-head' },
        React.createElement('div', null,
          React.createElement('strong', null, '摘录到笔记'),
          React.createElement('div', { className: 'al-muted' }, '原文和出处会以引用块追加到目标笔记末尾')),
        React.createElement('button', { type: 'button', className: 'al-iconbtn', 'aria-label': '关闭', onClick: onClose, disabled: busy },
          React.createElement(CloseIcon, { size: 15 })),
      ),
      React.createElement('div', { className: 'al-modal-quote' }, selection.text),
      React.createElement('label', { className: 'al-field' },
        React.createElement('span', null, '目标笔记（相对笔记库的 .md 路径，不存在会新建）'),
        React.createElement('input', {
          value: target, list: 'al-note-choices', autoFocus: true, disabled: busy,
          placeholder: '阅读摘录.md', onChange: event => setTarget(event.target.value),
        }),
        React.createElement('datalist', { id: 'al-note-choices' },
          files.filter(file => file.kind === 'note').slice(0, 300).map(file =>
            React.createElement('option', { key: file.path, value: file.path }))),
      ),
      React.createElement('label', { className: 'al-field' },
        React.createElement('span', null, '可选备注：一句自己的想法'),
        React.createElement('textarea', {
          value: note, rows: 2, disabled: busy, placeholder: '比如：这里和上一章的假设冲突，回头核对。',
          onChange: event => setNote(event.target.value),
        }),
      ),
      error && React.createElement('div', { className: 'al-inline-error', role: 'alert' }, error),
      React.createElement('div', { className: 'al-modal-actions' },
        React.createElement('button', { type: 'button', className: 'al-btn', onClick: onClose, disabled: busy }, '取消'),
        React.createElement('button', { type: 'submit', className: 'al-btn al-btn-primary', disabled: busy }, busy ? '写入中…' : '追加到笔记'),
      ),
    ),
  )
}

/* ------------------------------------------------------------------------- */
/* Selection toolbar                                                         */
/* ------------------------------------------------------------------------- */

function SelectionBar({ picked, active, question, setQuestion, onAction, onHighlight, onClear, highlightBusy }) {
  const canHighlight = active.kind === 'pdf' && Number.isInteger(picked.page) && (picked.rects || []).length > 0
  const preview = picked.text.length > 96 ? `${picked.text.slice(0, 96)}…` : picked.text
  return React.createElement('div', { className: 'al-selectionbar', role: 'region', 'aria-label': '选中文字操作' },
    React.createElement('div', { className: 'al-selection-summary' },
      React.createElement('span', { className: 'al-selection-label' }, `已选 ${picked.text.length} 字`),
      picked.page && React.createElement('span', { className: 'al-selection-page' }, `第 ${picked.page} 页`),
      React.createElement('span', { className: 'al-selection-preview', title: picked.text }, preview),
    ),
    React.createElement('div', { className: 'al-selection-actions' },
      active.kind === 'pdf' && React.createElement(React.Fragment, null,
        React.createElement('span', { className: 'al-selection-label' }, '划线'),
        COLORS.map(color => React.createElement('button', {
          key: color.id, type: 'button', className: `al-color-choice al-color-${color.id}`,
          title: canHighlight ? `${color.label}高亮` : '跨页选区不能保存为单页高亮；请在同一页内选择文字',
          'aria-label': `${color.label}高亮`, disabled: !canHighlight || highlightBusy,
          onClick: () => onHighlight(color.id),
        })),
        highlightBusy && React.createElement('span', { className: 'al-selection-label' }, '保存中…'),
        React.createElement('span', { className: 'al-selection-divider' }),
      ),
      React.createElement('button', { type: 'button', className: 'al-btn al-btn-small', onClick: () => onAction('explain') }, '解释'),
      React.createElement('button', { type: 'button', className: 'al-btn al-btn-small', onClick: () => onAction('translate') }, '翻译'),
      React.createElement('button', { type: 'button', className: 'al-btn al-btn-small', onClick: () => onAction('guide') }, '引导'),
      React.createElement('span', { className: 'al-selection-divider' }),
      React.createElement('input', {
        value: question, type: 'text', className: 'al-question-input', placeholder: '针对这段提问…',
        'aria-label': '针对选中文字提问', onChange: event => setQuestion(event.target.value),
        onKeyDown: event => {
          if (event.key === 'Enter' && !event.nativeEvent?.isComposing) {
            event.preventDefault()
            onAction('ask')
          }
        },
      }),
      React.createElement('button', { type: 'button', className: 'al-btn al-btn-small al-btn-primary', onClick: () => onAction('ask') },
        React.createElement(SparkIcon, { size: 13 }), '问 AI'),
      React.createElement('button', { type: 'button', className: 'al-btn al-btn-small', onClick: () => onAction('excerpt') }, '摘录到笔记'),
      React.createElement('button', { type: 'button', className: 'al-iconbtn', title: '关闭选区工具条', 'aria-label': '关闭选区工具条', onClick: onClear },
        React.createElement(CloseIcon, { size: 14 })),
    ),
  )
}

/* ------------------------------------------------------------------------- */
/* Notes info tab                                                            */
/* ------------------------------------------------------------------------- */

function NotesInfoPanel({ state, store, onOutlineClick }) {
  const active = state.active
  const [note, setNote] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    setNote(null)
    setError('')
    if (!active || active.kind !== 'note') return undefined
    let cancelled = false
    ;(async () => {
      try {
        const next = await api.readNote(state.vault, active.path)
        if (!cancelled) setNote(next)
      } catch (err) {
        if (!cancelled) setError(messageOf(err))
      }
    })()
    return () => { cancelled = true }
  }, [state.vault, active?.kind, active?.path, state.reloadToken])

  if (!active) {
    return React.createElement('div', { className: 'al-info-empty' },
      React.createElement(ListIcon, { size: 24 }),
      React.createElement('div', null, '还没有打开文件'),
      React.createElement('span', null, '从左侧目录选择笔记或 PDF。右侧的 AI 助手随时可以提问。'))
  }

  if (active.kind === 'note') {
    const file = (state.data?.files || []).find(item => item.path === active.path)
    const outline = note ? outlineOf(note.content) : []
    const chars = note ? note.content.replace(/\s/g, '').length : 0
    return React.createElement('div', { className: 'al-info-panel' },
      React.createElement('div', { className: 'al-info-title' }, active.title || titleOfPath(active.path)),
      React.createElement('div', { className: 'al-info-path' }, active.path),
      React.createElement('div', { className: 'al-info-stats' },
        React.createElement('span', null, 'Markdown'),
        note && React.createElement('span', null, `${chars} 字`),
        file && React.createElement('span', null, formatBytes(file.size)),
        file && React.createElement('span', null, formatTime(file.mtimeMs)),
        state.noteDirty && React.createElement('span', { className: 'al-info-dirty' }, '未保存'),
      ),
      error && React.createElement('div', { className: 'al-inline-error', role: 'alert' }, error),
      React.createElement('div', { className: 'al-info-section' }, '大纲'),
      outline.length === 0
        ? React.createElement('div', { className: 'al-info-empty-small' }, '这篇笔记还没有 Markdown 标题。')
        : React.createElement('div', { className: 'al-outline' },
            outline.map((heading, index) => React.createElement('button', {
              key: index, type: 'button', className: 'al-outline-item',
              style: { paddingLeft: `${8 + (heading.level - 1) * 12}px` },
              onClick: () => onOutlineClick?.(heading.text),
            }, heading.text)),
          ),
    )
  }

  if (active.kind === 'pdf') {
    const annotations = (state.data?.annotations || []).filter(item => item.path === active.path)
    const file = (state.data?.files || []).find(item => item.path === active.path)
    return React.createElement('div', { className: 'al-info-panel' },
      React.createElement('div', { className: 'al-info-title' }, active.title || titleOfPath(active.path)),
      React.createElement('div', { className: 'al-info-path' }, active.path),
      React.createElement('div', { className: 'al-info-stats' },
        React.createElement('span', null, 'PDF'),
        React.createElement('span', null, `${annotations.length} 条标注`),
        file && React.createElement('span', null, formatBytes(file.size)),
        file && React.createElement('span', null, formatTime(file.mtimeMs)),
      ),
      React.createElement('div', { className: 'al-info-tip' }, '在中间拖选文字，然后使用上方工具条进行高亮、解释、翻译或摘录。'),
      annotations.length > 0 && React.createElement('button', {
        type: 'button', className: 'al-btn al-btn-small', onClick: () => store.setRightTab('annotations'),
      }, `查看 ${annotations.length} 条标注`),
    )
  }

  return React.createElement('div', { className: 'al-info-panel' },
    React.createElement('div', { className: 'al-info-title' }, active.title || '网页文章'),
    React.createElement('div', { className: 'al-info-path' }, active.url),
    React.createElement('div', { className: 'al-info-stats' },
      React.createElement('span', null, '网页文章'),
      React.createElement('span', null, `${String(active.text || '').length} 字`),
    ),
    active.excerpt && React.createElement('div', { className: 'al-info-excerpt' }, active.excerpt),
    React.createElement('div', { className: 'al-info-tip' }, '可以在文章中选字，用工具条解释、翻译、引导、问 AI 或摘录到笔记。'),
  )
}

/* ------------------------------------------------------------------------- */
/* Welcome                                                                   */
/* ------------------------------------------------------------------------- */

function WelcomePanel({ state, store }) {
  const files = state.data?.files || []
  const counts = state.data?.counts || { notes: 0, pdfs: 0 }
  const recent = [...files].sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0)).slice(0, 8)
  return React.createElement('div', { className: 'al-welcome' },
    React.createElement('div', { className: 'al-welcome-icon' }, React.createElement(BookMarkIcon, { size: 34 })),
    React.createElement('h1', null, '笔记库'),
    React.createElement('p', { className: 'al-welcome-lead' },
      '左侧是笔记库目录，中间是阅读与编辑区，右侧是笔记信息、标注和 AI 助手。'),
    React.createElement('div', { className: 'al-welcome-counts' },
      React.createElement('span', null, `${counts.notes} 篇笔记`),
      React.createElement('span', null, `${counts.pdfs} 份 PDF`),
      React.createElement('span', null, `${state.data?.annotations?.length || 0} 条摘录`),
    ),
    recent.length > 0 && React.createElement('div', { className: 'al-welcome-recent' },
      React.createElement('div', { className: 'al-welcome-section-title' }, '最近修改'),
      recent.map(file => React.createElement('button', {
        key: file.path, type: 'button', className: 'al-welcome-file', onClick: () => store.openFile(file),
      },
        React.createElement(file.kind === 'pdf' ? ListIcon : NoteIcon, { size: 14 }),
        React.createElement('span', { className: 'al-welcome-file-title' }, file.title),
        React.createElement('span', { className: 'al-welcome-file-path' }, file.path),
      )),
    ),
    React.createElement('p', { className: 'al-welcome-hint' }, '打开文件后，在中间选中文字即可解释、翻译、引导、问 AI 或摘录。'),
  )
}

/* ------------------------------------------------------------------------- */
/* Main notes workspace                                                      */
/* ------------------------------------------------------------------------- */

export function NotesWorkspace({ store }) {
  const state = useWorkspaceStore(store)
  const active = state.active
  const [picked, setPicked] = useState(null)
  const [question, setQuestion] = useState('')
  const [excerptOpen, setExcerptOpen] = useState(false)
  const [selectedAnnId, setSelectedAnnId] = useState(null)
  const [highlightBusy, setHighlightBusy] = useState(false)
  const [saveWebBusy, setSaveWebBusy] = useState(false)
  const readerRef = useRef(null)
  const loadedOnceRef = useRef(false)

  useEffect(() => {
    if (loadedOnceRef.current) return
    loadedOnceRef.current = true
    if (!store.getSnapshot().data) store.loadState(store.getSnapshot().vault || undefined, { fallback: true })
  }, [store])

  useEffect(() => {
    setPicked(null)
    setQuestion('')
    setExcerptOpen(false)
    setHighlightBusy(false)
    removeGlobalSelection()
  }, [active?.kind, active?.path, active?.url])

  useEffect(() => {
    if (active?.kind === 'pdf' && active.focusAnnotationId) setSelectedAnnId(active.focusAnnotationId)
  }, [active?.focusAnnotationId, active?.seq])

  function clearPicked(removeDomSelection = true) {
    setPicked(null)
    setQuestion('')
    if (removeDomSelection) removeGlobalSelection()
  }

  function sourceLabel() {
    if (!active) return ''
    if (active.kind === 'pdf') return `${active.path}${picked?.page ? ` · 第 ${picked.page} 页` : ''}`
    if (active.kind === 'web') return `${active.title || '网页'} · ${active.url}`
    return active.path
  }

  async function sendSelectionToAI(mode) {
    if (!picked || !active) return
    const text = cleanQuotedText(picked.text)
    if (!text) return
    const prompt = mode === 'ask'
      ? (question.trim() || PROMPTS.ask)
      : (PROMPTS[mode] || PROMPTS.ask)
    const fullPrompt = [
      '【来自笔记库的学习选区】',
      `来源：${sourceLabel()}`,
      '原文：',
      '"""',
      text,
      '"""',
      '',
      prompt,
    ].join('\n')
    store.setRightTab('ai')
    const accepted = await store.askAssistant(fullPrompt)
    if (!accepted) return
    if (picked.text.length > QUOTE_LIMIT) {
      store.notify(`选区较长，已截取前 ${QUOTE_LIMIT} 字交给 AI；原文仍完整保留在阅读器里。`, 'warn')
    }
    clearPicked()
  }

  function handleSelectionAction(action) {
    if (action === 'excerpt') { setExcerptOpen(true); return }
    sendSelectionToAI(action)
  }

  async function addHighlight(color) {
    if (!active || active.kind !== 'pdf' || !picked || highlightBusy) return
    if (!Number.isInteger(picked.page) || !picked.rects?.length) {
      store.notify('跨页选区不能存成单页高亮；请在同一页内选择文字。', 'warn')
      return
    }
    const activeDoc = active
    const selected = picked
    setHighlightBusy(true)
    try {
      const created = await store.addPdfAnnotation(activeDoc.path, {
        page: selected.page,
        text: selected.text,
        rects: selected.rects,
        color,
        note: '',
      })
      setSelectedAnnId(created.id)
      store.setRightTab('annotations')
      store.notify(`已添加${COLORS.find(item => item.id === color)?.label || ''}高亮，可接着写备注。`, 'success')
      clearPicked()
    } catch (error) {
      store.notify(`添加高亮失败：${messageOf(error)}`, 'error')
    } finally {
      setHighlightBusy(false)
    }
  }

  async function updateAnnotation(annotation, patch) {
    try {
      await store.updatePdfAnnotation(annotation.path, annotation.id, patch)
    } catch (error) {
      store.notify(`保存批注失败：${messageOf(error)}`, 'error')
      throw error
    }
  }

  async function deleteAnnotation(annotation) {
    try {
      await store.deletePdfAnnotation(annotation.path, annotation.id)
      if (selectedAnnId === annotation.id) setSelectedAnnId(null)
      store.notify('已删除划线', 'success')
    } catch (error) {
      store.notify(`删除批注失败：${messageOf(error)}`, 'error')
      throw error
    }
  }

  function focusAnnotation(annotation) {
    if (active?.kind !== 'pdf' || active.path !== annotation.path) {
      store.openAnnotation(annotation)
      return
    }
    setSelectedAnnId(annotation.id)
    store.update(previous => ({
      active: { ...previous.active, pageHint: annotation.page, seq: Date.now() },
    }))
  }

  async function submitExcerpt(target, note) {
    if (!picked || !active) return
    const source = active.kind === 'pdf'
      ? { kind: 'pdf', path: active.path, page: picked.page }
      : active.kind === 'web'
        ? { kind: 'web', title: active.title, url: active.url }
        : { kind: 'note', path: active.path }
    const result = await api.appendExcerpt(state.vault, target, picked.text.trim().slice(0, 20000), source, note)
    await store.loadState(state.vault, { fallback: false, silent: true })
    setExcerptOpen(false)
    clearPicked()
    store.notify(`已把摘录写入 ${result.path}`, 'success')
  }

  async function saveWebAsNote() {
    if (!active || active.kind !== 'web' || saveWebBusy) return
    setSaveWebBusy(true)
    const title = active.title || '网页文章'
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 13)
    const base = `网页摘录/${safeFileName(title)}`
    const content = [
      `# ${title}`,
      '',
      `> 来源：<${active.url}>`,
      `> 抓取时间：${new Date().toLocaleString('zh-CN')}`,
      '',
      String(active.text || '').trim(),
      '',
    ].join('\n')
    try {
      let created
      try {
        created = await api.createNote(state.vault, `${base}.md`, content)
      } catch (error) {
        if (error?.code !== 'ALREADY_EXISTS') throw error
        created = await api.createNote(state.vault, `${base}-${stamp}.md`, content)
      }
      await store.loadState(state.vault, { fallback: false, silent: true })
      store.openFile({ kind: 'note', path: created.path, title: created.title })
      store.setRightTab('notes')
      store.notify(`已保存为笔记 ${created.path}`, 'success')
    } catch (error) {
      store.notify(`保存网页失败：${messageOf(error)}`, 'error')
    } finally {
      setSaveWebBusy(false)
    }
  }

  function handleReaderMouseUp() {
    window.setTimeout(() => {
      const selection = window.getSelection()
      const reader = readerRef.current
      if (!reader) return
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        setPicked(null)
        return
      }
      const range = selection.getRangeAt(0)
      if (!reader.contains(range.commonAncestorContainer)) {
        setPicked(null)
        return
      }
      const text = selection.toString().replace(/\s+/g, ' ').trim()
      if (!text) { setPicked(null); return }
      let page = null
      let rects = []
      const node = range.commonAncestorContainer
      const element = node.nodeType === 1 ? node : node.parentElement
      const pageElement = element?.closest?.('[data-pdf-page]')
      if (pageElement && reader.contains(pageElement)
          && pageElement.contains(range.startContainer) && pageElement.contains(range.endContainer)) {
        page = Number(pageElement.dataset.pdfPage)
        const pageRect = pageElement.getBoundingClientRect()
        if (pageRect.width > 0 && pageRect.height > 0) {
          rects = Array.from(range.getClientRects())
            .map(rect => ({
              x: (rect.left - pageRect.left) / pageRect.width,
              y: (rect.top - pageRect.top) / pageRect.height,
              w: rect.width / pageRect.width,
              h: rect.height / pageRect.height,
            }))
            .filter(rect => rect.w > 0.001 && rect.h > 0.001 && rect.x >= 0 && rect.y >= 0 && rect.x < 1 && rect.y < 1)
            .slice(0, 200)
        }
      }
      setPicked({ text, page, rects })
      setQuestion('')
      setSelectedAnnId(null)
    }, 0)
  }

  function handleReaderClick(event) {
    if (!active || active.kind !== 'pdf' || !state.data) return
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && selection.toString().trim()) return
    if (event.target?.closest?.('button, input, textarea, a')) return
    const pageElement = event.target?.closest?.('[data-pdf-page]')
    if (!pageElement) return
    const pageRect = pageElement.getBoundingClientRect()
    if (!pageRect.width || !pageRect.height) return
    const x = (event.clientX - pageRect.left) / pageRect.width
    const y = (event.clientY - pageRect.top) / pageRect.height
    const page = Number(pageElement.dataset.pdfPage)
    const hit = (state.data.annotations || []).find(annotation =>
      annotation.path === active.path && annotation.page === page
      && (annotation.rects || []).some(rect => x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h))
    if (hit) {
      setSelectedAnnId(hit.id)
      store.setRightTab('annotations')
      setPicked(null)
    }
  }

  function handleOutlineClick(text) {
    const root = readerRef.current
    if (!root) return
    const headings = root.querySelectorAll('.al-markdown h1, .al-markdown h2, .al-markdown h3, .al-markdown h4, .al-markdown h5, .al-markdown h6')
    for (const heading of headings) {
      if (heading.textContent.trim() === text) {
        heading.scrollIntoView({ block: 'start', behavior: 'smooth' })
        break
      }
    }
  }

  function startResize(event) {
    if (event.button !== 0) return
    event.preventDefault()
    const startX = event.clientX
    const startWidth = state.rightWidth
    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const move = moveEvent => {
      store.setRightWidth(startWidth + (startX - moveEvent.clientX))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const annotationsForActive = active?.kind === 'pdf'
    ? (state.data?.annotations || []).filter(annotation => annotation.path === active.path)
    : []
  const rightTabs = [
    { id: 'notes', label: '笔记', icon: NoteIcon },
    { id: 'annotations', label: active?.kind === 'pdf' ? `标注 ${annotationsForActive.length}` : '标注', icon: ListIcon },
    { id: 'ai', label: 'AI 助手', icon: SparkIcon },
  ]
  const defaultExcerptTarget = active?.kind === 'note' ? active.path : '阅读摘录.md'
  const title = active ? (active.title || titleOfPath(active.path) || '网页文章') : '笔记库'

  return React.createElement('div', { className: 'al-root al-notes-workspace' },
    React.createElement('header', { className: 'al-topbar al-notes-topbar' },
      React.createElement('div', { className: 'al-workspace-brand' },
        React.createElement(BookMarkIcon, { size: 18 }),
        React.createElement('span', null, '笔记库'),
      ),
      active && React.createElement(React.Fragment, null,
        React.createElement('span', { className: 'al-breadcrumb-sep' }, '/'),
        React.createElement('div', { className: 'al-active-heading' },
          React.createElement('span', { className: 'al-active-heading-title' }, title),
          React.createElement('span', { className: 'al-active-heading-path' }, active.kind === 'web' ? active.url : active.path),
        ),
        React.createElement('button', {
          type: 'button', className: 'al-iconbtn', title: '关闭当前文件', 'aria-label': '关闭当前文件',
          onClick: () => store.closeActive(),
        }, React.createElement(CloseIcon, { size: 14 })),
      ),
      React.createElement('span', { className: 'al-toolbar-grow' }),
      React.createElement('button', {
        type: 'button', className: 'al-iconbtn', title: '刷新笔记库', 'aria-label': '刷新笔记库',
        onClick: () => store.refresh(),
      }, React.createElement(RefreshIcon, { size: 15 })),
    ),

    state.loadError && React.createElement('div', { className: 'al-banner al-banner-error', role: 'alert' },
      React.createElement('span', null, state.loadError),
      React.createElement('button', {
        type: 'button', className: 'al-btn al-btn-small',
        onClick: () => store.loadState(state.vault || undefined, { fallback: state.data == null }),
      }, '重试'),
    ),

    React.createElement('div', { className: 'al-workspace-body' },
      React.createElement('main', { className: 'al-main-pane' },
        state.loading && !state.data
          ? React.createElement('div', { className: 'al-splash', role: 'status' }, React.createElement('span', { className: 'al-spinner' }), '正在打开笔记库…')
          : !state.data
            ? React.createElement('div', { className: 'al-splash' },
                React.createElement('div', null, state.loadError || '还没有可用的笔记库'),
                React.createElement('button', { type: 'button', className: 'al-btn al-btn-primary', onClick: () => store.switchVault() }, '选择笔记库目录'),
              )
            : !active
              ? React.createElement(WelcomePanel, { state, store })
              : React.createElement(React.Fragment, null,
                  picked && React.createElement(SelectionBar, {
                    picked, active, question, setQuestion,
                    onAction: handleSelectionAction, onHighlight: addHighlight, onClear: clearPicked,
                    highlightBusy,
                  }),
                  React.createElement('div', {
                    className: 'al-doc-wrap', ref: readerRef,
                    onMouseUp: handleReaderMouseUp, onKeyUp: handleReaderMouseUp, onClick: handleReaderClick,
                  },
                    active.kind === 'note' && React.createElement(MarkdownReader, {
                      key: `${active.path}:${state.reloadToken}`,
                      vault: state.vault, path: active.path, reloadToken: state.reloadToken,
                      onNotify: store.notify, onOpenNote: store.openRelative, onOpenLink: openExternalLink,
                      onDirtyChange: store.setNoteDirty, onBeginEditing: () => clearPicked(),
                    }),
                    active.kind === 'pdf' && React.createElement(PdfReader, {
                      key: `${active.path}:${state.reloadToken}`,
                      vault: state.vault, path: active.path, annotations: annotationsForActive,
                      jumpPage: active.pageHint ? { page: active.pageHint, seq: active.seq } : null,
                      selectedId: selectedAnnId,
                    }),
                    active.kind === 'web' && React.createElement('div', { className: 'al-web-reader' },
                      React.createElement('div', { className: 'al-web-toolbar' },
                        React.createElement('span', { className: 'al-web-toolbar-label' }, '网页文章 · 只读正文'),
                        React.createElement('span', { className: 'al-toolbar-grow' }),
                        React.createElement('button', {
                          type: 'button', className: 'al-btn al-btn-small al-btn-primary', disabled: saveWebBusy,
                          onClick: saveWebAsNote,
                        }, saveWebBusy ? '保存中…' : '保存为笔记'),
                      ),
                      React.createElement('div', { className: 'al-web-scroll' },
                        React.createElement('article', { className: 'al-web-article' },
                          React.createElement('h1', null, active.title || '网页文章'),
                          React.createElement('div', { className: 'al-web-url' }, active.url),
                          React.createElement('div', { className: 'al-web-text' }, renderParagraphs(active.text)),
                        ),
                      ),
                    ),
                  ),
                ),
      ),

      React.createElement('div', {
        className: 'al-right-resizer', role: 'separator', 'aria-orientation': 'vertical',
        'aria-label': '调整右侧面板宽度', title: '拖动调整宽度，双击恢复默认',
        onPointerDown: startResize,
        onDoubleClick: () => store.setRightWidth(360),
      }),

      React.createElement('aside', { className: 'al-right-pane', style: { width: `${state.rightWidth}px` } },
        React.createElement('div', { className: 'al-right-tabs', role: 'tablist', 'aria-label': '笔记库右侧面板' },
          rightTabs.map(tab => React.createElement('button', {
            key: tab.id, type: 'button', role: 'tab', 'aria-selected': state.rightTab === tab.id,
            className: `al-right-tab${state.rightTab === tab.id ? ' is-active' : ''}`,
            onClick: () => store.setRightTab(tab.id),
          },
            React.createElement(tab.icon, { size: 14 }),
            React.createElement('span', null, tab.label),
            tab.id === 'ai' && state.assistant.status === 'running' && React.createElement('span', { className: 'al-ai-tab-dot', 'aria-label': 'AI 正在回答' }),
          )),
        ),
        React.createElement('div', { className: 'al-right-content' },
          state.rightTab === 'notes' && React.createElement(NotesInfoPanel, { state, store, onOutlineClick: handleOutlineClick }),
          state.rightTab === 'annotations' && React.createElement(AnnotationsTab, {
            state, store, selectedId: selectedAnnId,
            onFocus: focusAnnotation, onUpdate: updateAnnotation, onDelete: deleteAnnotation,
          }),
          state.rightTab === 'ai' && React.createElement(AssistantPanel, { store }),
        ),
      ),
    ),

    excerptOpen && picked && active && React.createElement(ExcerptDialog, {
      selection: picked, files: state.data?.files || [], defaultTarget: defaultExcerptTarget,
      onClose: () => setExcerptOpen(false), onSubmit: submitExcerpt,
    }),

    state.toast && React.createElement('div', {
      className: `al-toast al-toast-${state.toast.tone || 'info'}`,
      role: state.toast.tone === 'error' ? 'alert' : 'status',
    }, state.toast.message),
  )
}

function openExternalLink(href) {
  try { window.open(href, '_blank', 'noopener,noreferrer') } catch {}
}
