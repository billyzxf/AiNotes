/**
 * 文件类型判定（主进程与渲染进程共用）
 *
 * 笔记库里的所有文件都会显示在文件树里，但打开方式不同：
 *   - md       Markdown 笔记（所见即所得 / 源码）
 *   - pdf      PDF 阅读器（划线、右侧笔记、AI）
 *   - html     网页（默认沙箱预览，可切到源码编辑）
 *   - image    图片预览（png/jpg/gif/webp/svg/bmp/ico/avif）
 *   - code     txt / 脚本 / JSON 等纯文本与代码（源码编辑 + 语法高亮）
 *   - other    暂不支持应用内打开，占位页可一键用系统默认程序打开
 */

export const MARKDOWN_EXT = new Set(['.md', '.markdown', '.mdx'])
export const PDF_EXT = new Set(['.pdf'])
export const IMAGE_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.ico',
  '.avif',
])
export const HTML_EXT = new Set(['.html', '.htm'])

/** 可直接当纯文本编辑的扩展名（不含 md / html，它们各有专门的处理） */
export const TEXT_EXT = new Set([
  '.txt',
  '.text',
  '.log',
  '.csv',
  '.tsv',
  '.json',
  '.jsonc',
  '.json5',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.cfg',
  '.conf',
  '.env',
  '.properties',
  '.py',
  '.pyw',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.sh',
  '.bash',
  '.zsh',
  '.fish',
  '.bat',
  '.cmd',
  '.ps1',
  '.psm1',
  '.c',
  '.h',
  '.cc',
  '.cpp',
  '.cxx',
  '.hpp',
  '.hh',
  '.java',
  '.kt',
  '.kts',
  '.go',
  '.rs',
  '.rb',
  '.php',
  '.pl',
  '.lua',
  '.r',
  '.sql',
  '.cs',
  '.css',
  '.scss',
  '.sass',
  '.less',
  '.xml',
  '.vue',
  '.svelte',
  '.astro',
  '.diff',
  '.patch',
  '.tex',
  '.bib',
  '.proto',
  '.graphql',
  '.gql',
  '.cmake',
  '.gradle',
  /* Godot 引擎文本文件：脚本、场景、资源、项目配置、着色器、导入元数据 */
  '.gd',
  '.tscn',
  '.tres',
  '.escn',
  '.godot',
  '.import',
  '.gdshader',
  '.gdshaderinc',
])

/** 没有后缀但有固定名字的文本文件（小写比较） */
const SPECIAL_TEXT_NAMES = new Set([
  'makefile',
  'gnumakefile',
  'dockerfile',
  'containerfile',
  'cmakelists.txt',
  'readme',
  'license',
])

/* 扩展名 → highlight.js 语言名（与 src/lib/codeHighlight.js 的 common 语言集对齐；
   不存在于 common 里的语言 resolveLang 会返回 ''，只是不高亮，不影响编辑） */
const LANG_BY_EXT = {
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.py': 'python',
  '.pyw': 'python',
  '.json': 'json',
  '.jsonc': 'json',
  '.json5': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.html': 'xml',
  '.htm': 'xml',
  '.xml': 'xml',
  '.vue': 'xml',
  '.svelte': 'xml',
  '.astro': 'xml',
  '.svg': 'xml',
  '.sh': 'bash',
  '.bash': 'bash',
  '.zsh': 'bash',
  '.fish': 'bash',
  '.c': 'c',
  '.h': 'c',
  '.cc': 'cpp',
  '.cpp': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.java': 'java',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.go': 'go',
  '.rs': 'rust',
  '.rb': 'ruby',
  '.php': 'php',
  '.pl': 'perl',
  '.lua': 'lua',
  '.r': 'r',
  '.sql': 'sql',
  '.cs': 'csharp',
  '.css': 'css',
  '.scss': 'scss',
  '.sass': 'scss',
  '.less': 'less',
  '.ini': 'ini',
  '.toml': 'ini',
  '.cfg': 'ini',
  '.conf': 'ini',
  '.env': 'ini',
  '.properties': 'ini',
  '.diff': 'diff',
  '.patch': 'diff',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.mdx': 'markdown',
  '.graphql': 'graphql',
  '.gql': 'graphql',
  '.gd': 'gdscript',
  '.gdshader': 'gdscript',
  '.gdshaderinc': 'gdscript',
  '.tscn': 'tscn',
  '.tres': 'tscn',
  '.escn': 'tscn',
  '.import': 'ini',
  '.godot': 'ini',
}

const LANG_BY_NAME = {
  makefile: 'makefile',
  gnumakefile: 'makefile',
  dockerfile: '',
  containerfile: '',
}

/** 小写扩展名（含点）；没有后缀返回 '' */
export function extOfPath(p) {
  const name = baseNameOfPath(p)
  const m = /\.[^./\\]+$/.exec(name || '')
  return m ? m[0].toLowerCase() : ''
}

export function baseNameOfPath(p) {
  return String(p || '').split(/[\\/]/).pop() || ''
}

/** 文件类型：'md' | 'pdf' | 'html' | 'image' | 'code' | 'other' | ''（空路径） */
export function kindOfPath(p) {
  if (!p) return ''
  const ext = extOfPath(p)
  if (PDF_EXT.has(ext)) return 'pdf'
  if (MARKDOWN_EXT.has(ext)) return 'md'
  if (HTML_EXT.has(ext)) return 'html'
  if (IMAGE_EXT.has(ext)) return 'image'
  const name = baseNameOfPath(p).toLowerCase()
  if (TEXT_EXT.has(ext) || SPECIAL_TEXT_NAMES.has(name)) return 'code'
  return 'other'
}

/** 语法高亮用的语言名；纯文本 /= 无高亮时返回 '' */
export function languageOfPath(p) {
  if (!p) return ''
  const name = baseNameOfPath(p).toLowerCase()
  if (Object.prototype.hasOwnProperty.call(LANG_BY_NAME, name)) return LANG_BY_NAME[name]
  return LANG_BY_EXT[extOfPath(p)] || ''
}

/** 能在编辑器里当文本打开、自动保存的类型 */
export function isEditableKind(kind) {
  return kind === 'md' || kind === 'code' || kind === 'html'
}

export function isEditablePath(p) {
  return isEditableKind(kindOfPath(p))
}

/** 状态栏 / 提示里用的语言或类型标签 */
export function kindLabelOfPath(p) {
  const kind = kindOfPath(p)
  const ext = extOfPath(p)
  const label = ext ? ext.slice(1).toUpperCase() : 'FILE'
  if (kind === 'image') return `${label} 图片`
  if (kind === 'code') {
    const lang = languageOfPath(p)
    if (!lang || lang === 'ini') return ext && ext !== '.txt' ? `${label} 文件` : '纯文本'
    if (lang === 'gdscript') return `${label} · GDScript`
    if (lang === 'tscn') return `${label} · Godot 场景`
    return `${label} · ${lang}`
  }
  return `${label} 文件`
}
