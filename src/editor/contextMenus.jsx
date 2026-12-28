import { CutIcon, CopyIcon, PasteIcon, TrashIcon, LinkIcon, QuoteIcon, UnorderedListIcon, OrderedListIcon, TaskIcon } from '../components/MenuIcons.jsx'
import {
  cmdBold,
  cmdItalic,
  cmdInlineCode,
  cmdLink,
  cmdQuote,
  cmdUl,
  cmdOl,
  cmdTask,
  cmdParagraph,
  cmdHeading,
  cmdParagraphAbove,
  cmdParagraphBelow,
  cmdTable,
  cmdCodeBlock,
  cmdMathBlock,
  cmdHr,
  cmdToc,
  cmdImage,
  cmdFootnote,
  cmdLinkRef,
  cmdFrontmatter,
  copySelection,
  cutSelection,
  pasteIntoSelection,
  deleteSelection,
} from './commands.js'

const api = typeof window !== 'undefined' ? window.native : undefined

function baseName(p) {
  return String(p || '').split(/[\\/]/).pop() || ''
}

function stripExt(name) {
  return name.replace(/\.(md|markdown|mdx|txt)$/i, '')
}

/** 没有 Electron 的原生剪贴板时退回浏览器 API（开发服务器里也能用） */
function clipboardApi() {
  if (api?.clipboard) return api.clipboard
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    return {
      readText: () => navigator.clipboard.readText(),
      writeText: (text) => navigator.clipboard.writeText(text),
    }
  }
  return null
}

function errorText(err) {
  if (!err) return '操作失败'
  const message = err.message || String(err)
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
}

function guard(notify, fn) {
  return () => {
    try {
      const result = fn()
      if (result && typeof result.catch === 'function') {
        result.catch((err) => notify?.(errorText(err), 'error'))
      }
    } catch (err) {
      notify?.(errorText(err), 'error')
    }
  }
}

/* ------------------------------------------------------------------ */
/* 代码 / 纯文本编辑器的右键菜单（只保留通用编辑操作，不出现 Markdown 元素） */
/* ------------------------------------------------------------------ */
export function buildCodeMenu(view, { notify } = {}) {
  const hasSelection = !view.state.selection.main.empty
  const clip = clipboardApi()
  return [
    {
      type: 'row',
      items: [
        {
          id: 'cut',
          title: '剪切 (Ctrl+X)',
          icon: <CutIcon />,
          disabled: !hasSelection || !clip,
          onClick: guard(notify, () => cutSelection(view, clip)),
        },
        {
          id: 'copy',
          title: '复制 (Ctrl+C)',
          icon: <CopyIcon />,
          disabled: !hasSelection || !clip,
          onClick: guard(notify, () => copySelection(view, clip)),
        },
        {
          id: 'paste',
          title: '粘贴 (Ctrl+V)',
          icon: <PasteIcon />,
          disabled: !clip,
          onClick: guard(notify, () => pasteIntoSelection(view, clip)),
        },
        {
          id: 'delete',
          title: '删除',
          icon: <TrashIcon />,
          disabled: !hasSelection,
          onClick: () => deleteSelection(view),
        },
      ],
    },
    { divider: true },
    {
      label: '全选',
      shortcut: 'Ctrl+A',
      onClick: () => {
        view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })
        view.focus()
      },
    },
  ]
}

