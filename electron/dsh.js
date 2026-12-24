/**
 * DeepSeek Harness（dsh）sidecar 运行时管理（主进程）。
 *
 * AiNotes 内置一份独立 Node 24 + @deepseek-ai/dsh（vendor/），通过官方 SDK 协议
 * （stdio 上按行分帧的 JSON-RPC 2.0）驱动：
 *   - `initialize` 握手：provider=deepseek-official、model、cwd=笔记库根目录；
 *   - `session/resume` / `session/prompt` / `session/query`：恢复、发送、原生命令；
 *   - 通知：`session.event`（会话日志事件）、`session.status`（running/idle）；
 *   - 服务端请求：`approval/request`（写操作升级审批）、`user-question/ask`。
 *
 * dsh 协议没有取消轮次的 RPC，停止 = 关闭运行时进程（下次请求会重新拉起并 resume 会话）。
 */

'use strict'

const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')
const readline = require('readline')

const INIT_TIMEOUT_MS = 120000
const CALL_TIMEOUT_MS = 30000

/** 检查随应用内置的 dsh 运行时是否齐全 */
function availability(appPath) {
  const nodeExe = path.join(appPath, 'vendor', 'node', 'node.exe')
  const dshDir = path.join(appPath, 'vendor', 'dsh')
  const dshBin = path.join(dshDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  const patch = path.join(dshDir, 'ainotes.patch.yml')
  let version = ''
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(dshDir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), 'utf8'),
    )
    version = String(pkg.version || '')
  } catch {
    version = ''
  }
  const missing = []
  if (!fs.existsSync(nodeExe)) missing.push('vendor/node/node.exe')
  if (!fs.existsSync(dshBin)) missing.push('vendor/dsh/node_modules/@deepseek-ai/dsh')
  if (!fs.existsSync(patch)) missing.push('vendor/dsh/ainotes.patch.yml')
  return { available: missing.length === 0, nodeExe, dshBin, patch, version, missing }
}

/**
 * 把 AI 设置里的「OpenAI 兼容接口地址」换算成 dsh 需要的 Anthropic Messages 根地址。
 * dsh 会在根地址后补 `/v1/messages`（若根地址已以 /v1 结尾则直接拼 /messages）：
 *   - DeepSeek 官方：固定 https://api.deepseek.com/anthropic
 *   - 第三方网关（new-api / one-api 等）：通常直接暴露 `<根>/v1/messages`，所以去掉末尾 /v1 作为根
 *   - 显式填写的 dsh 接口地址优先（原样使用，可带 /v1 或 /anthropic）
 */
function resolveMessagesBaseUrl(baseUrl, override) {
  const forced = String(override || '').trim().replace(/\/+$/, '')
  if (forced) return forced
  const raw = String(baseUrl || '').trim().replace(/\/+$/, '')
  if (!raw) return 'https://api.deepseek.com/anthropic'
  try {
    const u = new URL(raw)
    if (/(^|\.)deepseek\.com$/i.test(u.hostname)) return 'https://api.deepseek.com/anthropic'
    if (/\/anthropic$/i.test(raw)) return raw
    return raw.replace(/\/v1$/i, '')
  } catch {
    return 'https://api.deepseek.com/anthropic'
  }
}

/** 在根地址后补一个 /v1（已经带 /v1 时不重复补） */
function withV1(base) {
  const raw = String(base || '').trim().replace(/\/+$/, '')
  if (!raw) return ''
  return /\/v1$/i.test(raw) ? raw : `${raw}/v1`
}

