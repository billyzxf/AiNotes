/* 本地假模型服务：说 OpenAI 兼容的 SSE 协议，用来在没有真实 API Key 时验证 AI 伴读 / 文件助手全流程。
   跑法：node scripts/mock-llm.mjs [端口]
   然后在 AI 设置里把接口地址填成 http://127.0.0.1:18080 即可。

   文件助手（带 tools 的请求）用几个触发词模拟工具调用，方便端到端验证 Agent 循环：
     MOCK_WRITE → write_file 创建 agent-demo.md
     MOCK_EDIT  → edit_file 修改 main.py 里的 print("hello")
     MOCK_LIST  → list_files 列出根目录
     MOCK_OPEN  → open_file 打开 other.md
     MOCK_DEL   → delete_path 删除 to-delete.txt
   其他提问按普通文本回复。 */

import http from 'node:http'

const port = Number(process.argv[2] || 18080)

const REPLY = `这段文字可以改得更紧凑一些。

- 要点一：保留原意
- 要点二：删掉冗余铺垫

> 正文里的标签：#演示`

function estimatePrompt(messages) {
  const text = (messages || []).map((m) => String(m.content || '')).join('')
  return Math.max(20, Math.round(text.length / 2))
}

/* 流末尾补一个 usage chunk（模拟 OpenAI 的 stream_options.include_usage） */
function writeUsage(res, completionChars) {
  const prompt = Math.max(1, Number(res.__promptTokens) || 80)
  const completion = Math.max(1, Math.round(completionChars / 1.5))
  const cached = Math.round(prompt * 0.4)
  res.write(
    `data: ${JSON.stringify({
      choices: [],
      usage: {
        prompt_tokens: prompt,
        completion_tokens: completion,
        total_tokens: prompt + completion,
        prompt_tokens_details: { cached_tokens: cached },
        completion_tokens_details: { reasoning_tokens: 0 },
      },
    })}\n\n`,
  )
}

function sseText(res, text) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  const chunks = text.match(/[\s\S]{1,6}/g) || []
  let index = 0
  const timer = setInterval(() => {
    if (index >= chunks.length) {
      writeUsage(res, text.length)
      res.write('data: [DONE]\n\n')
      res.end()
      clearInterval(timer)
      return
    }
    res.write(
      `data: ${JSON.stringify({ choices: [{ delta: { content: chunks[index] } }] })}\n\n`,
    )
    index++
  }, 40)
}

function sseToolCall(res, call) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  const args = JSON.stringify(call.args)
  res.write(
    `data: ${JSON.stringify({
      choices: [
        {
          delta: {
            role: 'assistant',
            tool_calls: [
              { index: 0, id: call.id || 'call_mock_1', type: 'function', function: { name: call.name, arguments: '' } },
            ],
          },
        },
      ],
    })}\n\n`,
  )
  const parts = args.match(/[\s\S]{1,12}/g) || []
  let index = 0
  const timer = setInterval(() => {
    if (index >= parts.length) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\n`)
      writeUsage(res, args.length)
      res.write('data: [DONE]\n\n')
      res.end()
      clearInterval(timer)
      return
    }
    res.write(
      `data: ${JSON.stringify({
        choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: parts[index] } }] } }],
      })}\n\n`,
    )
    index++
  }, 25)
}

function agentReply(parsed, res) {
  const messages = parsed.messages || []
  res.__promptTokens = estimatePrompt(messages)
  const last = messages[messages.length - 1] || {}
  const all = messages.map((m) => String(m.content || '')).join('\n')
  const isGuide = all.includes('苏格拉底式引导')

  // 工具已经执行完，回到模型：根据工具结果给最终答复
  if (last.role === 'tool') {
    const text = String(last.content || '')
    if (/拒绝/.test(text)) {
      sseText(res, '好的，已取消该操作，不会改动笔记库。需要我换个方式处理吗？')
      return
    }
    sseText(res, `操作完成，工具返回：${text.slice(0, 160)}`)
    return
  }

  const ask = String(last.content || '')
  if (ask.includes('MOCK_WRITE')) {
    sseToolCall(res, {
      id: 'call_mock_write',
      name: 'write_file',
      args: { path: 'agent-demo.md', content: '# Agent Demo\n\n由 AI 助手创建。\n' },
    })
    return
  }
  if (ask.includes('MOCK_EDIT')) {
    sseToolCall(res, {
      id: 'call_mock_edit',
      name: 'edit_file',
      args: { path: 'main.py', old_string: 'print("hello")', new_string: 'print("hello, agent")' },
    })
    return
  }
  if (ask.includes('MOCK_LIST')) {
    sseToolCall(res, { id: 'call_mock_list', name: 'list_files', args: { dir: '.' } })
    return
  }
  if (ask.includes('MOCK_OPEN')) {
    sseToolCall(res, { id: 'call_mock_open', name: 'open_file', args: { path: 'other.md' } })
    return
  }
  if (ask.includes('MOCK_DEL')) {
    sseToolCall(res, { id: 'call_mock_del', name: 'delete_path', args: { path: 'to-delete.txt' } })
    return
  }

  if (isGuide) {
    sseText(res, '我们分两步看这段内容。第一步：你觉得它想解决什么问题？')
    return
  }
  const system = String(messages[0]?.content || '')
  if (system.includes('任务：翻译用户选中的内容')) {
    sseText(res, '（mock 译文）这是选中内容的中文翻译示例。')
    return
  }
  if (system.includes('任务：解释用户选中的这段内容')) {
    sseText(res, '这段内容（mock 解释）：\n\n- 先说明整体作用\n- 再拆开关键点')
    return
  }
  sseText(res, '（mock 文件助手回复）我可以帮你解释当前文件，也能通过工具查找、创建、修改和整理笔记库里的文件。')
}

const server = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ data: [{ id: 'mock-model' }, { id: 'deepseek-chat' }, { id: 'deepseek-v4-flash' }] }))
    return
  }

  if (req.url.endsWith('/chat/completions')) {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      let parsed = {}
      try {
        parsed = JSON.parse(body)
      } catch {}
      const messages = parsed.messages || []
      res.__promptTokens = estimatePrompt(messages)
      const system = messages.map((m) => m.content).join('\n')

      if (Array.isArray(parsed.tools) && parsed.tools.length) {
        agentReply(parsed, res)
        return
      }

      // PDF 阅读助手：按动作回不同的示例内容，方便端到端验证三种模式
      let text
      if (system.includes('PDF 阅读助手')) {
        if (system.includes('苏格拉底式引导')) {
          text = '我们分三步理解这段内容。第一步先看它想解决什么问题：**你觉得作者为什么需要引入这个机制？**'
        } else if (system.includes('只输出译文')) {
          text = '（mock 译文）这段内容的中文翻译示例。'
        } else {
          text = '这段内容主要在解释注意力机制：\n\n- 关键点一：用 $QK^\\top$ 计算相关性\n- 关键点二：除以 $\\sqrt{d_k}$ 防止梯度消失'
        }
      } else {
        // 提问类请求回一段带引文的回答，编辑类请求只回改写后的正文
        const isChat = system.includes('AI 伴读助手')
        text = isChat ? REPLY : '改写后的正文，保留了原有的 Markdown 结构。'
      }
      sseText(res, text)
    })
    return
  }

  res.writeHead(404, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: { message: 'not found' } }))
})

server.listen(port, '127.0.0.1', () => {
  console.log(`mock llm listening on http://127.0.0.1:${port}`)
})
