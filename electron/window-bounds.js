/* 多显示器安全的窗口位置恢复。
   移植自 DeepTutor apps/desktop/src/window-bounds.mjs（Apache-2.0）。 */

function minWindowSize({ width, height }) {
  return {
    minWidth: Math.min(820, width),
    minHeight: Math.min(560, height),
  }
}

/**
 * 在当前所有显示器里挑一个和上次位置重叠最多的屏幕，把窗口夹回它的工作区。
 * 找不到合适屏幕时返回 null，调用方应退回默认尺寸。
 */
function restoreWindowBounds(saved, displays) {
  if (!saved || typeof saved.width !== 'number' || typeof saved.height !== 'number') return null

  let bestWorkArea = null
  let bestOverlap = 0
  for (const { workArea } of displays) {
    const right = workArea.x + workArea.width
    const bottom = workArea.y + workArea.height
    const overlapX = Math.min(saved.x + saved.width, right) - Math.max(saved.x, workArea.x)
    const titleVisible = saved.y >= workArea.y - 8 && saved.y <= bottom - 60
    if (overlapX < 120 || !titleVisible) continue
    const overlapY = Math.min(saved.y + saved.height, bottom) - Math.max(saved.y, workArea.y)
    const overlap = overlapX * overlapY
    if (overlap > bestOverlap) {
      bestWorkArea = workArea
      bestOverlap = overlap
    }
  }
  if (!bestWorkArea) return null

  const { minWidth, minHeight } = minWindowSize(bestWorkArea)
  const width = Math.min(bestWorkArea.width, Math.max(minWidth, Math.round(saved.width)))
  const height = Math.min(bestWorkArea.height, Math.max(minHeight, Math.round(saved.height)))
  const x = Math.min(
    Math.max(Math.round(saved.x), bestWorkArea.x),
    bestWorkArea.x + bestWorkArea.width - width,
  )
  const y = Math.min(
    Math.max(Math.round(saved.y), bestWorkArea.y),
    bestWorkArea.y + bestWorkArea.height - height,
  )
  return { x, y, width, height }
}

module.exports = { restoreWindowBounds, minWindowSize }
