/**
 * AI 文件助手的 Agent 循环（主进程）
 *
 * 实现思路参考 Codex / Cursor 一类编码 Agent：
 *   1. 把用户消息 + tools 交给模型（OpenAI 兼容 function calling）；
 *   2. 模型返回文本和/或若干 tool_calls：文本通过事件流式推给界面；
 *   3. 逐个执行工具：读类工具直接跑；写类工具先挂起，等用户点「允许」再跑；
 *   4. 把工具结果以 role:"tool" 消息追加回对话，再请求模型；
 *   5. 模型不再调用工具时结束；最多 MAX_STEPS 轮，防止死循环。
 */

const llm = require('./llm')
const tools = require('./agentTools')

const MAX_STEPS = 12

function makeApprovalId() {
  return `ap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

/**
 * @param {object} opts
 * @param {string} opts.baseUrl / apiKey / model
 * @param {object} opts.options 生成参数（temperature / top_p / max_tokens 等）
 * @param {Array} opts.messages 初始消息（system + 历史 + 本轮 user）
 * @param {AbortSignal} opts.signal
 * @param {boolean} opts.autoApprove 本次对话是否自动允许写操作
 * @param {string} opts.root 当前笔记库根目录
 * @param {(target:string)=>Promise<void>} [opts.trash] 移到回收站
 * @param {(event:object)=>void} opts.emit 事件回调（text-delta / tool-start / approval-request / tool-result）
 * @param {(approvalId:string)=>Promise<boolean>} opts.requestApproval 挂起等待用户审批
 */
async function runAgent({
  baseUrl,
  apiKey,
  model,
  options,
  temperature,
  messages,
  signal,
  autoApprove = false,
  root,
  trash,
  emit,
  requestApproval,
}) {
  const history = (Array.isArray(messages) ? messages : []).map((item) => ({ ...item }))
  const openaiTools = tools.toOpenAITools()
  const genOptions = options || (typeof temperature === 'number' ? { temperature } : {})
  // 一轮对话里模型可能被调用多次（每轮工具后回喂），用量与耗时按步累加
  let usage = null

  for (let step = 0; step < MAX_STEPS; step++) {
    if (signal?.aborted) return { ok: false, aborted: true, usage }

    let result
    try {
      result = await llm.chatStream({
        baseUrl,
        apiKey,
        model,
        options: genOptions,
        messages: history,
        tools: openaiTools,
        signal,
        onDelta: (delta) => emit({ type: 'text-delta', delta }),
      })
    } catch (err) {
      if (signal?.aborted) return { ok: false, aborted: true, usage }
      return { ok: false, error: err?.message || String(err), usage }
    }
    if (result.usage) {
      usage = llm.mergeUsage(usage, result.usage)
      emit({ type: 'usage', usage })
    }
    if (result.aborted || signal?.aborted) return { ok: false, aborted: true, usage }

    const toolCalls = Array.isArray(result.toolCalls) ? result.toolCalls : []
    const assistant = { role: 'assistant', content: result.text || '' }
    if (toolCalls.length) {
      assistant.tool_calls = toolCalls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: call.arguments || '{}' },
      }))
    }
    history.push(assistant)

    if (!toolCalls.length) return { ok: true, steps: step + 1, usage }

    for (const call of toolCalls) {
      if (signal?.aborted) return { ok: false, aborted: true, usage }
      const name = call.name
      const spec = tools.specOf(name)
      const parsed = tools.parseArgs(call.arguments)
      const args = parsed.ok ? parsed.args : {}
      const label = spec?.label || name
      const summary = parsed.ok ? tools.summarizeTool(name, args) : label
      const needsApproval = Boolean(spec && spec.mutates && !autoApprove)
      emit({
        type: 'tool-start',
        callId: call.id,
        name,
        label,
        args,
        summary,
        mutates: Boolean(spec?.mutates),
        needsApproval,
      })

      let outcome = null
      if (!spec) {
        outcome = { ok: false, content: `未知工具：${name}`, meta: {} }
      } else if (!parsed.ok) {
        outcome = { ok: false, content: parsed.error, meta: {} }
      } else if (needsApproval) {
        const approvalId = makeApprovalId()
        emit({ type: 'approval-request', callId: call.id, approvalId, name, args, summary })
        const allowed = await requestApproval(approvalId)
        if (signal?.aborted) return { ok: false, aborted: true, usage }
        if (!allowed) {
          outcome = {
            ok: false,
            denied: true,
            content: '用户拒绝了该操作。不要重试；可以询问用户原因或给出替代建议。',
            meta: {},
          }
          emit({
            type: 'tool-result',
            callId: call.id,
            name,
            label,
            summary,
            ok: false,
            denied: true,
            output: outcome.content,
            mutated: false,
            paths: [],
            openPath: '',
          })
          history.push({ role: 'tool', tool_call_id: call.id, content: outcome.content })
          continue
        }
      }

      if (!outcome) {
        outcome = await tools.runTool(name, parsed.args, { root, trash })
      }
      const meta = outcome.meta || {}
      emit({
        type: 'tool-result',
        callId: call.id,
        name,
        label,
        summary,
        ok: Boolean(outcome.ok),
        denied: false,
        output: String(outcome.content || ''),
        mutated: Boolean(meta.mutated),
        paths: Array.isArray(meta.paths) ? meta.paths : [],
        openPath: meta.openPath || '',
        created: Boolean(meta.created),
        replaced: meta.replaced || 0,
      })
      history.push({ role: 'tool', tool_call_id: call.id, content: String(outcome.content || '') })
    }
  }

  return { ok: false, error: `已达到最大工具调用轮数（${MAX_STEPS} 轮），已停止`, usage }
}

module.exports = { runAgent, MAX_STEPS }