class DshRuntime {
  /**
   * @param {object} opts
   * @param {string} opts.nodeExe / opts.dshBin / opts.patch / opts.homeDir / opts.cwd
   * @param {string} opts.apiKey / opts.model / opts.baseUrl / opts.searchBaseUrl
   * @param {(method:string, params:object)=>void} opts.onNotification
   * @param {(method:string, params:object, respond:(result?:object, error?:object)=>void)=>void} opts.onRequest
   * @param {(info:{code:number|null, signal:string|null, expected:boolean})=>void} opts.onExit
   */
  constructor(opts) {
    this.opts = opts
    this.child = null
    this.alive = false
    this.closing = false
    this.startPromise = null
    this.nextId = 1
    this.pending = new Map()
    this.attached = new Set()
    this.permissions = new Map()
    this.stderrTail = ''
  }

  isAlive() {
    return Boolean(this.child && this.alive)
  }

  isStarting() {
    return Boolean(this.startPromise)
  }

  env() {
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.NODE_OPTIONS
    env.DSH_HOME = this.opts.homeDir
    env.DEEPSEEK_API_KEY = this.opts.apiKey || ''
    if (this.opts.baseUrl) env.DEEPSEEK_BASE_URL = this.opts.baseUrl
    if (this.opts.searchBaseUrl) env.DEEPSEEK_SEARCH_BASE_URL = this.opts.searchBaseUrl
    return env
  }

  writeFrame(frame) {
    if (!this.child || !this.child.stdin || this.child.stdin.destroyed) return false
    try {
      this.child.stdin.write(`${JSON.stringify(frame)}\n`)
      return true
    } catch {
      return false
    }
  }

  call(method, params, timeoutMs = CALL_TIMEOUT_MS) {
    if (!this.child) return Promise.reject(new Error('dsh 运行时尚未启动'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return
        this.pending.delete(id)
        reject(new Error(`dsh 请求超时：${method}`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      const ok = this.writeFrame({ jsonrpc: '2.0', id, method, params })
      if (!ok) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new Error('dsh 运行时输入流已关闭'))
      }
    })
  }

  handleLine(line) {
    const text = String(line || '').trim()
    if (!text) return
    let msg
    try {
      msg = JSON.parse(text)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return
    // 服务端 → 客户端请求（带 id 与 method）
    if (msg.method && msg.id !== undefined && msg.id !== null) {
      const respond = (result, error) => {
        if (error) this.writeFrame({ jsonrpc: '2.0', id: msg.id, error })
        else this.writeFrame({ jsonrpc: '2.0', id: msg.id, result: result === undefined ? {} : result })
      }
      try {
        this.opts.onRequest?.(msg.method, msg.params || {}, respond)
      } catch {
        respond(undefined, { code: -32603, message: 'client handler failed' })
      }
      return
    }
    // 响应
    if (msg.id !== undefined && msg.id !== null && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id)
      this.pending.delete(msg.id)
      clearTimeout(entry.timer)
      if (msg.error) {
        const err = new Error(String(msg.error.message || 'dsh 请求失败'))
        err.code = msg.error.code
        entry.reject(err)
      } else {
        entry.resolve(msg.result)
      }
      return
    }
    // 通知
    if (msg.method) {
      try {
        this.opts.onNotification?.(msg.method, msg.params || {})
      } catch {
        /* 通知处理失败不影响运行时 */
      }
    }
  }

