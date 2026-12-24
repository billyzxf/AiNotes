/**
 * 页面缩放（HTML 预览 / 代码与纯文本页面共用）
 *
 * 设计：
 *   - 用「倍率」表示缩放（1 = 100%），代码页把它换算成字号，HTML 预览换算成 iframe 的 CSS zoom；
 *   - 按钮与 Ctrl+滚轮走同一套档位（ZOOM_STEPS），保证每次点击/滚轮只跳一档，手感可预期；
 *   - 适合宽度（HTML）：把页面内容宽度缩放到正好等于可见区域宽度，可放大也可缩小；
 */

export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]
export const ZOOM_MIN = 0.5
export const ZOOM_MAX = 3
/* 适合宽度与手动缩放共用同一区间，避免算出来的比例又被 clamp 改掉 */
export const FIT_ZOOM_MIN = ZOOM_MIN
export const FIT_ZOOM_MAX = ZOOM_MAX

export function clampZoom(value, min = ZOOM_MIN, max = ZOOM_MAX) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 1
  const clamped = Math.min(max, Math.max(min, n))
  return Math.round(clamped * 100) / 100
}

/** 按档位放大(dir>0)/缩小(dir<0)；超出档位区间时按 10% 继续走，并夹在 [ZOOM_MIN, ZOOM_MAX] */
export function stepZoom(current, dir) {
  const base = clampZoom(current)
  if (dir > 0) {
    const next = ZOOM_STEPS.find((z) => z > base + 0.001)
    return clampZoom(next ?? base * 1.1)
  }
  const lower = [...ZOOM_STEPS].reverse().find((z) => z < base - 0.001)
  return clampZoom(lower ?? base / 1.1)
}

/** 适合宽度（只缩小不放大）：内容本来就放得下时返回 1，否则返回 容器宽 / 内容宽（夹在 FIT 区间内） */
export function fitZoom(contentWidth, viewportWidth, { min = FIT_ZOOM_MIN, max = FIT_ZOOM_MAX } = {}) {
  const cw = Number(contentWidth)
  const vw = Number(viewportWidth)
  if (!Number.isFinite(cw) || !Number.isFinite(vw) || cw <= 0 || vw <= 0) return 1
  if (cw <= vw + 1) return 1
  const ratio = Math.min(max, Math.max(Math.max(min, ZOOM_MIN), Math.min(vw / cw, ZOOM_MAX)))
  return Math.round(ratio * 100) / 100
}

/** 适合宽度（对齐容器，类似 PDF）：无论内容比容器宽还是窄，都缩放到 可见宽 / 内容宽（夹在 FIT 区间内） */
export function fitWidthZoom(contentWidth, viewportWidth, { min = FIT_ZOOM_MIN, max = FIT_ZOOM_MAX } = {}) {
  const cw = Number(contentWidth)
  const vw = Number(viewportWidth)
  if (!Number.isFinite(cw) || !Number.isFinite(vw) || cw <= 0 || vw <= 0) return 1
  const ratio = Math.min(max, Math.max(min, vw / cw))
  return Math.round(ratio * 100) / 100
}

export function zoomPercent(zoom) {
  return `${Math.round(clampZoom(zoom, 0.1, 10) * 100)}%`
}
