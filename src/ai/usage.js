/* Token 用量相关的纯函数（渲染进程）：数字格式化与多次调用的合并。
   主进程 electron/llm.js 里有一份同口径的 mergeUsage，用于 Agent 多步合并；
   渲染端只需要把「本次请求」和「会话累计」合并起来展示。 */

export function formatTokens(n) {
  const value = Number(n) || 0
  if (value >= 1000000) return `${(value / 1000000).toFixed(2)}M`
  return Math.round(value).toLocaleString('en-US')
}

export function formatSeconds(ms) {
  const value = Math.max(0, Number(ms) || 0) / 1000
  if (value >= 60) return `${(value / 60).toFixed(1)} 分`
  return `${value.toFixed(2)} 秒`
}

/** 合并两次用量（会话累计用）：token 累加，命中率与速度按合并后的数字重算 */
export function mergeUsage(a, b) {
  if (!a) return b ? { ...b } : null
  if (!b) return { ...a }
  const promptTokens = (a.promptTokens || 0) + (b.promptTokens || 0)
  const completionTokens = (a.completionTokens || 0) + (b.completionTokens || 0)
  const cachedTokens = (a.cachedTokens || 0) + (b.cachedTokens || 0)
  const durationMs = (a.durationMs || 0) + (b.durationMs || 0)
  const ttftMs = a.ttftMs || b.ttftMs || 0
  const genMs = Math.max(0, durationMs - ttftMs)
  return {
    promptTokens,
    completionTokens,
    totalTokens: (a.totalTokens || 0) + (b.totalTokens || 0),
    cachedTokens,
    cacheWriteTokens: (a.cacheWriteTokens || 0) + (b.cacheWriteTokens || 0),
    reasoningTokens: (a.reasoningTokens || 0) + (b.reasoningTokens || 0),
    cacheHitRate: promptTokens > 0 ? Math.round((cachedTokens / promptTokens) * 1000) / 10 : 0,
    durationMs,
    ttftMs,
    tps:
      completionTokens && genMs > 0
        ? Math.round((completionTokens / (genMs / 1000)) * 10) / 10
        : 0,
  }
}
