/* 资源路径解析：把 Markdown 里的相对路径 / 绝对路径转成 ainotes:// 协议地址，
   让编辑器、HTML 内联片段、表格里的图片都能用同一套规则加载。
   当前笔记所在目录通过 setAssetBase 注入。 */

let assetBase = ''

export function setAssetBase(dir) {
  assetBase = dir || ''
}

export function toAssetUrl(absPath) {
  const normalized = absPath.replace(/\\/g, '/')
  return `ainotes://asset/?p=${encodeURIComponent(normalized)}`
}

export function resolveAsset(src) {
  if (!src) return ''
  if (/^(https?:|data:|blob:)/i.test(src)) return src
  const clean = String(src).replace(/^<|>$/g, '').trim()
  if (!clean) return ''
  if (/^ainotes:/i.test(clean)) return clean
  if (/^[a-zA-Z]:[\\/]/.test(clean)) return toAssetUrl(clean)
  if (/^file:\/\//i.test(clean)) return clean
  if (clean.startsWith('/')) return toAssetUrl(clean)
  const base = assetBase.replace(/[\\/]+$/, '')
  const rel = clean.replace(/^\.\//, '')
  if (!base) return toAssetUrl(rel)
  return toAssetUrl(`${base}/${rel}`)
}