/* ------------------------------------------------------------------ */
/* 编辑器正文右键菜单                                                   */
/* ------------------------------------------------------------------ */
export function buildEditorMenu(view, { filePath, notify, onOpenImageSettings } = {}) {
  const hasSelection = !view.state.selection.main.empty
  const title = stripExt(baseName(filePath))
  const run = (fn) => () => fn(view)
  const clip = clipboardApi()

  return [
    {
      type: 'row',
      items: [
        {
          id: 'cut',
          title: '剪切 (Ctrl+X)',
          icon: <CutIcon />,
          disabled: !hasSelection || !clip,
          onClick: guard(notify, () => cutSelection(view, clip)),
        },
        {
          id: 'copy',
          title: '复制 (Ctrl+C)',
          icon: <CopyIcon />,
          disabled: !hasSelection || !clip,
          onClick: guard(notify, () => copySelection(view, clip)),
        },
        {
          id: 'paste',
          title: '粘贴 (Ctrl+V)',
          icon: <PasteIcon />,
          disabled: !clip,
          onClick: guard(notify, async () => {
            const done = await pasteIntoSelection(view, clip, {
              getImage: () => api?.image?.pasteFromClipboard?.(filePath),
            })
            if (done === 'image') notify?.('已粘贴剪贴板里的图片')
          }),
        },
        {
          id: 'delete',
          title: '删除',
          icon: <TrashIcon />,
          disabled: !hasSelection,
          onClick: run(deleteSelection),
        },
      ],
    },
    { divider: true },
    {
      type: 'row',
      items: [
        { id: 'bold', title: '加粗 (Ctrl+B)', icon: <span className="mi mi-b">B</span>, onClick: run(cmdBold) },
        { id: 'italic', title: '斜体 (Ctrl+I)', icon: <span className="mi mi-i">I</span>, onClick: run(cmdItalic) },
        {
          id: 'code',
          title: '行内代码 (Ctrl+`)',
          icon: <span className="mi mi-code">&lt;/&gt;</span>,
          onClick: run(cmdInlineCode),
        },
        { id: 'link', title: '链接 (Ctrl+K)', icon: <LinkIcon />, onClick: run(cmdLink) },
      ],
    },
    {
      type: 'row',
      items: [
        { id: 'quote', title: '引用', icon: <QuoteIcon />, onClick: run(cmdQuote) },
        { id: 'ul', title: '无序列表', icon: <UnorderedListIcon />, onClick: run(cmdUl) },
        { id: 'ol', title: '有序列表', icon: <OrderedListIcon />, onClick: run(cmdOl) },
        { id: 'task', title: '任务列表', icon: <TaskIcon />, onClick: run(cmdTask) },
      ],
    },
    { divider: true },
    {
      label: '段落',
      children: [
        { label: '正文', shortcut: 'Ctrl+0', onClick: run(cmdParagraph) },
        { divider: true },
        { label: '一级标题', shortcut: 'Ctrl+1', onClick: run(cmdHeading(1)) },
        { label: '二级标题', shortcut: 'Ctrl+2', onClick: run(cmdHeading(2)) },
        { label: '三级标题', shortcut: 'Ctrl+3', onClick: run(cmdHeading(3)) },
        { label: '四级标题', shortcut: 'Ctrl+4', onClick: run(cmdHeading(4)) },
        { label: '五级标题', shortcut: 'Ctrl+5', onClick: run(cmdHeading(5)) },
        { label: '六级标题', shortcut: 'Ctrl+6', onClick: run(cmdHeading(6)) },
      ],
    },
    {
      label: '插入',
      children: [
        {
          label: '图像',
          shortcut: 'Ctrl+Shift+I',
          onClick: guard(notify, () => pickImageFromEditor(view, filePath, notify)),
        },
        { label: '脚注', onClick: run(cmdFootnote) },
        { label: '链接引用', onClick: run(cmdLinkRef) },
        { label: '水平分割线', onClick: run(cmdHr) },
        { label: '表格', shortcut: 'Ctrl+T', onClick: run(cmdTable) },
        { label: '代码块', shortcut: 'Ctrl+Shift+K', onClick: run(cmdCodeBlock) },
        { label: '公式块', shortcut: 'Ctrl+Shift+M', onClick: run(cmdMathBlock) },
        { label: '内容目录', onClick: run(cmdToc) },
        {
          label: 'YAML Front Matter',
          onClick: guard(notify, () => cmdFrontmatter(view, title)),
        },
        { divider: true },
        {
          label: '图片保存位置…',
          onClick: () => onOpenImageSettings?.(),
        },
      ],
    },
    { divider: true },
    { label: '段落（上方）', onClick: run(cmdParagraphAbove) },
    { label: '段落（下方）', onClick: run(cmdParagraphBelow) },
  ]
}

import { tableActions } from './widgets.js'

export function buildTableMenu(view, { wrap, rowIndex = 0, colIndex = 0, notify } = {}) {
  if (!view || !wrap) return []
  const model = wrap.__tableModel
  const colCount = model?.colCount || 1
  const isHeader = rowIndex === 0
  const act = (fn) => guard(notify, fn)
  return [
    { label: isHeader ? '当前是表头行' : `当前是第 ${rowIndex} 行数据`, disabled: true },
    { divider: true },
    {
      label: '在上方插入行',
      onClick: act(() => tableActions.insertRow(view, wrap, rowIndex, 'above')),
    },
    {
      label: '在下方插入行',
      onClick: act(() => tableActions.insertRow(view, wrap, rowIndex, 'below')),
    },
    {
      label: '删除当前行',
      danger: true,
      disabled: isHeader || !model?.rows?.length,
      onClick: act(() => tableActions.deleteRow(view, wrap, rowIndex)),
    },
    { divider: true },
    {
      label: '在左侧插入列',
      onClick: act(() => tableActions.insertColumn(view, wrap, colIndex, 'left')),
    },
    {
      label: '在右侧插入列',
      onClick: act(() => tableActions.insertColumn(view, wrap, colIndex, 'right')),
    },
    {
      label: '删除当前列',
      danger: true,
      disabled: colCount <= 1,
      onClick: act(() => tableActions.deleteColumn(view, wrap, colIndex)),
    },
    { divider: true },
    {
      label: '列对齐方式',
      children: [
        { label: '默认对齐', onClick: act(() => tableActions.setAlign(view, wrap, colIndex, '')) },
        { label: '左对齐', onClick: act(() => tableActions.setAlign(view, wrap, colIndex, 'left')) },
        { label: '居中', onClick: act(() => tableActions.setAlign(view, wrap, colIndex, 'center')) },
        { label: '右对齐', onClick: act(() => tableActions.setAlign(view, wrap, colIndex, 'right')) },
      ],
    },
    {
      label: '复制表格 Markdown',
      onClick: act(async () => {
        const text = view.state.doc.sliceString(wrap.__lastFrom ?? 0, wrap.__lastTo ?? 0)
        const fallback = (() => {
          const pos = view.posAtDOM(wrap, 0)
          const line = view.state.doc.lineAt(Math.min(pos, view.state.doc.length))
          let lastLine = line.number
          while (
            lastLine < view.state.doc.lines &&
            /^\s*\|/.test(view.state.doc.line(lastLine + 1).text)
          ) {
            lastLine++
          }
          return view.state.doc.sliceString(line.from, view.state.doc.line(lastLine).to)
        })()
        const out = text && text.includes('|') ? text : fallback
        if (api?.clipboard) await api.clipboard.writeText(out)
        else if (navigator?.clipboard) await navigator.clipboard.writeText(out)
        notify?.('已复制表格 Markdown 源码')
      }),
    },
    {
      label: '删除整个表格',
      danger: true,
      onClick: act(() => tableActions.deleteTable(view, wrap)),
    },
  ]
}