  handleExit(code, signal) {
    const expected = this.closing
    this.alive = false
    this.closing = false
    this.child = null
    this.startPromise = null
    this.attached.clear()
    this.permissions.clear()
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error('dsh 运行时已退出'))
      this.pending.delete(id)
    }
    try {
      this.opts.onExit?.({ code, signal, expected, stderrTail: this.stderrTail })
    } catch {
      /* ignore */
    }
  }

  start() {
    if (this.isAlive()) return Promise.resolve()
    if (this.startPromise) return this.startPromise
    const { nodeExe, dshBin, patch, homeDir } = this.opts
    const patches = (Array.isArray(patch) ? patch : [patch]).filter(Boolean)
    this.startPromise = new Promise((resolve, reject) => {
      let settled = false
      const fail = (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.startPromise = null
        reject(err)
      }
      let child
      try {
        child = spawn(
          nodeExe,
          [dshBin, '--profile', 'sdk', ...patches.flatMap((item) => ['--patch', item])],
          {
            cwd: homeDir,
            env: this.env(),
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
          },
        )
      } catch (err) {
        fail(err)
        return
      }
      this.child = child
      this.stderrTail = ''
      const timer = setTimeout(() => {
        fail(new Error('dsh 运行时启动超时'))
        try {
          child.kill()
        } catch {}
      }, INIT_TIMEOUT_MS)

      child.on('error', (err) => fail(new Error(`无法启动 dsh 运行时：${err.message}`)))
      child.on('exit', (code, signal) => {
        const wasAlive = this.alive
        this.handleExit(code, signal)
        if (!settled) {
          const tail = this.stderrTail.trim().split('\n').slice(-3).join('；')
          fail(new Error(`dsh 运行时启动失败（退出码 ${code}）${tail ? `：${tail}` : ''}`))
        } else if (wasAlive) {
          // 正常运行中退出：由 onExit 通知上层收尾
        }
      })
      const rl = readline.createInterface({ input: child.stdout })
      rl.on('line', (line) => this.handleLine(line))
      child.stderr.on('data', (chunk) => {
        this.stderrTail = `${this.stderrTail}${String(chunk)}`.slice(-4000)
      })

      this.call(
        'initialize',
        {
          cwd: this.opts.cwd,
          provider: 'deepseek-official',
          model: this.opts.model,
          approvalRequests: true,
          capabilities: { userQuestions: true },
        },
        INIT_TIMEOUT_MS,
      )
        .then((result) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          this.alive = true
          this.startPromise = null
          resolve(result)
        })
        .catch((err) => {
          fail(err)
          try {
            child.kill()
          } catch {}
        })
    })
    return this.startPromise
  }

  /**
   * 确保会话在运行时里已就绪：尝试 resume 已持久化的会话；
   * 失败（新会话）时直接返回 resumed=false，由首次 prompt 懒创建。
   */
  async ensureSession(sessionId) {
    if (this.attached.has(sessionId)) return { resumed: true }
    try {
      await this.call('session/resume', { sessionId }, 30000)
      this.attached.add(sessionId)
      return { resumed: true }
    } catch {
      this.attached.add(sessionId)
      return { resumed: false }
    }
  }

  /** 切换会话权限预设（/permission 原生命令）；预设未变化时跳过 */
  async setPermission(sessionId, preset) {
    if (!preset) return
    if (this.permissions.get(sessionId) === preset) return
    await this.call(
      'session/query',
      { sessionId, contentBlocks: [{ type: 'text', text: `/permission ${preset}` }] },
      30000,
    )
    this.permissions.set(sessionId, preset)
  }

  async sendPrompt(sessionId, contentBlocks) {
    try {
      return await this.call('session/prompt', { sessionId, contentBlocks }, 30000)
    } catch (err) {
      // 会话在磁盘上已存在但本次运行时还没接管：先 resume 再重试一次
      if (/already exists/i.test(String(err?.message || ''))) {
        await this.call('session/resume', { sessionId }, 30000)
        this.attached.add(sessionId)
        return await this.call('session/prompt', { sessionId, contentBlocks }, 30000)
      }
      throw err
    }
  }

  async shutdown() {
    if (!this.child) return
    this.closing = true
    const child = this.child
    try {
      await this.call('shutdown', {}, 4000)
    } catch {
      /* 忽略：下面强制结束 */
    }
    await new Promise((resolve) => {
      if (child.exitCode !== null || !this.child) {
        resolve()
        return
      }
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {}
        resolve()
      }, 1500)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  kill() {
    if (!this.child) return
    this.closing = true
    try {
      this.child.kill()
    } catch {}
  }
}

module.exports = { availability, DshRuntime, resolveMessagesBaseUrl, withV1 }
