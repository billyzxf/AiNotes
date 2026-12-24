export class ApiError extends Error {
  constructor(message, code = 'API_ERROR', status = 0) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

// Relative URLs are intentional: in a browser they stay on the HTTP origin, while
// Desktop's dsh-app://app protocol forwards the same path to its authenticated Host.
const API_BASE = '/ainotes-api'

export async function rpc(method, args = {}) {
  let response
  try {
    response = await fetch(`${API_BASE}/rpc`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method, args }),
    })
  } catch (error) {
    throw new ApiError(`无法连接学习工作台的本机服务：${error?.message || error}`, 'NETWORK')
  }
  let payload
  try {
    payload = await response.json()
  } catch {
    throw new ApiError(`学习工作台的本机服务返回了无法解析的响应（HTTP ${response.status}）`, 'BAD_RESPONSE', response.status)
  }
  if (!response.ok || !payload?.ok) {
    throw new ApiError(payload?.error?.message || `请求失败（HTTP ${response.status}）`, payload?.error?.code || 'REQUEST_FAILED', response.status)
  }
  return payload.value
}

export function assetUrl(vault, relativePath) {
  const params = new URLSearchParams({ vault, path: relativePath })
  return `${API_BASE}/file?${params.toString()}`
}

export async function fetchPdfBytes(vault, relativePath, signal) {
  let response
  try {
    response = await fetch(assetUrl(vault, relativePath), {
      credentials: 'same-origin',
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new ApiError(`无法读取 PDF：${error?.message || error}`, 'NETWORK')
  }
  if (!response.ok) throw new ApiError(`无法读取 PDF（HTTP ${response.status}）`, 'PDF_READ_FAILED', response.status)
  return new Uint8Array(await response.arrayBuffer())
}

export const api = {
  state: (vault) => rpc('state', vault ? { vault } : {}),
  readNote: (vault, path) => rpc('readNote', { vault, path }),
  createNote: (vault, path, content) => rpc('createNote', { vault, path, content }),
  createFolder: (vault, path) => rpc('createFolder', { vault, path }),
  renamePath: (vault, from, to) => rpc('renamePath', { vault, from, to }),
  deletePath: (vault, path) => rpc('deletePath', { vault, path }),
  saveNote: (vault, path, content, expectedMtimeMs) =>
    rpc('saveNote', { vault, path, content, expectedMtimeMs }),
  addPdfAnnotation: (vault, path, annotation) => rpc('addPdfAnnotation', { vault, path, annotation }),
  updatePdfAnnotation: (vault, path, id, patch) => rpc('updatePdfAnnotation', { vault, path, id, patch }),
  deletePdfAnnotation: (vault, path, id) => rpc('deletePdfAnnotation', { vault, path, id }),
  appendExcerpt: (vault, target, text, source, note) =>
    rpc('appendExcerpt', { vault, target, text, source, note }),
  fetchWeb: (url) => rpc('fetchWeb', { url }),
  assistantHistory: (vault) => rpc('assistantHistory', { vault }),
  assistantAsk: (vault, prompt) => rpc('assistantAsk', { vault, prompt }),
  assistantStatus: (vault) => rpc('assistantStatus', { vault }),
  assistantCancel: (vault) => rpc('assistantCancel', { vault }),
  assistantReset: (vault) => rpc('assistantReset', { vault }),
}