/* ------------------------------------------------------------------ */
/* 插入图片：选文件 → 复制到同目录 assets/ → 插入 Markdown               */
/* ------------------------------------------------------------------ */
export async function pickImageFromEditor(view, filePath, notify) {
  if (!view) return false
  if (!api?.image?.pickForNote) {
    notify?.('当前环境不支持选择图片文件', 'error')
    return false
  }
  const picked = await api.image.pickForNote(filePath)
  if (!picked) return false
  cmdImage(view, { alt: picked.name, rel: picked.rel })
  notify?.(`已插入图片 ${picked.rel}`)
  return true
}

/* ------------------------------------------------------------------ */
/* 图片右键菜单                                                         */
/* ------------------------------------------------------------------ */
const REASON_TEXT = {
  'not-found': '找不到图片文件',
  outside: '图片不在当前笔记库内，无法读取',
  empty: '图片路径为空',
  fetch: '网络图片下载失败',
  unsupported: '系统无法直接解码这种图片',
  'too-large': '图片文件太大',
}

/** 用渲染进程的 canvas 把 SVG/WebP 等格式转成 PNG 字节（数据由主进程读成 data URL，canvas 不会被跨域污染） */
async function renderImageToPngBytes(notePath, src) {
  const res = await api.image.readDataUrl({ notePath, src })
  if (!res?.dataUrl) throw new Error('无法读取图片数据')
  const image = new Image()
  await new Promise((resolve, reject) => {
    image.onload = resolve
    image.onerror = () => reject(new Error('图片解码失败'))
    image.src = res.dataUrl
  })
  const w = image.naturalWidth || image.width
  const h = image.naturalHeight || image.height
  if (!w || !h) throw new Error('图片尺寸无效')
  const scale = Math.min(1, 4096 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('图片转换为 PNG 失败')
  return new Uint8Array(await blob.arrayBuffer())
}

async function copyImageToClipboard(notePath, src) {
  const result = await api.image.copyFromNote({ notePath, src })
  if (result?.ok) return { width: result.width, height: result.height }
  if (result?.reason === 'unsupported') {
    const bytes = await renderImageToPngBytes(notePath, src)
    const out = await api.image.copyPng(bytes)
    if (!out?.ok) throw new Error(out?.error || '写入系统剪贴板失败')
    return { width: out.width, height: out.height }
  }
  throw new Error(REASON_TEXT[result?.reason] || result?.error || '复制图片失败')
}

export function buildImageMenu({ src, alt = '', notePath, notify }) {
  const clip = clipboardApi()
  const need = (fn) => guard(notify, fn)
  return [
    {
      label: '复制图片',
      shortcut: '粘贴到飞书 / 微信',
      onClick: need(async () => {
        const info = await copyImageToClipboard(notePath, src)
        notify?.(info?.width ? `图片已复制（${info.width}×${info.height}），可直接粘贴` : '图片已复制')
      }),
    },
    { divider: true },
    {
      label: '复制 Markdown 语法',
      disabled: !clip,
      onClick: need(async () => {
        await clip.writeText(`![${alt}](${src})`)
        notify?.('已复制 Markdown 语法')
      }),
    },
    {
      label: '复制图片路径',
      disabled: !clip,
      onClick: need(async () => {
        await clip.writeText(src)
        notify?.('已复制图片路径')
      }),
    },
    { divider: true },
    {
      label: '另存为…',
      onClick: need(async () => {
        const res = await api.image.saveAs({ notePath, src })
        if (res?.ok) notify?.(`已保存到 ${res.path}`)
      }),
    },
    {
      label: '用系统默认程序打开',
      onClick: need(() => api.image.open({ notePath, src })),
    },
    {
      label: '在文件管理器中显示',
      onClick: need(() => api.image.reveal({ notePath, src })),
    },
  ]
}
