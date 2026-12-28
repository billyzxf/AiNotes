/* 自测：把几处最容易出错的纯逻辑钉住。
   跑法：node scripts/selftest.mjs

   覆盖：
   - 伴读的原文定位与引文核对（grounding）
   - 三动作协议的消息体与输出清洗（actions）
   - 提案的查重、上限、冲突检测（proposals）
   - 锚点随编辑平移的方向（anchors，用真实 EditorState）
   - 双链解析与 frontmatter 编辑（vaultIndex / semantics）
   - OpenAI 兼容流式客户端（llm，对本地假服务） */

import { build } from 'esbuild'
import { createRequire } from 'node:module'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-selftest')

let passed = 0
const failures = []

function check(name, condition, detail = '') {
  if (condition) {
    passed++
    return
  }
  failures.push(`${name}${detail ? ` —— ${detail}` : ''}`)
}

function equal(name, actual, expected) {
  const same = JSON.stringify(actual) === JSON.stringify(expected)
  check(name, same, same ? '' : `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}

/* 某些沙箱环境会拦截 fs.rmSync（转回收站可能超时）；清理失败不影响测试结果 */
function removeTmpDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    /* 忽略：下次运行会覆盖 */
  }
}

/* ------------------------------------------------------------------ */
/* 打包渲染进程的 ESM 模块，绕开 package.json 没有 type:module 的限制     */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
removeTmpDir(outDir)
fs.mkdirSync(outDir, { recursive: true })
const entry = path.join(outDir, 'entry.js')
fs.writeFileSync(
  entry,
  [
    "export * as grounding from '../src/ai/grounding.js'",
    "export * as actions from '../src/ai/actions.js'",
    "export * as proposals from '../src/ai/proposals.js'",
    "export * as anchors from '../src/editor/anchors.js'",
    "export * as vaultIndex from '../src/lib/vaultIndex.js'",
    "export * as semantics from '../shared/semantics.mjs'",
    "export * as markdownMath from '../src/lib/markdownMath.js'",
    "export * as mathRender from '../src/lib/mathRender.js'",
    "export * as htmlRender from '../src/lib/htmlRender.js'",
    "export * as pdfNotes from '../src/pdf/notes.js'",
    "export * as codeHighlight from '../src/lib/codeHighlight.js'",
    "export * as imageSave from '../shared/imageSave.mjs'",
    "export * as fileTypes from '../shared/fileTypes.mjs'",
    "export * as imagePaste from '../src/lib/imagePaste.js'",
    "export * as editorCommands from '../src/editor/commands.js'",
    "export * as pdfAi from '../src/ai/pdf.js'",
    "export * as pdfEmbed from '../src/pdf/embed.js'",
    "export * as agentPrompt from '../src/ai/agent.js'",
    "export * as aiUsage from '../src/ai/usage.js'",
    "export * as sessions from '../src/ai/sessions.js'",
    "export * as model from '../src/ai/model.js'",
    "export * as web from '../src/ai/web.js'",
    "export * as zoom from '../shared/zoom.mjs'",
    "export * as themes from '../shared/themes.mjs'",
    "export * as widgets from '../src/editor/widgets.js'",
    "export * as tableModel from '../src/lib/tableModel.mjs'",
    "export * as tableRender from '../src/lib/tableRender.mjs'",
    "export * as markdownLinks from '../src/lib/markdownLinks.mjs'",
    "export * as mermaidBlocks from '../src/lib/mermaidBlocks.mjs'",
    "export * as mermaidRender from '../src/lib/mermaidRender.js'",
    "export { EditorState } from '@codemirror/state'",
  ].join('\n'),
)
await build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: path.join(outDir, 'bundle.mjs'),
  logLevel: 'silent',
})

const mod = await import(pathToFileURL(path.join(outDir, 'bundle.mjs')).href)
const { grounding, actions, proposals, anchors, vaultIndex, semantics, markdownMath, mathRender, htmlRender, pdfNotes, codeHighlight, imageSave, imagePaste, editorCommands, pdfAi, pdfEmbed, fileTypes, agentPrompt, aiUsage, sessions, model, web, zoom, themes, widgets, tableModel, tableRender, markdownLinks, mermaidBlocks, mermaidRender, EditorState } = mod
const dshEvents = require(path.join(root, 'electron', 'dshEvents.js'))
const dshRuntime = require(path.join(root, 'electron', 'dsh.js'))
const localSearch = require(path.join(root, 'electron', 'localSearch.js'))
const agentImages = require(path.join(root, 'electron', 'agentImages.js'))
const appMenu = require(path.join(root, 'electron', 'menu.js'))

/* ------------------------------------------------------------------ */
/* grounding                                                            */
/* ------------------------------------------------------------------ */
{
  const text = '第一段内容。\n\n第二段提到 深度 学习。\n\n第三段。'
  equal('selectionRange 精确匹配', grounding.selectionRange(text, '第二段'), [8, 11])

  // 空白数量不同（多个空格、换行）仍能定位；连字符差异由 evidenceKey 负责，不在这里处理
  const messy = 'abc  def\nghi'
  const range = grounding.selectionRange(messy, 'abc def ghi')
  check('selectionRange 容忍空白差异', range !== null, '没找到')
  if (range) equal('selectionRange 归一化后位置', messy.slice(range[0], range[1]).replace(/\s+/g, ' '), 'abc def ghi')
  check('selectionRange 找不到就是找不到', grounding.selectionRange(text, '原文里没有的句子') === null)

  check(
    'evidenceKey 丢掉纯数字行和连字符',
    grounding.evidenceKey('fall short in\n3\ndelivering') === grounding.evidenceKey('fall short in delivering'),
  )
  check('evidenceKey 大小写不敏感', grounding.evidenceKey('DeepTutor') === grounding.evidenceKey('deeptutor'))

  const long = 'x'.repeat(5000) + '目标句' + 'y'.repeat(5000)
  const ctx = grounding.groundingContext(long, '目标句', 200)
  check('groundingContext 有上限', ctx.length <= 200, `实际 ${ctx.length}`)
  check('groundingContext 以选区为中心', ctx.includes('目标句'))

  check('verifyQuote 认得原文', grounding.verifyQuote(text, '第二段提到 深度 学习'))
  check('verifyQuote 拒绝编造', !grounding.verifyQuote(text, '这句话原文里没有'))

  const quotes = grounding.extractQuotes('> 引用块里的句子\n\n正文「中文引号里的句子」')
  check(
    'extractQuotes 抓引用块和中文引号',
    quotes.includes('引用块里的句子') && quotes.includes('中文引号里的句子'),
    JSON.stringify(quotes),
  )
  check('extractQuotes 不把太短的引号当引文', grounding.extractQuotes('他说“好”').length === 0)
}

/* ------------------------------------------------------------------ */
/* actions                                                              */
/* ------------------------------------------------------------------ */
{
  const messages = actions.buildEditMessages({
    action: 'shorten',
    selection: '一段需要精简的文字',
    text: '前文\n一段需要精简的文字\n后文',
  })
  check('buildEditMessages 有 system 和 user', messages.length === 2 && messages[0].role === 'system')
  check('buildEditMessages 带动作要求', messages[0].content.includes('精简'))
  check('buildEditMessages 带选区', messages[1].content.includes('一段需要精简的文字'))
  check('buildEditMessages 只给有限上下文', !messages[1].content.includes('x'.repeat(7000)))

  equal('cleanModelText 去思考标签', actions.cleanModelText('<think>盘算中</think>结果'), '结果')
  equal('cleanModelText 去整体代码围栏', actions.cleanModelText('```markdown\n结果\n```'), '结果')
  equal('cleanModelText 保留正文换行', actions.cleanModelText('第一行\n第二行'), '第一行\n第二行')

  const chat = actions.buildChatMessages({
    question: '这段讲了什么',
    selection: '',
    text: '笔记正文',
    history: [{ role: 'user', content: '上一轮' }, { role: 'assistant', content: '上一轮回答' }],
  })
  check('buildChatMessages 带上历史', chat.length === 4, `实际 ${chat.length}`)
  check('buildChatMessages 最后一条是本轮提问', chat[chat.length - 1].content.includes('这段讲了什么'))
}

/* ------------------------------------------------------------------ */
/* proposals                                                            */
/* ------------------------------------------------------------------ */
{
  const base = {
    filePath: '/vault/a.md',
    action: 'rewrite',
    op: 'replace',
    from: 4,
    to: 7,
    originalText: 'def',
    newText: 'DEF',
    turnId: 'turn-1',
  }
  const created = proposals.createProposal(base, [])
  check('createProposal 成功', created.ok, created.error)
  const proposal = created.proposal

  const again = proposals.createProposal(base, [proposal])
  check('同一轮同一区间不重复建', again.ok && again.duplicate === true)

  check('空的替换内容被拒', !proposals.createProposal({ ...base, newText: '   ' }, []).ok)
  check('没有原文的替换被拒', !proposals.createProposal({ ...base, originalText: '' }, []).ok)
  check('未知操作被拒', !proposals.createProposal({ ...base, op: 'delete' }, []).ok)

  const full = Array.from({ length: proposals.MAX_PENDING }, (_, i) => ({
    ...proposal,
    id: `p${i}`,
    turnId: `t${i}`,
  }))
  const overflow = proposals.createProposal({ ...base, turnId: 'new' }, full)
  check('待审上限生效', !overflow.ok, overflow.error)

  const doc = 'abc def ghi'
  check('原文没变时校验通过', proposals.verifyProposal(proposal, doc).ok)
  const changed = proposals.verifyProposal(proposal, 'abc dXf ghi')
  check('原文被改后判冲突', !changed.ok && changed.reason === 'conflict')
  check('区间越界判失败', !proposals.verifyProposal({ ...proposal, to: 999 }, doc).ok)

  equal('relocateProposal 找回区间', proposals.relocateProposal(proposal, doc), [4, 7])
  check('原文被删后找不回来', proposals.relocateProposal(proposal, '完全不同的内容') === null)
}

/* ------------------------------------------------------------------ */
/* anchors：锚点跟着编辑平移的方向                                        */
/* ------------------------------------------------------------------ */
{
  const makeState = () =>
    EditorState.create({
      doc: 'abc def ghi',
      extensions: [anchors.anchorField, anchors.anchorDecorations],
    })
  const withAnchor = (state) =>
    state.update({ effects: anchors.setAnchorsEffect.of([{ id: 'a', from: 4, to: 7 }]) }).state
  const current = (state) => anchors.readAnchors(state)[0]
  const slice = (state, anchor) => state.doc.sliceString(anchor.from, anchor.to)

  let state = withAnchor(makeState())
  equal('锚点初始覆盖原文', slice(state, current(state)), 'def')

  state = state.update({ changes: { from: 0, insert: 'XX' } }).state
  equal('区间之前插入 → 锚点整体后移', slice(state, current(state)), 'def')

  const beforeFrom = current(state).from
  state = state.update({ changes: { from: beforeFrom, insert: 'Y' } }).state
  equal('紧贴 from 插入 → 不算进区间', slice(state, current(state)), 'def')

  const beforeTo = current(state).to
  state = state.update({ changes: { from: beforeTo, insert: 'Z' } }).state
  equal('紧贴 to 插入 → 不算进区间', slice(state, current(state)), 'def')

  const mid = current(state).from + 1
  state = state.update({ changes: { from: mid, insert: 'Q' } }).state
  check('区间内部插入 → 原文变了', slice(state, current(state)) !== 'def', slice(state, current(state)))

  // 整段删掉后锚点塌缩，接受时会因为哈希对不上而被拒
  let gone = withAnchor(makeState())
  gone = gone.update({ changes: { from: 4, to: 7 } }).state
  const collapsed = current(gone)
  check('整段删除 → 锚点塌缩为空', collapsed.from === collapsed.to, JSON.stringify(collapsed))

  // 一次事务里同时改文档和换锚点，effect 给的坐标不应该再被映射一次
  const swapped = makeState().update({
    changes: { from: 0, insert: 'XX' },
    effects: anchors.setAnchorsEffect.of([{ id: 'b', from: 6, to: 9 }]),
  }).state
  equal('同事务里设置的锚点按新坐标生效', slice(swapped, current(swapped)), 'def')
}

/* ------------------------------------------------------------------ */
/* vaultIndex / semantics                                               */
/* ------------------------------------------------------------------ */
{
  const notes = [
    { path: '/v/学习/Transformer 精读.md', rel: '学习/Transformer 精读.md', stem: 'Transformer 精读', name: 'Transformer 精读.md' },
    { path: '/v/周计划.md', rel: '周计划.md', stem: '周计划', name: '周计划.md' },
  ]
  const resolve = vaultIndex.buildResolver(notes)
  equal('裸名字解析', resolve('Transformer 精读')?.rel, '学习/Transformer 精读.md')
  equal('小写裸名字解析', resolve('transformer 精读')?.rel, '学习/Transformer 精读.md')
  equal('带路径解析', resolve('学习/Transformer 精读')?.rel, '学习/Transformer 精读.md')
  equal('带扩展名解析', resolve('周计划.md')?.rel, '周计划.md')
  check('不存在的目标返回 null', resolve('还没有的笔记') === null)
  check('锚点与别名被忽略', resolve('周计划#某节|别名')?.rel === '周计划.md')

  const text = '---\ntitle: A\ntags: [x, y]\n---\n\n正文 [[周计划|本周]] 和 [[不存在]]\n\n#标签1\n'
  const outlinks = vaultIndex.outlinksOf(text, resolve)
  equal('出链数量', outlinks.length, 2)
  check('出链带别名与存在性', outlinks[0].alias === '本周' && outlinks[0].exists && !outlinks[1].exists)

  const tags = vaultIndex.tagsOf(text)
  check('标签合并 frontmatter 与行内', tags.includes('x') && tags.includes('y') && tags.includes('标签1'), JSON.stringify(tags))

  const add = vaultIndex.setPropertyEdit(text, 'status', 'draft')
  const afterAdd = text.slice(0, add.from) + add.insert + text.slice(add.to)
  check('加属性保留注释与正文', afterAdd.includes('title: A') && afterAdd.includes('正文 [[周计划|本周]]'))
  check('加的属性写进去了', afterAdd.includes('status: draft'))

  const remove = vaultIndex.removePropertyEdit(afterAdd, 'tags')
  const afterRemove = afterAdd.slice(0, remove.from) + remove.insert + afterAdd.slice(remove.to)
  check('删属性后正文完好', afterRemove.includes('正文 [[周计划|本周]]') && !afterRemove.includes('tags:'))

  const noFm = '只有正文'
  const first = vaultIndex.setPropertyEdit(noFm, 'title', 'T')
  const withFm = noFm.slice(0, first.from) + first.insert + noFm.slice(first.to)
  check('没有 frontmatter 时在开头插入', withFm.startsWith('---\ntitle: T\n---\n'))

  check('中文标点后的标签也能识别', semantics.inlineTags('标签：#演示 #AI/建模').join(',') === '演示,AI/建模')
  check('代码块里的 # 不算标签', semantics.inlineTags('```\n# 注释\n```').length === 0)
  check('标题的 # 不算标签', semantics.inlineTags('# 一级标题').length === 0)
}

/* ------------------------------------------------------------------ */
/* llm：对着本地假服务跑一遍流式协议                                      */
/* ------------------------------------------------------------------ */
{
  const llm = require(path.join(root, 'electron', 'llm.js'))

  equal('baseUrl 自动补全', llm.endpointOf('https://api.deepseek.com'), 'https://api.deepseek.com/v1/chat/completions')
  equal('已带 /v1 不重复补', llm.endpointOf('https://api.moonshot.cn/v1/'), 'https://api.moonshot.cn/v1/chat/completions')
  equal('已带完整路径原样使用', llm.endpointOf('https://x.com/v1/chat/completions'), 'https://x.com/v1/chat/completions')
  equal('模型列表地址', llm.modelsEndpointOf('https://api.deepseek.com'), 'https://api.deepseek.com/v1/models')

  let lastBody = null
  const server = http.createServer((req, res) => {
    if (req.url.includes('/tool/')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: 'call_x', type: 'function', function: { name: 'write_file', arguments: '{"pa' } },
                ],
              },
            },
          ],
        })}\n\n`,
      )
      res.write(
        `data: ${JSON.stringify({
          choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a.md"}' } }] } }],
        })}\n\n`,
      )
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }
    if (req.url.includes('/bad')) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'invalid api key' } }))
      return
    }
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }))
      return
    }
    if (req.url.endsWith('/chat/completions')) {
      let body = ''
      req.on('data', (c) => { body += c })
      req.on('end', () => {
        lastBody = JSON.parse(body || '{}')
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        const chunks = ['改写', '后的', '正文']
        for (const chunk of chunks) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`)
        }
        res.write(
          `data: ${JSON.stringify({
            choices: [],
            usage: {
              prompt_tokens: 120,
              completion_tokens: 30,
              total_tokens: 150,
              prompt_tokens_details: { cached_tokens: 60 },
              completion_tokens_details: { reasoning_tokens: 5 },
            },
          })}\n\n`,
        )
        res.write('data: [DONE]\n\n')
        res.end()
      })
      return
    }
    res.writeHead(404)
    res.end('nope')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  const deltas = []
  const result = await llm.chatStream({
    baseUrl,
    apiKey: '',
    model: 'mock',
    messages: [{ role: 'user', content: 'hi' }],
    onDelta: (delta) => deltas.push(delta),
  })
  equal('流式拼接结果', result.text, '改写后的正文')
  equal('分片逐个回调', deltas.join('|'), '改写|后的|正文')
  equal('流式请求默认带 stream_options.include_usage', lastBody.stream_options, { include_usage: true })
  equal('默认温度 0.7 会发给模型', lastBody.temperature, 0.7)
  check('默认不发送未改动的 top_p / max_tokens', lastBody.top_p === undefined && lastBody.max_tokens === undefined, JSON.stringify(lastBody))
  check(
    'usage 解析：输入 / 输出 / 总量',
    result.usage && result.usage.promptTokens === 120 && result.usage.completionTokens === 30 && result.usage.totalTokens === 150,
    JSON.stringify(result.usage),
  )
  equal('usage 解析：缓存命中率', result.usage.cacheHitRate, 50)
  equal('usage 解析：推理 token', result.usage.reasoningTokens, 5)
  check(
    'usage 带耗时与速度字段',
    result.usage.durationMs >= 0 && typeof result.usage.ttftMs === 'number' && typeof result.usage.tps === 'number',
    JSON.stringify(result.usage),
  )

  const opt = llm.normalizeOptions({
    temperature: 9,
    top_p: 2,
    max_tokens: -5,
    presence_penalty: 3,
    frequency_penalty: -9,
    stop: 'a, b，c\nd,e',
  })
  equal('normalizeOptions 夹范围', [opt.temperature, opt.top_p, opt.max_tokens, opt.presence_penalty, opt.frequency_penalty], [2, 1, 0, 2, -2])
  equal('normalizeOptions stop 拆分并最多 4 个', opt.stop, ['a', 'b', 'c', 'd'])
  equal('normalizeOptions 缺省回默认值', llm.normalizeOptions({}), { temperature: 0.7, top_p: 1, max_tokens: 0, presence_penalty: 0, frequency_penalty: 0, stop: [] })
  const optBody = llm.applyOptions({}, { temperature: 0.3, top_p: 0.9, max_tokens: 2048, presence_penalty: 0.5, frequency_penalty: 0.2, stop: ['END'] })
  equal('applyOptions 写入非默认参数', [optBody.temperature, optBody.top_p, optBody.max_tokens, optBody.presence_penalty, optBody.frequency_penalty, optBody.stop], [0.3, 0.9, 2048, 0.5, 0.2, ['END']])
  const deepseekUsage = llm.normalizeUsage(
    { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, prompt_cache_hit_tokens: 40, prompt_cache_miss_tokens: 60 },
    { durationMs: 1000, ttftMs: 200 },
  )
  equal('normalizeUsage 兼容 DeepSeek 缓存字段', [deepseekUsage.cachedTokens, deepseekUsage.cacheHitRate, deepseekUsage.tps], [40, 40, 12.5])
  equal('normalizeUsage 无 usage 返回 null', llm.normalizeUsage(null), null)
  const mergedUsage = llm.mergeUsage(
    { promptTokens: 100, completionTokens: 10, totalTokens: 110, cachedTokens: 40, cacheHitRate: 40, durationMs: 1000, ttftMs: 200, tps: 12.5 },
    { promptTokens: 50, completionTokens: 20, totalTokens: 70, cachedTokens: 10, cacheHitRate: 20, durationMs: 500, ttftMs: 100, tps: 50 },
  )
  equal('mergeUsage 累加并重算命中率', [mergedUsage.promptTokens, mergedUsage.completionTokens, mergedUsage.totalTokens, mergedUsage.cachedTokens, mergedUsage.cacheHitRate, mergedUsage.durationMs, mergedUsage.ttftMs], [150, 30, 180, 50, 33.3, 1500, 200])
  equal('aiUsage.formatTokens 千分位', aiUsage.formatTokens(12345), '12,345')
  equal('aiUsage.formatTokens 百万级', aiUsage.formatTokens(1234567), '1.23M')
  equal('aiUsage.formatSeconds 分钟', aiUsage.formatSeconds(65000), '1.1 分')
  const uiMerged = aiUsage.mergeUsage({ promptTokens: 10, completionTokens: 5, totalTokens: 15, cachedTokens: 2, cacheHitRate: 20, durationMs: 100, ttftMs: 50, tps: 100 }, { promptTokens: 10, completionTokens: 5, totalTokens: 15, cachedTokens: 8, cacheHitRate: 80, durationMs: 100, ttftMs: 50, tps: 100 })
  equal('aiUsage.mergeUsage 与主进程同口径', [uiMerged.totalTokens, uiMerged.cachedTokens, uiMerged.cacheHitRate], [30, 10, 50])

  const toolDeltas = []
  const toolResult = await llm.chatStream({
    baseUrl: `${baseUrl}/tool`,
    apiKey: '',
    model: 'mock',
    messages: [{ role: 'user', content: 'hi' }],
    tools: [{ type: 'function', function: { name: 'write_file', parameters: { type: 'object' } } }],
    onDelta: (delta) => toolDeltas.push(delta),
  })
  equal('tool_calls 分片拼成完整调用', toolResult.toolCalls, [
    { id: 'call_x', type: 'function', name: 'write_file', arguments: '{"path":"a.md"}' },
  ])
  equal('tool_calls 场景 finish_reason', toolResult.finishReason, 'tool_calls')
  equal('tool_calls 场景正文为空', toolResult.text, '')

  const models = await llm.testConnection({ baseUrl, apiKey: '' })
  equal('测试连接拿到模型列表', models.models, ['mock-model'])

  let errorMessage = ''
  try {
    await llm.chatStream({ baseUrl: `${baseUrl}/bad`, apiKey: '', messages: [{ role: 'user', content: 'x' }] })
  } catch (err) {
    errorMessage = err.message
  }
  check('鉴权失败时把原因带出来', errorMessage.includes('401') && errorMessage.includes('invalid api key'), errorMessage)

  server.close()
}

/* ------------------------------------------------------------------ */
/* vault：索引、反向链接、只增不改的写入                                  */
/* ------------------------------------------------------------------ */
{
  const vault = require(path.join(root, 'electron', 'vault.js'))
  await vault.init()

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainotes-selftest-'))
  const a = path.join(dir, 'A.md')
  const b = path.join(dir, 'B.md')
  fs.writeFileSync(a, '---\ntitle: A\n# 注释要保留\n---\n\n# A\n\n链接到 [[B]] 和 [[不存在]]\n\n#标签\n')
  fs.writeFileSync(b, '# B\n\n这里引用 [[A]]。\n')

  const index = await vault.buildIndex(dir)
  equal('索引到两篇笔记', index.notes.map((note) => note.rel), ['A.md', 'B.md'])
  equal('裸名字解析', vault.resolveNote(index, 'b')?.rel, 'B.md')

  const links = vault.backlinks(index, a)
  equal('反向链接', links.map((item) => item.rel), ['B.md'])

  equal('标签统计', vault.collectTags(index), [{ tag: '标签', count: 1 }])

  const list = vault.noteList(index)
  equal('给前端的清单', list.map((item) => item.stem), ['A', 'B'])

  let refused = ''
  try {
    vault.createNote(dir, 'A.md', 'x')
  } catch (err) {
    refused = err.message
  }
  check('新建拒绝覆盖已有笔记', refused.includes('已经存在'), refused)

  let escaped = ''
  try {
    vault.safeJoin(dir, '../outside.md')
  } catch (err) {
    escaped = err.message
  }
  check('路径越界被拦', escaped.includes('超出了笔记库范围'), escaped)

  fs.rmSync(dir, { recursive: true, force: true })
}

/* ------------------------------------------------------------------ */
/* 数学公式扫描与渲染                                                    */
/* ------------------------------------------------------------------ */
{
  const text = [
    '激活函数：',
    '',
    '$$',
    't=e^{z^{[l]}} \\\\',
    'a^{[l]} = \\frac{e^{z^{[l]}}}{\\sum_{j=1}^{n^{[l]}}t_j},',
    '$$',
    '',
    '$$E=mc^2$$',
  ].join('\n')
  const blocks = markdownMath.scanMathBlocks(text)
  equal('找到两个块级公式', blocks.length, 2)
  check('多行公式合并成一行 tex', blocks[0].tex.includes('t=e^{z^{[l]}}') && blocks[0].tex.includes('\\frac'), blocks[0]?.tex)
  equal('单行块公式', blocks[1].tex, 'E=mc^2')

  const fenced = '```latex\n$$x$$\n```\n\n$$y$$'
  equal('围栏代码块里的 $$ 不算公式', markdownMath.scanMathBlocks(fenced).map((b) => b.tex), ['y'])

  const withFm = '---\ntitle: T\n---\n\n$$z$$'
  equal('frontmatter 不影响后续公式', markdownMath.scanMathBlocks(withFm).map((b) => b.tex), ['z'])

  equal('未闭合的 $$ 不算公式', markdownMath.scanMathBlocks('$$\nx=1\n').length, 0)

  check(
    'hasOpenMathBlock 识别未闭合块（含只敲了开头）',
    markdownMath.hasOpenMathBlock('$$\n') &&
      markdownMath.hasOpenMathBlock('前文\n$$\nx=1\n') &&
      !markdownMath.hasOpenMathBlock('$$\nx=1\n$$\n'),
  )
  check(
    'hasOpenMathBlock 忽略单行公式与代码块',
    !markdownMath.hasOpenMathBlock('$$E=mc^2$$\n') &&
      !markdownMath.hasOpenMathBlock('```\n$$\n```\n') &&
      !markdownMath.hasOpenMathBlock('正文\n'),
  )
  check(
    '行内公式编辑态：光标在公式内是源码，停在闭合 $ 之后即渲染',
    markdownMath.isInlineMathActive([{ from: 1, to: 1 }], 0, 4) &&
      markdownMath.isInlineMathActive([{ from: 3, to: 3 }], 0, 4) &&
      !markdownMath.isInlineMathActive([{ from: 4, to: 4 }], 0, 4) &&
      !markdownMath.isInlineMathActive([{ from: 6, to: 6 }], 0, 4) &&
      markdownMath.isInlineMathActive([{ from: 3, to: 8 }], 0, 4),
  )

  equal(
    '行内公式扫描',
    markdownMath.scanInlineMath('设 $\\alpha$ 为学习率，$x^2$ 为平方').map((m) => m.tex),
    ['\\alpha', 'x^2'],
  )
  equal('紧贴 $ 的空白不算公式', markdownMath.scanInlineMath('价格 $ 5 和 $ 6').length, 0)
  equal('货币写法不误判', markdownMath.scanInlineMath('价格 $5 到 $10 之间').length, 0)
  equal('转义的 \\$ 不算公式', markdownMath.scanInlineMath('\\$x\\$').length, 0)

  const ok = mathRender.renderMathHtml('a^{[l]} = \\frac{1}{2}', true)
  check('KaTeX 能渲染出 HTML', ok.ok && ok.html.includes('katex'), ok.error)
  const bad = mathRender.renderMathHtml('\\frac{1}{', false)
  check('坏公式返回错误而不是抛错', !bad.ok && !!bad.error)
  check('trust=false 不执行 \\href', !mathRender.renderMathHtml('\\href{javascript:alert(1)}{x}', false).html?.includes('javascript:'))
}

/* ------------------------------------------------------------------ */
/* HTML 清洗与 PDF 批注                                                  */
/* ------------------------------------------------------------------ */
{
  check('http 链接放行', htmlRender.isSafeHref('https://example.com'))
  check('javascript: 链接被拒', !htmlRender.isSafeHref('javascript:alert(1)'))
  check('data:image 资源放行', htmlRender.isSafeAssetUrl('data:image/png;base64,xx'))
  check('file: 资源被拒', !htmlRender.isSafeAssetUrl('file:///c:/secret'))
  const style = htmlRender.sanitizeStyle('color: red; position: fixed; background: url(https://x/y.png); width: 100px; behavior: x')
  check('style 只保留排版属性', style.includes('color: red') && style.includes('width: 100px'))
  check('style 去掉 position / url / behavior', !/position|url\(|behavior/.test(style), style)

  const anns = [
    { id: 'a', page: 2, start: 10, end: 20, quote: 'second page', color: 'green', note: '要点', createdAt: 1 },
    { id: 'b', page: 1, start: 0, end: 5, quote: 'first', color: 'nope', note: '', createdAt: 2 },
    { id: 'c', page: 1, start: 0, end: 5, quote: 'dup', color: 'blue', note: '', createdAt: 3 },
    { id: 'bad', page: 0, start: 0, end: 1, quote: 'x' },
  ]
  const clean = pdfNotes.dedupeAnnotations(anns)
  equal('批注清洗 + 去重 + 按页排序', clean.map((a) => a.id), ['b', 'a'])
  equal('未知颜色回落黄色', clean[0].color, 'yellow')
  equal('按页分组', pdfNotes.groupByPage(clean).map(([page, items]) => [page, items.length]), [[1, 1], [2, 1]])

  const md = pdfNotes.buildExportMarkdown({ title: '论文', relPath: '论文.pdf', annotations: clean, exportedAt: Date.UTC(2026, 11, 15) })
  check('导出含标题与来源', md.startsWith('# 论文 · 读书笔记') && md.includes('论文.pdf') && md.includes('共 2 处划线'))
  check('导出含页码与引用', md.includes('## 第 1 页') && md.includes('> first') && md.includes('## 第 2 页') && md.includes('> second page'))
  check('导出含笔记', md.includes('要点'))
}

/* ------------------------------------------------------------------ */
/* 样式表主题约定：主题变量齐全、代码高亮/列表按变量走、无深色主题        */
/* ------------------------------------------------------------------ */
{
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8')
  const themeLib = require(path.join(root, 'shared/themes.json'))
  const needVars = [
    '--bg', '--bg-sidebar', '--bg-hover', '--bg-active', '--border', '--border-strong',
    '--text', '--text-strong', '--text-dim', '--text-faint', '--accent', '--accent-dim',
    '--accent-soft', '--selection', '--code-bg', '--code-fg', '--code-block-bg',
    '--list-l1', '--list-l2', '--list-l3',
    '--hl-kw', '--hl-control', '--hl-type', '--hl-fn', '--hl-const', '--hl-var',
    '--hl-str', '--hl-comment', '--hl-builtin', '--hl-tag', '--hl-attr', '--hl-meta', '--hl-operator',
  ].filter((v) => v !== '--hl-operator')
  check('默认主题 :root 变量齐全', needVars.every((v) => new RegExp(`\\${v}\\s*:`).test(css)))
  const themeBlocks = [...css.replace(/\r\n/g, '\n').matchAll(/\[data-theme='([a-z]+)'\]\s*\{([\s\S]*?)\n\}/g)].map((m) => ({ key: m[1], body: m[2] }))
  check('每个主题都有独立的变量块（默认主题 white 由 :root 承担）', themeLib.themes.every((t) => t.key === themeLib.default || themeBlocks.some((b) => b.key === t.key)), themeBlocks.map((b) => b.key).join(','))
  const coreVars = ['--bg', '--bg-sidebar', '--text', '--accent', '--code-block-bg', '--list-l1', '--list-l2', '--list-l3', '--hl-kw', '--hl-type', '--hl-fn', '--hl-str', '--hl-comment']
  check(
    '每个主题都覆盖了底色 / 强调 / 列表 / 代码高亮变量',
    themeBlocks.every((b) => coreVars.every((v) => b.body.includes(`${v}:`))),
    themeBlocks.filter((b) => !coreVars.every((v) => b.body.includes(`${v}:`))).map((b) => b.key).join(','),
  )
  check('主题都是浅色（主背景亮度足够）', themeBlocks.every((b) => {
    const m = /--bg:\s*#([0-9a-f]{6})/i.exec(b.body)
    if (!m) return false
    const n = parseInt(m[1], 16)
    const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
    return lum >= 230
  }), themeBlocks.map((b) => b.key).join(','))
  check('代码高亮颜色走 --hl-* 变量', /\.cm-hl-kw\s*\{[^}]*var\(--hl-kw\)/.test(css) && /\.cm-hl-comment\s*\{[^}]*var\(--hl-comment\)/.test(css))
  const typoraSrc = fs.readFileSync(path.join(root, 'src/editor/typora.js'), 'utf8')
  check('列表层级配色走 --list-l* 变量', typoraSrc.includes("var(--list-l2") && /\.md-body ul ul\s*\{[^}]*circle/.test(css))
  check('所见即所得列表按嵌套层级给类名', typoraSrc.includes('cm-wys-ordermark-${') && typoraSrc.includes('nestedListDepth') && typoraSrc.includes('new BulletWidget(level)'))
}

/* ------------------------------------------------------------------ */
/* 列表层级：Typora 风格符号 • / ◦ / ▪（四级起循环）                     */
/* ------------------------------------------------------------------ */
{
  equal('无序列表符号序列', widgets.BULLET_CHARS, ['•', '◦', '▪'])
  equal(
    '列表层级循环：1→1 2→2 3→3 4→1 5→2 6→3',
    [1, 2, 3, 4, 5, 6].map(widgets.bulletLevel),
    [1, 2, 3, 1, 2, 3],
  )
  equal('层级非法值夹到 1', [0, -3, NaN, 'x'].map(widgets.bulletLevel), [1, 1, 1, 1])
  const w1 = new widgets.BulletWidget(1)
  const w2 = new widgets.BulletWidget(2)
  const w3 = new widgets.BulletWidget(3)
  const w4 = new widgets.BulletWidget(4)
  check('BulletWidget 按层级记录符号层级且可比较', w1.level === 1 && w2.level === 2 && w3.level === 3 && w4.level === 1 && !w1.eq(w2) && w1.eq(w4))
}

/* ------------------------------------------------------------------ */
/* 代码块语法高亮                                                        */
/* ------------------------------------------------------------------ */
{
  equal(
    '识别常见语言别名',
    ['python', 'py', 'bash', 'sh', 'js', 'ts', 'json', 'yaml', 'c++', 'shell'].map(
      codeHighlight.resolveLang,
    ),
    ['python', 'python', 'bash', 'bash', 'javascript', 'typescript', 'json', 'yaml', 'cpp', 'bash'],
  )
  equal(
    '纯文本 / 未知语言 / 空串不高亮',
    [codeHighlight.resolveLang('text'), codeHighlight.resolveLang('nope-xyz'), codeHighlight.resolveLang('')],
    ['', '', ''],
  )

  const py = 'def add(a, b):\n    # 注释\n    return a + b if a > 0 else "zero"\n'
  const spans = codeHighlight.tokenizeCode(py, 'python')
  check('python 能切出 token', spans.length > 5, `spans=${spans.length}`)
  const bucketAt = (from) => spans.find((s) => s.from <= from && from < s.to)?.bucket || ''
  check('def 是关键字', bucketAt(py.indexOf('def')) === 'kw')
  check('return 是控制流关键字', ['kw', 'control'].includes(bucketAt(py.indexOf('return'))))
  check('注释整段是 comment', spans.some((s) => s.bucket === 'comment' && py.slice(s.from, s.to) === '# 注释'))
  check('字符串是 str', bucketAt(py.indexOf('"zero"')) === 'str')
  check('函数名是 fn', bucketAt(py.indexOf('add')) === 'fn')
  check('数字是 const', bucketAt(py.indexOf('0')) === 'const')
  check(
    'token 不重叠且不越界',
    spans.every((s, i) => s.to > s.from && s.to <= py.length && (i === 0 || spans[i - 1].to <= s.from)),
  )

  const sh = 'for f in *.md; do\n  echo "hi" # 尾注\ndone\n'
  const shSpans = codeHighlight.tokenizeCode(sh, 'bash')
  check('bash 的 for 是控制流关键字', shSpans.some((s) => ['kw', 'control'].includes(s.bucket) && sh.slice(s.from, s.to) === 'for'))
  check('bash 的注释能识别', shSpans.some((s) => s.bucket === 'comment' && sh.slice(s.from, s.to).includes('尾注')))
  equal('未知语言直接返回空', codeHighlight.tokenizeCode(sh, 'unknown-lang'), [])
  equal('空输入安全', codeHighlight.tokenizeCode('', 'python'), [])

  const html = codeHighlight.highlightToHtml('print("a<b>&")', 'python')
  check('highlightToHtml 转义尖括号与 &', html.includes('&lt;') && html.includes('&amp;') && !html.includes('<b>'), html)
  check('highlightToHtml 带 cm-hl 类名', html.includes('cm-hl-'), html)
  equal('无法识别的语言 highlightToHtml 返回空串', codeHighlight.highlightToHtml('x = 1', 'text'), '')

  // VS Code Light+ 风格调色桶：类名 type、控制流 control、变量 var、字面量 kw
  const cls = 'class VanillaRNN:\n    def forward(self, x):\n        return None if x else True\n'
  const clsSpans = codeHighlight.tokenizeCode(cls, 'python')
  const clsAt = (needle) => {
    const at = cls.indexOf(needle)
    return clsSpans.find((s) => s.from <= at && at < s.to)?.bucket || ''
  }
  check('class 是关键字、类名是 type 桶', clsAt('class') === 'kw' && clsAt('VanillaRNN') === 'type')
  check('def 是关键字、函数名是 fn 桶', clsAt('def') === 'kw' && clsAt('forward') === 'fn')
  check('return / if / else 走控制流桶', clsAt('return') === 'control' && clsAt('if') === 'control' && clsAt('else') === 'control')
  check('参数/变量走 var 桶', clsAt('self') === 'var' && clsAt('x)') === 'var')
  check('True / None 是关键字桶', clsAt('True') === 'kw' && clsAt('None') === 'kw')
  const numSpans = codeHighlight.tokenizeCode('x = 42\n', 'python')
  check('数字走 const 桶', numSpans.some((s) => s.bucket === 'const' && 'x = 42'.slice(s.from, s.to) === '42'))

  // Godot：GDScript 与 tscn
  equal('识别 Godot 语言别名', ['gd', 'gdscript', 'godot', 'tscn', 'tres'].map(codeHighlight.resolveLang), ['gdscript', 'gdscript', 'gdscript', 'tscn', 'tscn'])
  const gdSrc = 'extends Node2D\n\n@export var speed: float = 120.0\nconst MAX_HP := 100\n\nfunc _ready() -> void:\n\tif speed > 0:\n\t\tprint("hello")\n\t# 注释\n'
  const gdSpans = codeHighlight.tokenizeCode(gdSrc, 'gdscript')
  const gdAt = (needle) => {
    const at = gdSrc.indexOf(needle)
    return gdSpans.find((s) => s.from <= at && at < s.to)?.bucket || ''
  }
  check('gdscript 能切出 token', gdSpans.length > 8, `spans=${gdSpans.length}`)
  check('gdscript extends/var/const 是关键字', gdAt('extends') === 'kw' && gdAt('var') === 'kw' && gdAt('const') === 'kw')
  check('gdscript func 名走 fn 桶', gdAt('func') === 'kw' && gdAt('_ready') === 'fn')
  check('gdscript 类型走 type 桶', gdAt('float') === 'type' && gdAt('void') === 'type' && gdAt('Vector2') === '' && gdAt('speed') === '')
  check('gdscript if 走控制流桶', gdAt('if') === 'control')
  check('gdscript @export 走 meta 桶', gdAt('@export') === 'meta')
  check('gdscript print 是内置函数', gdAt('print') === 'builtin')
  check('gdscript 字符串与注释', gdAt('"hello"') === 'str' && gdAt('# 注释') === 'comment')
  check('gdscript 数字走 const 桶', gdSpans.some((s) => s.bucket === 'const' && gdSrc.slice(s.from, s.to) === '120.0'))

  const tscnSrc = '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://player.gd" id="1_ab"]\n\n[node name="Player" type="CharacterBody2D"]\nposition = Vector2(10, 20)\nvisible = true ; 注释\nscript = ExtResource("1_ab")\n'
  const tscnSpans = codeHighlight.tokenizeCode(tscnSrc, 'tscn')
  const tscnAt = (needle) => {
    const at = tscnSrc.indexOf(needle)
    return tscnSpans.find((s) => s.from <= at && at < s.to)?.bucket || ''
  }
  check('tscn 段落头走 kw 桶', tscnAt('[gd_scene') === 'kw' && tscnAt('[node') === 'kw')
  check('tscn 属性名走 attr 桶', tscnAt('load_steps') === 'attr' && tscnAt('position') === 'attr')
  check('tscn 字符串走 str 桶', tscnAt('"Player"') === 'str' && tscnAt('res://player.gd') === 'str')
  check('tscn 数字与布尔值', tscnAt('2') === 'const' && tscnAt('true') === 'kw')
  check('tscn 资源类型走 type 桶', tscnAt('Vector2') === 'type' && tscnAt('ExtResource') === 'type')
  check('tscn 分号注释走 comment 桶', tscnAt('; 注释') === 'comment')
  check('tscn 不残留非法 token 重叠', tscnSpans.every((s, i) => s.to > s.from && (i === 0 || tscnSpans[i - 1].to <= s.from)))
}

/* ------------------------------------------------------------------ */
/* 右键菜单编辑命令                                                     */
/* ------------------------------------------------------------------ */
{
  const stateWith = (doc, anchor = 0, head = anchor) =>
    EditorState.create({ doc, selection: { anchor, head } })
  const apply = (doc, anchor, head, spec) => {
    const state = stateWith(doc, anchor, head)
    const tr = state.update(spec)
    const sel = tr.state.selection.main
    return {
      doc: tr.state.doc.toString(),
      from: sel.from,
      to: sel.to,
      text: tr.state.doc.sliceString(sel.from, sel.to),
    }
  }

  // 右键选词
  equal('英文词范围', editorCommands.wordRangeInLine('hello world', 7), [6, 11])
  equal('点词尾也能选中整词', editorCommands.wordRangeInLine('hello world', 5), [0, 5])
  equal('中文词范围', editorCommands.wordRangeInLine('这是 Transformer 模型', 1), [0, 2])
  equal('英文词范围（中文句中）', editorCommands.wordRangeInLine('这是 Transformer 模型', 5), [3, 14])
  equal('标点/空白处不选词', editorCommands.wordRangeInLine('ab, cd', 3), null)

  const selState = stateWith('hello world', 0, 0)
  equal('右键在词上自动选词', editorCommands.contextSelectionSpec(selState, 8)?.selection, {
    anchor: 6,
    head: 11,
  })
  equal('已有选区包含点击位置时保持', editorCommands.contextSelectionSpec(stateWith('hello world', 6, 11), 8), null)
  equal('右键空白处放光标', editorCommands.contextSelectionSpec(stateWith('hello, world', 0, 0), 6)?.selection, {
    anchor: 6,
  })

  // 行内包裹 / 切换
  const r1 = apply('hello world', 6, 11, editorCommands.specToggleWrap(stateWith('hello world', 6, 11), '**', '**', '粗体'))
  equal('加粗包裹选区', r1.doc, 'hello **world**')
  equal('加粗后仍选中原词', r1.text, 'world')
  const r2 = apply(
    r1.doc,
    r1.from,
    r1.to,
    editorCommands.specToggleWrap(stateWith(r1.doc, r1.from, r1.to), '**', '**', '粗体'),
  )
  equal('再次加粗取消', r2.doc, 'hello world')
  equal(
    '选区带标记时去标记',
    apply('hello **world**', 6, 15, editorCommands.specToggleWrap(stateWith('hello **world**', 6, 15), '**', '**')).doc,
    'hello world',
  )
  const emptyBold = apply('', 0, 0, editorCommands.specToggleWrap(stateWith('', 0, 0), '**', '**', '粗体'))
  equal('空选区插入占位文字', emptyBold.doc, '**粗体**')
  equal('空选区选中占位文字', emptyBold.text, '粗体')
  equal('链接包裹选区', apply('abc', 0, 3, editorCommands.specLink(stateWith('abc', 0, 3))).doc, '[abc](url)')

  // 行级结构
  equal('引用', apply('a\nb', 0, 3, editorCommands.specLinePrefix(stateWith('a\nb', 0, 3), 'quote')).doc, '> a\n> b')
  equal(
    '取消引用',
    apply('> a\n> b', 0, 7, editorCommands.specLinePrefix(stateWith('> a\n> b', 0, 7), 'quote')).doc,
    'a\nb',
  )
  equal('无序列表', apply('a\nb', 0, 0, editorCommands.specLinePrefix(stateWith('a\nb', 0, 0), 'ul')).doc, '- a\nb')
  equal('有序列表编号', apply('a\nb', 0, 3, editorCommands.specLinePrefix(stateWith('a\nb', 0, 3), 'ol')).doc, '1. a\n2. b')
  equal('任务列表', apply('a', 0, 0, editorCommands.specLinePrefix(stateWith('a', 0, 0), 'task')).doc, '- [ ] a')
  equal(
    '取消任务列表',
    apply('- [ ] a', 0, 0, editorCommands.specLinePrefix(stateWith('- [ ] a', 0, 0), 'task')).doc,
    'a',
  )
  equal('无序列表切有序', apply('- a', 0, 0, editorCommands.specLinePrefix(stateWith('- a', 0, 0), 'ol')).doc, '1. a')
  equal('空行不被打上列表符号', apply('a\n\nb', 0, 4, editorCommands.specLinePrefix(stateWith('a\n\nb', 0, 4), 'ul')).doc, '- a\n\n- b')

  // 段落 / 标题
  equal('设为二级标题', apply('标题', 0, 0, editorCommands.specHeading(stateWith('标题', 0, 0), 2)).doc, '## 标题')
  equal('标题改回正文', apply('## 标题', 0, 0, editorCommands.specHeading(stateWith('## 标题', 0, 0), 0)).doc, '标题')
  equal('切换标题级别', apply('# 标题', 0, 0, editorCommands.specHeading(stateWith('# 标题', 0, 0), 3)).doc, '### 标题')

  const above = apply('第一行\n第二行', 7, 7, editorCommands.specParagraph(stateWith('第一行\n第二行', 7, 7), 'above'))
  equal('段落（上方）', above.doc, '第一行\n\n第二行')
  equal('段落（上方）光标在空行', above.from, 4)
  const below = apply('第一行\n第二行', 1, 1, editorCommands.specParagraph(stateWith('第一行\n第二行', 1, 1), 'below'))
  equal('段落（下方）', below.doc, '第一行\n\n第二行')
  equal('段落（下方）光标在空行', below.from, 4)

  // 块级插入
  const table = apply('你好', 0, 0, editorCommands.specTable(stateWith('你好', 0, 0)))
  check('插入表格骨架', table.doc.startsWith('你好\n\n| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |'), table.doc)
  equal('表格选中首个单元格', table.text, '列 1')

  const cb = apply('let x = 1', 0, 9, editorCommands.specCodeBlock(stateWith('let x = 1', 0, 9)))
  equal('代码块包裹选区', cb.doc, '```\nlet x = 1\n```')
  equal('代码块包裹后仍选中原文', cb.text, 'let x = 1')
  const cbEmpty = apply('abc', 3, 3, editorCommands.specCodeBlock(stateWith('abc', 3, 3)))
  check('空选区在下方插入代码块', cbEmpty.doc.includes('abc\n\n```\n\n```'), cbEmpty.doc)

  const mb = apply('x^2', 0, 3, editorCommands.specMathBlock(stateWith('x^2', 0, 3)))
  equal('公式块包裹选区', mb.doc, '$$\nx^2\n$$')
  const mbEmpty = apply('', 0, 0, editorCommands.specMathBlock(stateWith('', 0, 0)))
  equal('空选区插入公式块', mbEmpty.doc, '$$\n\n$$')
  equal('公式块光标落在中间空行', mbEmpty.from, 3)

  equal('水平分割线', apply('段落', 0, 0, editorCommands.specInsertBlock(stateWith('段落', 0, 0), '---')).doc, '段落\n\n---')
  equal('插入内容目录', apply('', 0, 0, editorCommands.specInsertBlock(stateWith('', 0, 0), '[TOC]')).doc, '[TOC]')

  const fm = apply('# Hello\n\n正文', 0, 0, editorCommands.specFrontmatter(stateWith('# Hello\n\n正文', 0, 0), '我的标题'))
  check('插入 Front Matter', fm.doc.startsWith('---\ntitle: 我的标题\n---\n\n# Hello'), fm.doc)
  equal('Front Matter 选中标题', fm.text, '我的标题')
  const fm2 = apply(
    '---\ntitle: A\n---\n正文',
    10,
    10,
    editorCommands.specFrontmatter(stateWith('---\ntitle: A\n---\n正文', 10, 10), 'B'),
  )
  equal('已有 Front Matter 时不重复插入', fm2.doc, '---\ntitle: A\n---\n正文')

  const fn = apply('文字', 0, 0, editorCommands.specFootnote(stateWith('文字', 0, 0)))
  check('脚注插入引用与定义', fn.doc.includes('[^1]文字') && fn.doc.includes('[^1]: 脚注内容'), fn.doc)
  const fn2 = apply(fn.doc, 0, 0, editorCommands.specFootnote(EditorState.create({ doc: fn.doc })))
  check('脚注编号递增', fn2.doc.includes('[^2]') && fn2.doc.includes('[^2]: 脚注内容'), fn2.doc)

  const lr = apply('阅读', 0, 2, editorCommands.specLinkRef(stateWith('阅读', 0, 2)))
  check('链接引用', lr.doc.includes('[阅读][1]') && lr.doc.includes('[1]: https://'), lr.doc)

  const img = apply('段落', 0, 0, editorCommands.specImage(stateWith('段落', 0, 0), { alt: '图', rel: 'assets/a.png' }))
  equal('插入图片', img.doc, '段落\n\n![图](assets/a.png)')
  const imgSpace = apply('', 0, 0, editorCommands.specImage(stateWith('', 0, 0), { alt: '图', rel: 'assets/a b.png' }))
  equal('带空格路径用尖括号包起来', imgSpace.doc, '![图](<assets/a b.png>)')
}

/* ------------------------------------------------------------------ */
/* 图片保存位置（shared/imageSave.mjs）与剪贴板图片提取（imagePaste）   */
/* ------------------------------------------------------------------ */
{
  const def = imageSave.normalizeImageSave(undefined)
  equal('图片保存默认配置', def, { mode: 'note-assets', subdir: 'images', customDir: '' })
  equal('未知模式回落默认', imageSave.normalizeImageSave({ mode: 'weird', subdir: 'x' }).mode, 'note-assets')
  equal('子目录清洗越级与反斜杠', imageSave.cleanRelDir('..\\foo/../bar/'), 'foo/bar')
  equal('子目录清洗非法字符', imageSave.cleanRelDir('a:b/c*d'), 'ab/cd')
  equal('空子目录回落 images', imageSave.normalizeImageSave({ mode: 'note-subdir', subdir: '...' }).subdir, 'images')

  const root = 'C:/vault'
  const notePath = 'C:/vault/docs/a.md'
  equal('默认存到笔记同目录 assets', imageSave.resolveImageDir({ mode: 'note-assets' }, { root, notePath }), 'C:/vault/docs/assets')
  equal('指定笔记同目录子文件夹', imageSave.resolveImageDir({ mode: 'note-subdir', subdir: 'images' }, { root, notePath }), 'C:/vault/docs/images')
  equal('笔记库根目录固定文件夹', imageSave.resolveImageDir({ mode: 'root-dir', subdir: 'assets/images' }, { root, notePath }), 'C:/vault/assets/images')
  equal('自定义绝对目录', imageSave.resolveImageDir({ mode: 'custom', customDir: 'D:/Pics\\' }, { root, notePath }), 'D:/Pics')
  equal('自定义相对路径不合法返回空', imageSave.resolveImageDir({ mode: 'custom', customDir: 'pics' }, { root, notePath }), '')
  equal('未打开笔记库时默认模式返回空', imageSave.resolveImageDir({ mode: 'note-assets' }, { root: '', notePath: '' }), '')

  equal('相对路径：同目录 assets', imageSave.relativeImagePath(notePath, 'C:/vault/docs/assets/a.png'), 'assets/a.png')
  equal('相对路径：上级目录', imageSave.relativeImagePath(notePath, 'C:/vault/assets/a.png'), '../assets/a.png')
  equal('相对路径：跨盘符退回绝对路径', imageSave.relativeImagePath(notePath, 'D:/Pics/a.png'), 'D:/Pics/a.png')
  equal('相对路径：根目录笔记', imageSave.relativeImagePath('C:/vault/a.md', 'C:/vault/images/a.png'), 'images/a.png')

  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  equal('识别 PNG 文件头', imageSave.detectImageExt(png), '.png')
  equal('识别 JPEG 文件头', imageSave.detectImageExt(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), '.jpg')
  equal('识别 GIF 文件头', imageSave.detectImageExt(new TextEncoder().encode('GIF89a...')), '.gif')
  equal('识别 WEBP 文件头', imageSave.detectImageExt(new TextEncoder().encode('RIFF1234WEBPVP8 ')), '.webp')
  equal('识别 BMP 文件头', imageSave.detectImageExt(new TextEncoder().encode('BM1234')), '.bmp')
  equal('识别 SVG 文本', imageSave.detectImageExt(new TextEncoder().encode('\n  <svg xmlns="http://www.w3.org/2000/svg">')), '.svg')
  equal('未知字节返回空', imageSave.detectImageExt(new Uint8Array([1, 2, 3, 4])), '')
  equal('MIME 兜底扩展名', imageSave.extForImage({ mime: 'image/png', bytes: new Uint8Array([9]) }), '.png')
  equal('文件名兜底扩展名', imageSave.extForImage({ name: 'photo.WEBP', bytes: new Uint8Array([9]) }), '.webp')
  equal('都没有扩展名按 png', imageSave.extForImage({ bytes: new Uint8Array([9]) }), '.png')

  equal('通用名 image 视为无名称', imageSave.sanitizeStem('image.png'), '')
  equal('保留有意义的文件名', imageSave.sanitizeStem('实验图 01.png'), '实验图 01')
  equal('无原始名用时间戳命名', imageSave.buildImageFileName({ name: '', ext: '.png', timestamp: '20261216-135001' }), 'image-20261216-135001.png')
  equal('通用名截图也改用时间戳', imageSave.buildImageFileName({ name: 'image.png', ext: '.png', timestamp: 't1' }), 'image-t1.png')
  equal('自定义名保留', imageSave.buildImageFileName({ name: 'demo.svg', ext: '.svg' }), 'demo.svg')
  equal('重名加序号', imageSave.buildImageFileName({ name: 'demo.gif', ext: '.gif', exists: (f) => f === 'demo.gif' }), 'demo-1.gif')
  equal('连号冲突继续递增', imageSave.buildImageFileName({ name: 'demo.gif', ext: '.gif', exists: (f) => f === 'demo.gif' || f === 'demo-1.gif' }), 'demo-2.gif')
  equal('目录说明文字', imageSave.imageDirHint({ mode: 'root-dir', subdir: 'assets/images' }), '笔记库根目录/assets/images/')

  /* ---------- 剪贴板图片提取 ---------- */
  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
  const fakeFile = {
    name: 'shot.png',
    type: 'image/png',
    arrayBuffer: async () => fakePng.buffer.slice(0),
  }
  check('图片 File 判断：MIME', imagePaste.looksLikeImageFile({ type: 'image/png' }))
  check('图片 File 判断：扩展名（type 为空）', imagePaste.looksLikeImageFile({ type: '', name: '截图.PNG' }))
  check('文本 File 不算图片', !imagePaste.looksLikeImageFile({ type: 'text/plain', name: 'a.png' }))

  const pickedFile = imagePaste.pickClipboardImage({
    items: [{ kind: 'string', type: 'text/plain' }, { kind: 'file', type: 'image/png', getAsFile: () => fakeFile }],
    getData: () => '',
  })
  check('从 items 提取图片文件', pickedFile?.kind === 'file' && pickedFile.file === fakeFile)
  equal(
    '普通文字粘贴不误判为图片',
    imagePaste.pickClipboardImage({
      items: [{ kind: 'string', type: 'text/plain' }],
      getData: (type) => (type === 'text/plain' ? 'hello' : ''),
    }),
    null,
  )
  const htmlDataUrl = 'data:image/png;base64,iVBORw0KGgo='
  const pickedHtml = imagePaste.pickClipboardImage({
    items: [],
    getData: (type) => {
      if (type === 'text/plain') return ''
      if (type === 'text/html') return `<p><img alt="截图" src="${htmlDataUrl}"></p>`
      return ''
    },
  })
  check('无文本时从 HTML data URL 提取图片', pickedHtml?.kind === 'html' && pickedHtml.src === htmlDataUrl && pickedHtml.alt === '截图')
  equal(
    'HTML 远程图片不当作剪贴板图片',
    imagePaste.pickClipboardImage({
      items: [],
      getData: (type) => (type === 'text/html' ? '<img src="https://example.com/a.png">' : ''),
    }),
    null,
  )
  equal(
    '带纯文本的富文本不抢默认粘贴',
    imagePaste.pickClipboardImage({
      items: [],
      getData: (type) => {
        if (type === 'text/plain') return '一段文字'
        if (type === 'text/html') return `<img src="${htmlDataUrl}">`
        return ''
      },
    }),
    null,
  )

  const decoded = imagePaste.decodeDataUrl('data:image/png;base64,iVBORw0KGgo=')
  equal('data URL base64 解码', [decoded.mime, Array.from(decoded.bytes.slice(0, 4))], ['image/png', [0x89, 0x50, 0x4e, 0x47]])
  const decodedSvg = imagePaste.decodeDataUrl('data:image/svg+xml,%3Csvg%3E%3C%2Fsvg%3E')
  equal('data URL URL 编码解码', [decodedSvg.mime, new TextDecoder().decode(decodedSvg.bytes)], ['image/svg+xml', '<svg></svg>'])
  equal('非法 data URL 返回 null', imagePaste.decodeDataUrl('not-a-data-url'), null)

  const filePayload = await imagePaste.clipboardImagePayload(pickedFile, pickedFile.file.arrayBuffer())
  check('图片文件载荷', filePayload?.bytes.length === 7 && filePayload.mime === 'image/png' && filePayload.name === 'shot.png')
  const htmlPayload = await imagePaste.clipboardImagePayload(pickedHtml)
  check('HTML 图片载荷', htmlPayload?.bytes.length === 8 && htmlPayload.mime === 'image/png' && htmlPayload.name === '截图')

  /* ---------- 右键「粘贴」：无文本时插入剪贴板图片 ---------- */
  const makeView = (doc, from, to) => {
    let state = EditorState.create({ doc, selection: { anchor: from, head: to ?? from } })
    return {
      get state() {
        return state
      },
      dispatch(spec) {
        state = state.update(typeof spec === 'function' ? spec(state) : spec).state
      },
      focus() {},
    }
  }
  const v1 = makeView('正文', 2)
  const r1 = await editorCommands.pasteIntoSelection(v1, { readText: async () => '粘贴' }, {
    getImage: async () => ({ rel: 'assets/x.png', name: 'x' }),
  })
  equal('右键粘贴有文字时仍粘文字', [r1, v1.state.doc.toString()], ['text', '正文粘贴'])
  const v2 = makeView('正文', 2)
  let imageAsked = 0
  const r2 = await editorCommands.pasteIntoSelection(v2, { readText: async () => '' }, {
    getImage: async () => {
      imageAsked++
      return { rel: 'assets/p.png', name: 'p' }
    },
  })
  check(
    '右键粘贴无文字时插入剪贴板图片',
    r2 === 'image' && imageAsked === 1 && v2.state.doc.toString().includes('![p](assets/p.png)'),
    v2.state.doc.toString(),
  )
  const v3 = makeView('正文', 2)
  const r3 = await editorCommands.pasteIntoSelection(v3, { readText: async () => '' }, { getImage: async () => null })
  equal('右键粘贴无文字无图片返回 false', [r3, v3.state.doc.toString()], [false, '正文'])
}


/* ------------------------------------------------------------------ */
/* PDF：批注坐标 / 写入 PDF 注解 / 同目录笔记 / AI 提示词               */
/* ------------------------------------------------------------------ */
{
  const q = pdfNotes.normalizeQuads([
    [0.1, 0.2, 0.5, 0.25],
    [0.5, 0.2, 0.1, 0.25],
    [0, 0, 0, 0],
    'x',
  ])
  check(
    'normalizeQuads 过滤非法并统一顺序',
    q.length === 2 && q[1][0] === 0.1 && q[1][2] === 0.5,
    JSON.stringify(q),
  )

  const pageRect = { left: 100, top: 50, width: 1000, height: 1000 }
  const quads = pdfNotes.rectsToQuads(
    [
      { left: 200, top: 150, right: 300, bottom: 170 },
      { left: 302, top: 151, right: 420, bottom: 170 },
      { left: 200, top: 200, right: 350, bottom: 220 },
      { left: 200, top: 150, right: 200.2, bottom: 170 },
    ],
    pageRect,
  )
  equal('rectsToQuads 同行合并为一条', quads.length, 2)
  check(
    'rectsToQuads 归一化数值',
    Math.abs(quads[0][0] - 0.1) < 1e-4 && Math.abs(quads[0][2] - 0.32) < 1e-4,
    JSON.stringify(quads),
  )
  const normalized = pdfNotes.normalizeAnnotation({
    page: 2,
    start: 3,
    end: 9,
    quote: 'abc',
    color: 'blue',
    quads,
  })
  check('normalizeAnnotation 保留 quads', normalized.quads.length === 2)

  equal('pdfNotePath 同目录同名 .md', pdfNotes.pdfNotePath('C:/lib/papers/attn.pdf'), 'C:/lib/papers/attn.md')
  equal(
    'pdfNotePath 反斜杠与多点文件名',
    pdfNotes.pdfNotePath('C://lib//papers//a.b.pdf'),
    'C://lib//papers//a.b.md',
  )
  const tpl = pdfNotes.buildPdfNoteTemplate({ title: '样例论文', pdfName: '样例论文.pdf' })
  check(
    'buildPdfNoteTemplate 带标题和 PDF 链接',
    tpl.includes('# 样例论文') && tpl.includes('[样例论文.pdf](<样例论文.pdf>)'),
  )

  const content = {
    items: [
      { str: 'Hello world', width: 110, transform: [10, 0, 0, 10, 72, 700] },
      { str: ' second line', width: 100, transform: [10, 0, 0, 10, 72, 680] },
    ],
  }
  const est = pdfNotes.quadsFromTextContent(content, { width: 595, height: 842 }, { start: 6, end: 18 })
  check(
    'quadsFromTextContent 跨项生成矩形',
    est.length >= 1 && est[0][0] > 0.1 && est[0][1] > 0 && est[0][1] < 1,
    JSON.stringify(est),
  )

  /* ---------- 写入 PDF 注解 ---------- */
  const { PDFDocument, PDFName, PDFDict, PDFString } = await import('pdf-lib')
  const base = await PDFDocument.create()
  base.addPage([595, 842])
  base.addPage([595, 842])
  const baseBytes = await base.save()
  const ann1 = {
    id: 'ann_test1',
    page: 1,
    color: 'yellow',
    quote: 'dominant sequence',
    note: '中文笔记：注意力机制',
    createdAt: 1700000000000,
    quads: [[0.1, 0.2, 0.6, 0.23]],
  }
  const ann2 = {
    id: 'ann_test2',
    page: 2,
    color: 'green',
    quote: 'encoder stack',
    note: '',
    createdAt: 1700000001000,
    quads: [[0.2, 0.3, 0.5, 0.33]],
  }
  const r1 = await pdfEmbed.embedPdfAnnotations(baseBytes, [ann1, ann2], { now: 1700000002000 })
  check(
    'embed 写入 2 条划线 + 1 个便签',
    r1.changed && r1.added === 2 && r1.removed === 0 && r1.skipped === 0,
    JSON.stringify({ ...r1, bytes: undefined }),
  )
  const loaded1 = await PDFDocument.load(r1.bytes)
  const p1Annots = loaded1.getPage(0).node.Annots()
  const p2Annots = loaded1.getPage(1).node.Annots()
  equal('第 1 页注解数（Highlight + Text 便签）', p1Annots.size(), 2)
  equal('第 2 页注解数（只有 Highlight）', p2Annots.size(), 1)
  const hl = loaded1.context.lookup(p1Annots.get(0))
  equal('Highlight 类型', hl.get(PDFName.of('Subtype')).toString(), '/Highlight')
  equal('Highlight NM 前缀', hl.get(PDFName.of('NM')).decodeText(), 'ainotes:ann_test1')
  equal('Highlight Contents 中文', hl.get(PDFName.of('Contents')).decodeText(), '中文笔记：注意力机制')
  const qp = hl.get(PDFName.of('QuadPoints'))
  check('QuadPoints 有 8 个数', qp.size() === 8)
  check(
    'QuadPoints 换算正确',
    Math.abs(qp.get(0).asNumber() - 59.5) < 0.1 && Math.abs(qp.get(1).asNumber() - 673.6) < 0.5,
    qp.toString(),
  )
  const sticky = loaded1.context.lookup(p1Annots.get(1))
  equal('Text 便签类型', sticky.get(PDFName.of('Subtype')).toString(), '/Text')
  equal('Text 便签内容', sticky.get(PDFName.of('Contents')).decodeText(), '中文笔记：注意力机制')

  const r2 = await pdfEmbed.embedPdfAnnotations(
    r1.bytes,
    [{ ...ann1, note: '更新后的笔记' }, ann2],
    { now: 1700000003000 },
  )
  check('重复写入幂等（先清旧再写新）', r2.removed === 3 && r2.added === 2, JSON.stringify({ ...r2, bytes: undefined }))
  const loaded2 = await PDFDocument.load(r2.bytes)
  equal('重复写入后第 1 页仍 2 条', loaded2.getPage(0).node.Annots().size(), 2)
  const hl2 = loaded2.context.lookup(loaded2.getPage(0).node.Annots().get(0))
  equal('笔记内容已更新', hl2.get(PDFName.of('Contents')).decodeText(), '更新后的笔记')

  const foreignDoc = await PDFDocument.load(r1.bytes)
  const fctx = foreignDoc.context
  const foreign = PDFDict.withContext(fctx)
  foreign.set(PDFName.of('Type'), PDFName.of('Annot'))
  foreign.set(PDFName.of('Subtype'), PDFName.of('Text'))
  foreign.set(PDFName.of('Rect'), fctx.obj([10, 10, 30, 30]))
  foreign.set(PDFName.of('NM'), PDFString.of('other-tool:1'))
  foreignDoc.getPage(0).node.addAnnot(fctx.register(foreign))
  const foreignBytes = await foreignDoc.save()
  const r3 = await pdfEmbed.embedPdfAnnotations(foreignBytes, [], { now: 1700000004000 })
  check('清空时删掉自有注解保留他人注解', r3.removed === 3 && r3.added === 0, JSON.stringify({ ...r3, bytes: undefined }))
  const loaded3 = await PDFDocument.load(r3.bytes)
  equal('清空后只剩他人注解', loaded3.getPage(0).node.Annots().size(), 1)
  equal(
    '他人注解未被改动',
    loaded3.context.lookup(loaded3.getPage(0).node.Annots().get(0)).get(PDFName.of('NM')).decodeText(),
    'other-tool:1',
  )
  check(
    '清空后 PDF 字节不再残留自有注解对象',
    !new TextDecoder('latin1').decode(r3.bytes).includes('ainotes:'),
  )

  const r4 = await pdfEmbed.embedPdfAnnotations(baseBytes, [])
  check('无批注无变化时不重写', r4.changed === false && r4.bytes === baseBytes)

  const r5 = await pdfEmbed.embedPdfAnnotations(baseBytes, [
    { ...ann1, quads: [] },
    { ...ann1, id: 'bad', page: 9 },
  ])
  check('缺坐标或页码越界跳过', r5.skipped === 2 && r5.added === 0 && r5.changed === false)

  const dateStr = pdfEmbed.pdfDateString(1700000000000)
  check(
    'pdfDateString 格式',
    dateStr.startsWith('D:') && dateStr.length === 23 && dateStr.includes("'"),
    dateStr,
  )
  check(
    '显示坐标→PDF 坐标（0° / 90°）',
    JSON.stringify([
      pdfEmbed.displayToPdfPoint(0.2, 0.3, 0),
      pdfEmbed.displayToPdfPoint(0.2, 0.3, 90),
    ]).replace(/\s/g, '') === '[[0.2,0.7],[0.3,0.2]]',
  )

  /* ---------- PDF AI 提示词 ---------- */
  const msgsExplain = pdfAi.buildPdfMessages({
    mode: 'explain',
    selection: 'attention is all you need',
    pageText: 'page text',
    pageNumber: 2,
    totalPages: 10,
    fileName: 'a.pdf',
  })
  check(
    'explain 消息带 system 与选中内容',
    msgsExplain[0].content.includes('解释用户选中的') &&
      msgsExplain[0].content.includes('第 2 页') &&
      msgsExplain[1].content.includes('attention is all you need') &&
      msgsExplain[1].content.includes('page text'),
  )
  const msgsTranslate = pdfAi.buildPdfMessages({ mode: 'translate', selection: 'hello', pageText: 'x' })
  check(
    'translate 提示翻译要求',
    msgsTranslate[0].content.includes('只输出译文') && msgsTranslate[1].content.includes('【选中的内容】'),
  )
  const msgsGuide = pdfAi.buildPdfMessages({
    mode: 'guide',
    selection: 'derivation',
    pageText: 'x',
    history: [
      { role: 'user', content: 'u1' },
      { role: 'assistant', content: 'a1' },
    ],
  })
  check(
    'guide 提示不直接给答案且一次只问一个问题',
    msgsGuide[0].content.includes('绝对不要直接给出完整答案') &&
      msgsGuide[0].content.includes('只提出第一个') &&
      msgsGuide.length === 4,
  )
  const longHistory = Array.from({ length: 12 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: `m${i}`,
  }))
  const msgsChat = pdfAi.buildPdfMessages({
    mode: 'chat',
    question: '为什么？',
    pageText: 'abc',
    history: longHistory,
  })
  equal('历史只保留最近 8 条 + system + 当前问题', msgsChat.length, 10)
  check('自由提问用用户问题', msgsChat[msgsChat.length - 1].content.includes('为什么？'))
  const clipped = pdfAi.clipPageText('a'.repeat(200) + 'TARGET' + 'b'.repeat(9000), 'TARGET', 1000)
  check(
    'clipPageText 截取选中附近窗口',
    clipped.length <= 1005 && clipped.includes('TARGET'),
    String(clipped.length),
  )
  check(
    '空选区时也生成占位',
    pdfAi.buildPdfMessages({ mode: 'chat', question: 'hi' })[1].content.includes('（没有选中文字）'),
  )
}

/* ------------------------------------------------------------------ */
/* 文件类型判定（P1：txt/代码可编辑、图片预览、HTML 预览、其他外部打开）    */
/* ------------------------------------------------------------------ */
{
  const ft = fileTypes
  equal('md 扩展名（含大写的 MD）', [ft.kindOfPath('a/b/笔记.md'), ft.kindOfPath('C:\\x\\NOTE.MDX')], ['md', 'md'])
  equal('pdf / 图片 / html 判定', [
    ft.kindOfPath('paper.pdf'),
    ft.kindOfPath('pics/图 1.PNG'),
    ft.kindOfPath('img/photo.jpeg'),
    ft.kindOfPath('icon.svg'),
    ft.kindOfPath('index.html'),
    ft.kindOfPath('old.htm'),
  ], ['pdf', 'image', 'image', 'image', 'html', 'html'])
  equal('代码 / 纯文本判定', [
    ft.kindOfPath('main.py'),
    ft.kindOfPath('data.json'),
    ft.kindOfPath('notes.txt'),
    ft.kindOfPath('run.sh'),
    ft.kindOfPath('style.css'),
    ft.kindOfPath('Makefile'),
    ft.kindOfPath('Dockerfile'),
  ], ['code', 'code', 'code', 'code', 'code', 'code', 'code'])
  equal('其他类型判定', [
    ft.kindOfPath('report.docx'),
    ft.kindOfPath('slides.pptx'),
    ft.kindOfPath('data.xlsx'),
    ft.kindOfPath('archive.zip'),
    ft.kindOfPath('binary.exe'),
  ], ['other', 'other', 'other', 'other', 'other'])
  equal('空路径', [ft.kindOfPath(''), ft.kindOfPath(null)], ['', ''])

  equal('编辑类型判定', [
    ft.isEditableKind('md'),
    ft.isEditableKind('code'),
    ft.isEditableKind('html'),
    ft.isEditableKind('image'),
    ft.isEditableKind('pdf'),
    ft.isEditableKind('other'),
  ], [true, true, true, false, false, false])

  equal('语言映射', [
    ft.languageOfPath('a.py'),
    ft.languageOfPath('b.JSON'),
    ft.languageOfPath('c.yaml'),
    ft.languageOfPath('d.ts'),
    ft.languageOfPath('e.cpp'),
    ft.languageOfPath('f.html'),
    ft.languageOfPath('notes.txt'),
    ft.languageOfPath('Makefile'),
  ], ['python', 'json', 'yaml', 'typescript', 'cpp', 'xml', '', 'makefile'])

  check(
    '语言名能被 highlight.js 识别（resolveLang 非空）',
    ['python', 'json', 'yaml', 'typescript', 'cpp', 'xml', 'javascript', 'bash', 'sql', 'makefile'].every(
      (lang) => codeHighlight.resolveLang(lang) !== '',
    ),
  )
  equal('Godot 文件判定与语言映射', [
    ft.kindOfPath('scripts/player.gd'),
    ft.kindOfPath('scenes/main.tscn'),
    ft.kindOfPath('res/item.tres'),
    ft.kindOfPath('project.godot'),
    ft.kindOfPath('icon.svg.import'),
    ft.kindOfPath('shaders/water.gdshader'),
    ft.languageOfPath('scripts/player.gd'),
    ft.languageOfPath('scenes/main.tscn'),
    ft.languageOfPath('res/item.tres'),
    ft.languageOfPath('project.godot'),
    ft.languageOfPath('icon.svg.import'),
    ft.languageOfPath('shaders/water.gdshader'),
  ], ['code', 'code', 'code', 'code', 'code', 'code', 'gdscript', 'tscn', 'tscn', 'ini', 'ini', 'gdscript'])
  equal('Godot 状态栏标签', [
    ft.kindLabelOfPath('scripts/player.gd'),
    ft.kindLabelOfPath('scenes/main.tscn'),
  ], ['GD · GDScript', 'TSCN · Godot 场景'])
  check(
    'Godot 语言名能被高亮识别',
    ['gdscript', 'tscn'].every((lang) => codeHighlight.resolveLang(lang) !== ''),
  )
  equal('extOfPath 大小写与无后缀', [ft.extOfPath('A/B.PDF'), ft.extOfPath('README')], ['.pdf', ''])
  equal('kindLabelOfPath', [
    ft.kindLabelOfPath('a.png'),
    ft.kindLabelOfPath('a.py'),
    ft.kindLabelOfPath('a.txt'),
    ft.kindLabelOfPath('a.docx'),
  ], ['PNG 图片', 'PY · python', '纯文本', 'DOCX 文件'])
}

/* ------------------------------------------------------------------ */
/* 页面缩放：档位、夹取、适合宽度（shared/zoom.mjs）                     */
/* ------------------------------------------------------------------ */
{
  const z = zoom
  equal('zoom 档位：放大一档', z.stepZoom(1, 1), 1.1)
  equal('zoom 档位：缩小一档', z.stepZoom(1, -1), 0.9)
  equal('zoom 档位：0.5 再小也夹在 0.5', z.stepZoom(0.5, -1), 0.5)
  equal('zoom 档位：3 再大也夹在 3', z.stepZoom(3, 1), 3)
  equal('zoom 档位：从 0.5 放大到 0.67', z.stepZoom(0.5, 1), 0.67)
  equal('clampZoom 过滤非法值', [z.clampZoom(0), z.clampZoom('abc'), z.clampZoom(99), z.clampZoom(0.1)], [1, 1, 3, 0.5])
  equal('fitZoom 内容比容器宽 → 缩小到铺满', z.fitZoom(800, 486), 0.61)
  equal('fitZoom 内容放得下 → 100%', z.fitZoom(300, 486), 1)
  equal('fitZoom 极宽内容夹到下限 0.5', z.fitZoom(10000, 486), 0.5)
  equal('fitZoom 非法尺寸 → 100%', z.fitZoom(0, 486), 1)
  equal('fitWidthZoom 内容比容器宽 → 缩小对齐', z.fitWidthZoom(800, 486), 0.61)
  equal('fitWidthZoom 内容比容器窄 → 放大对齐', z.fitWidthZoom(400, 600), 1.5)
  equal('fitWidthZoom 极窄内容夹到上限 3', z.fitWidthZoom(100, 600), 3)
  equal('fitWidthZoom 非法尺寸 → 100%', z.fitWidthZoom(0, 600), 1)
  equal('zoomPercent 显示', [z.zoomPercent(1), z.zoomPercent(0.67), z.zoomPercent(1.25)], ['100%', '67%', '125%'])
}

/* ------------------------------------------------------------------ */
/* AI 文件助手提示词与消息构造（src/ai/agent.js）                        */
/* ------------------------------------------------------------------ */
{
  const ap = agentPrompt
  const file = {
    path: 'C:/v/main.py',
    relPath: 'src/main.py',
    kind: 'code',
    kindLabel: 'PY · python',
    content: 'def add(a, b):\n    return a + b\n',
  }
  const msgs = ap.buildAgentMessages({
    question: '这个函数做什么？',
    selection: 'def add(a, b):',
    file,
    history: [
      { role: 'user', content: '上一问' },
      { role: 'assistant', content: '上一答' },
    ],
  })
  check('助手 system 标明身份与当前文件', msgs[0].content.includes('AI 文件助手') && msgs[0].content.includes('src/main.py'))
  check('助手 system 讲清工具与审批规则', msgs[0].content.includes('edit_file') && msgs[0].content.includes('用户确认'))
  equal('助手消息：system + 历史 2 + 本轮 1', msgs.length, 4)
  const userMsg = msgs[msgs.length - 1].content
  check('用户消息带当前文件内容', userMsg.includes('【当前文件内容】') && userMsg.includes('return a + b'))
  check('用户消息带选区与请求', userMsg.includes('【选中的内容】\ndef add(a, b):') && userMsg.includes('这个函数做什么'))
  const withMode = ap.buildAgentMessages({ question: '', mode: 'guide', selection: 'x', file })
  check('引导模式附加苏格拉底规则', withMode[0].content.includes('绝对不要直接给出完整答案'))
  const translated = ap.buildAgentMessages({ mode: 'translate', selection: 'x', file })
  check('翻译模式有默认问题', translated[translated.length - 1].content.includes('请翻译我选中的这段内容'))
  const rewrite = ap.buildAgentMessages({ mode: 'rewrite', selection: 'hello', file: { relPath: 'a.md', kind: 'md', kindLabel: 'Markdown', content: 'hello world' } })
  check('Markdown 润色模式要求用 edit_file 修改', rewrite[0].content.includes('润色') && rewrite[0].content.includes('edit_file'))
  const imageMsgs = ap.buildAgentMessages({ question: '图里有什么', file: { relPath: 'a.png', kind: 'image', kindLabel: 'PNG 图片', content: '' } })
  check('图片文件不塞内容且提示看不到像素', imageMsgs[0].content.includes('无法直接查看图像像素') && !imageMsgs[1].content.includes('【当前文件内容】'))
  const many = Array.from({ length: 14 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }))
  const trimmed = ap.buildAgentMessages({ question: 'q', file: { relPath: 'a.txt', kind: 'code', content: 'hi' }, history: many })
  equal('历史只保留最近 10 条', trimmed.length, 12)
  const clipped = ap.clipFileContext('a'.repeat(4000) + 'TARGET' + 'b'.repeat(9000), 'TARGET', 1000)
  check('clipFileContext 以选区为中心截取', clipped.truncated && clipped.text.includes('TARGET') && clipped.text.length <= 1002)
}

/* ------------------------------------------------------------------ */
/* Agent 工具集（electron/agentTools.js）：路径安全、读写、搜索、改名删除  */
/* ------------------------------------------------------------------ */
{
  const toolMod = require(path.join(root, 'electron', 'agentTools.js'))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainotes-agent-'))
  const rootDir = path.join(dir, 'vault')
  fs.mkdirSync(path.join(rootDir, 'notes'), { recursive: true })
  fs.mkdirSync(path.join(rootDir, 'node_modules'), { recursive: true })
  fs.writeFileSync(path.join(rootDir, 'main.py'), 'print("hello")\n', 'utf8')
  fs.writeFileSync(path.join(rootDir, 'notes', 'a.md'), 'alpha\nalpha\nbeta\n', 'utf8')
  fs.writeFileSync(path.join(rootDir, 'to-delete.txt'), 'bye\n', 'utf8')
  fs.writeFileSync(path.join(rootDir, '.secret'), 'hidden\n', 'utf8')
  fs.writeFileSync(path.join(rootDir, 'node_modules', 'pkg.js'), 'x\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'outside.txt'), 'outside\n', 'utf8')

  const trashed = []
  const ctx = { root: rootDir, trash: async (target) => { trashed.push(target) } }

  check('resolveInRoot 允许库内相对路径', toolMod.resolveInRoot(rootDir, 'notes/a.md').rel === 'notes/a.md')
  let outsideErr = ''
  try { toolMod.resolveInRoot(rootDir, '../outside.txt') } catch (e) { outsideErr = e.message }
  check('resolveInRoot 拒绝 .. 越界', outsideErr.includes('超出笔记库范围'), outsideErr)
  let absErr = ''
  try { toolMod.resolveInRoot(rootDir, path.join(dir, 'outside.txt')) } catch (e) { absErr = e.message }
  check('resolveInRoot 拒绝库外绝对路径', absErr.includes('超出笔记库范围'), absErr)
  let hiddenErr = ''
  try { toolMod.resolveInRoot(rootDir, '.ainotes/pdf/x.json') } catch (e) { hiddenErr = e.message }
  check('resolveInRoot 拒绝 .ainotes', hiddenErr.includes('.ainotes'), hiddenErr)

  equal('读类工具不需要审批，写类需要', [
    toolMod.specOf('read_file').mutates,
    toolMod.specOf('list_files').mutates,
    toolMod.specOf('search_text').mutates,
    toolMod.specOf('write_file').mutates,
    toolMod.specOf('edit_file').mutates,
    toolMod.specOf('rename_path').mutates,
    toolMod.specOf('delete_path').mutates,
    toolMod.specOf('create_folder').mutates,
  ], [false, false, false, true, true, true, true, true])

  const list = await toolMod.runTool('list_files', { dir: '.' }, ctx)
  check('list_files 列出文件、跳过隐藏与 node_modules', list.ok && list.content.includes('main.py') && list.content.includes('notes/') && !list.content.includes('.secret') && !list.content.includes('node_modules'), list.content)
  const listSub = await toolMod.runTool('list_files', { dir: 'notes', recursive: true }, ctx)
  check('list_files 子目录', listSub.ok && listSub.content.includes('notes/a.md'), listSub.content)

  const read = await toolMod.runTool('read_file', { path: 'main.py' }, ctx)
  check('read_file 返回文本与行数', read.ok && read.content.includes('print("hello")') && read.content.includes('共 2 行'), read.content)
  const readRange = await toolMod.runTool('read_file', { path: 'notes/a.md', start_line: 3, end_line: 4 }, ctx)
  check('read_file 支持行范围', readRange.ok && readRange.content.includes('第 3–4 行') && readRange.content.includes('beta') && !readRange.content.includes('alpha'), readRange.content)
  const readMissing = await toolMod.runTool('read_file', { path: 'nope.md' }, ctx)
  check('read_file 不存在给错误文本而不抛异常', !readMissing.ok && readMissing.content.includes('文件不存在'))

  const search = await toolMod.runTool('search_text', { query: 'HELLO' }, ctx)
  check('search_text 不区分大小写并带行号', search.ok && search.content.includes('main.py:1:') && search.content.includes('print("hello")'), search.content)
  const searchDir = await toolMod.runTool('search_text', { query: 'alpha', dir: 'notes' }, ctx)
  check('search_text 限定目录', searchDir.ok && searchDir.content.includes('notes/a.md:1:') && searchDir.content.includes('notes/a.md:2:'))
  const searchNone = await toolMod.runTool('search_text', { query: 'zzz-not-found' }, ctx)
  check('search_text 无匹配', searchNone.ok && searchNone.content.includes('没有找到'))

  const write = await toolMod.runTool('write_file', { path: 'sub/new.md', content: '# 新文件\n正文\n' }, ctx)
  check('write_file 自动建目录并标记 mutated', write.ok && write.meta.mutated && fs.readFileSync(path.join(rootDir, 'sub', 'new.md'), 'utf8').includes('正文'), write.content)
  const append = await toolMod.runTool('write_file', { path: 'sub/new.md', content: '追加行\n', mode: 'append' }, ctx)
  check('write_file 追加模式', append.ok && fs.readFileSync(path.join(rootDir, 'sub', 'new.md'), 'utf8').endsWith('正文\n追加行\n'))
  const writeOutside = await toolMod.runTool('write_file', { path: '../evil.md', content: 'x' }, ctx)
  check('write_file 拒绝越界写', !writeOutside.ok && !fs.existsSync(path.join(dir, 'evil.md')))

  const editNo = await toolMod.runTool('edit_file', { path: 'notes/a.md', old_string: 'gamma', new_string: 'x' }, ctx)
  check('edit_file 找不到原文报错', !editNo.ok && editNo.content.includes('未找到要替换的文本'))
  const editAmbig = await toolMod.runTool('edit_file', { path: 'notes/a.md', old_string: 'alpha', new_string: 'ALPHA' }, ctx)
  check('edit_file 多处匹配且未 replace_all 报错', !editAmbig.ok && editAmbig.content.includes('2 处'))
  const editAll = await toolMod.runTool('edit_file', { path: 'notes/a.md', old_string: 'alpha', new_string: 'ALPHA', replace_all: true }, ctx)
  check('edit_file replace_all 替换全部', editAll.ok && editAll.meta.replaced === 2 && fs.readFileSync(path.join(rootDir, 'notes', 'a.md'), 'utf8') === 'ALPHA\nALPHA\nbeta\n')
  const editOne = await toolMod.runTool('edit_file', { path: 'main.py', old_string: 'print("hello")', new_string: 'print("hello", $&)' }, ctx)
  check('edit_file 新文本里的 $ 不当替换模板', editOne.ok && fs.readFileSync(path.join(rootDir, 'main.py'), 'utf8').includes('print("hello", $&)'), fs.readFileSync(path.join(rootDir, 'main.py'), 'utf8'))
  const editBad = await toolMod.runTool('edit_file', { path: 'main.py', old_string: 'x', new_string: 'y' }, ctx)
  check('edit_file 原文已变后报错', !editBad.ok)

  const mkdir = await toolMod.runTool('create_folder', { path: 'archive/2026' }, ctx)
  check('create_folder 递归创建', mkdir.ok && mkdir.meta.mutated && fs.statSync(path.join(rootDir, 'archive', '2026')).isDirectory())
  const renamed = await toolMod.runTool('rename_path', { from: 'main.py', to: 'archive/main-old.py' }, ctx)
  check('rename_path 移动到新目录', renamed.ok && renamed.meta.mutated && fs.existsSync(path.join(rootDir, 'archive', 'main-old.py')) && !fs.existsSync(path.join(rootDir, 'main.py')))
  const renameDup = await toolMod.runTool('rename_path', { from: 'archive/main-old.py', to: 'to-delete.txt' }, ctx)
  check('rename_path 目标存在时报错', !renameDup.ok && renameDup.content.includes('目标已存在'))

  const del = await toolMod.runTool('delete_path', { path: 'to-delete.txt' }, ctx)
  check('delete_path 走注入的 trash', del.ok && del.meta.mutated && trashed.length === 1 && trashed[0].endsWith('to-delete.txt'))
  const open = await toolMod.runTool('open_file', { path: 'notes/a.md' }, ctx)
  check('open_file 返回 openPath', open.ok && open.meta.openPath === path.join(rootDir, 'notes', 'a.md'))
  const unknown = await toolMod.runTool('drop_database', {}, ctx)
  check('未知工具返回错误', !unknown.ok && unknown.content.includes('未知工具'))
  const badArgs = await toolMod.runTool('read_file', '{not json', ctx)
  check('非法 JSON 参数返回错误', !badArgs.ok && badArgs.content.includes('JSON'))

  const openaiTools = toolMod.toOpenAITools()
  check(
    'toOpenAITools 输出 9 个带 schema 的工具',
    openaiTools.length === 9 && openaiTools.every((t) => t.type === 'function' && t.function.name && t.function.parameters?.type === 'object'),
    String(openaiTools.length),
  )
  check('summarizeTool 给审批卡片用的人话', toolMod.summarizeTool('write_file', { path: 'a.md', content: '1\n2' }).includes('a.md') && toolMod.summarizeTool('edit_file', { path: 'a.py', old_string: 'x', new_string: 'y' }).includes('a.py'))

  /* Agent 循环：对本地假服务跑「工具调用 → 工具结果 → 最终回答」与审批拒绝 */
  const agentMod = require(path.join(root, 'electron', 'agent.js'))
  const loopRoot = path.join(dir, 'loop-vault')
  fs.mkdirSync(loopRoot, { recursive: true })
  let phase = 0
  const loopServer = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      const parsed = JSON.parse(body)
      const hasToolMsg = (parsed.messages || []).some((m) => m.role === 'tool')
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      if (!hasToolMsg) {
        phase++
        res.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: `call_${phase}`, type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'loop.md', content: 'loop-ok' }) } },
                  ],
                },
              },
            ],
          })}\n\n`,
        )
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\n`)
      } else {
        const toolMsg = (parsed.messages || []).filter((m) => m.role === 'tool').pop()
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `done:${String(toolMsg.content).slice(0, 20)}` } }] })}\n\n`)
      }
      const stepUsage = hasToolMsg
        ? { prompt_tokens: 150, completion_tokens: 30, total_tokens: 180 }
        : { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
      res.write(`data: ${JSON.stringify({ choices: [], usage: stepUsage })}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  await new Promise((resolve) => loopServer.listen(0, '127.0.0.1', resolve))
  const loopBase = `http://127.0.0.1:${loopServer.address().port}`

  const events = []
  const run1 = await agentMod.runAgent({
    baseUrl: loopBase,
    apiKey: '',
    model: 'mock',
    messages: [{ role: 'user', content: 'write it' }],
    signal: new AbortController().signal,
    autoApprove: true,
    root: loopRoot,
    trash: async () => {},
    emit: (ev) => events.push(ev),
    requestApproval: async () => true,
  })
  check('Agent 循环自动允许写操作并完成', run1.ok && fs.readFileSync(path.join(loopRoot, 'loop.md'), 'utf8') === 'loop-ok', run1.error || JSON.stringify(events))
  check(
    'Agent 事件流：tool-start + tool-result + text-delta',
    events.some((e) => e.type === 'tool-start' && e.name === 'write_file' && e.needsApproval === false) &&
      events.some((e) => e.type === 'tool-result' && e.ok && e.mutated && e.paths.length === 1) &&
      events.filter((e) => e.type === 'text-delta').map((e) => e.delta).join('').startsWith('done:'),
    JSON.stringify(events.map((e) => e.type)),
  )

  const events2 = []
  let askedApproval = 0
  const run2 = await agentMod.runAgent({
    baseUrl: loopBase,
    apiKey: '',
    model: 'mock',
    messages: [{ role: 'user', content: 'write it' }],
    signal: new AbortController().signal,
    autoApprove: false,
    root: loopRoot,
    trash: async () => {},
    emit: (ev) => events2.push(ev),
    requestApproval: async () => { askedApproval++; return false },
  })
  const deniedResult = events2.find((e) => e.type === 'tool-result')
  check('Agent 审批拒绝：不执行工具、事件标记 denied', run2.ok && askedApproval === 1 && deniedResult && deniedResult.denied === true && deniedResult.ok === false, JSON.stringify(events2.map((e) => e.type)))
  check('Agent 事件流：tool-start 标记需要审批 + approval-request', events2.some((e) => e.type === 'tool-start' && e.needsApproval === true) && events2.some((e) => e.type === 'approval-request' && e.approvalId && e.summary.includes('loop.md')))
  check('Agent 多步调用累加 token 用量', run1.usage && run1.usage.promptTokens === 250 && run1.usage.completionTokens === 50 && run1.usage.totalTokens === 300, JSON.stringify(run1.usage))
  const usageEvents = events.filter((e) => e.type === 'usage')
  check('Agent 每步结束发出 usage 事件', usageEvents.length === 2 && usageEvents[1].usage.totalTokens === 300, JSON.stringify(usageEvents))
  check('Agent 审批拒绝后也返回已消耗的 usage', run2.usage && run2.usage.totalTokens > 0, JSON.stringify(run2.usage))

  loopServer.close()
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
}

/* ------------------------------------------------------------------ */
/* 会话历史：标题推导、持久化清理、历史推导、读盘清洗                     */
/* ------------------------------------------------------------------ */
{
  const rec = sessions.newSessionRecord({ workspaceRoot: 'C:\\lib', filePath: 'C:\\lib\\a.md', kind: 'agent' })
  check(
    'newSessionRecord 生成会话记录',
    rec.id.startsWith('s_') && rec.relPath === 'a.md' && rec.kind === 'agent' && rec.messages.length === 0 && rec.followMode === 'chat',
    JSON.stringify(rec),
  )
  equal(
    'deriveTitle 取第一条用户消息并压缩空白',
    sessions.deriveTitle(
      [
        { role: 'assistant', blocks: [{ type: 'text', text: 'hi' }] },
        { role: 'user', content: '  解释  一下\n这段  ' },
      ],
      'C:\\lib\\a.md',
    ),
    '解释 一下 这段',
  )
  equal('deriveTitle 超长截断', sessions.deriveTitle([{ role: 'user', content: 'x'.repeat(50) }], 'a.md'), `${'x'.repeat(34)}…`)
  equal('deriveTitle 无消息退回文件名', sessions.deriveTitle([], 'C:\\lib\\note.md'), 'note.md')

  const saved = sessions.serializeMessages(
    [
      { id: 'u1', role: 'user', label: '提问', content: '你好' },
      {
        id: 'a1',
        role: 'assistant',
        streaming: true,
        blocks: [
          { type: 'text', text: '好的' },
          { type: 'tool', callId: 'c1', name: 'write_file', label: '写入', args: { path: 'a.md' }, summary: 'a.md', mutates: true, status: 'pending', approvalId: 'ap1', output: '' },
        ],
        usage: { totalTokens: 10 },
      },
      { id: 'a2', role: 'assistant', streaming: true, blocks: [] },
    ],
    'agent',
  )
  equal('serializeMessages 过滤空回复与流式态', saved.length, 2)
  check(
    'serializeMessages 清理审批字段并把未完成工具标为失败',
    !('approvalId' in saved[1].blocks[1]) && saved[1].blocks[1].status === 'error' && saved[1].blocks[0].text === '好的' && saved[1].usage.totalTokens === 10 && !('streaming' in saved[1]),
    JSON.stringify(saved),
  )
  const pdfSaved = sessions.serializeMessages(
    [
      { role: 'user', label: '解释', content: '原文' },
      { role: 'assistant', content: '', streaming: true },
      { role: 'assistant', content: '答案', usage: { totalTokens: 5 } },
    ],
    'pdf',
  )
  check('serializeMessages PDF 过滤空回复并保留用量', pdfSaved.length === 2 && pdfSaved[1].content === '答案' && pdfSaved[1].usage.totalTokens === 5, JSON.stringify(pdfSaved))

  const hist = sessions.historyFromMessages(
    [
      { role: 'user', content: '问' },
      { role: 'assistant', blocks: [{ type: 'text', text: '答1' }, { type: 'tool', name: 'list_files' }, { type: 'text', text: '答2' }] },
      { role: 'assistant', blocks: [] },
    ],
    'agent',
  )
  equal('historyFromMessages 只取文字块', hist, [{ role: 'user', content: '问' }, { role: 'assistant', content: '答1\n答2' }])
  equal(
    'historyFromMessages PDF 用 content',
    sessions.historyFromMessages([{ role: 'user', content: '问' }, { role: 'assistant', content: '答' }], 'pdf'),
    [{ role: 'user', content: '问' }, { role: 'assistant', content: '答' }],
  )

  const clean = sessions.sanitizeSessions([
    { id: 's1', filePath: 'C:\\lib\\a.md', workspaceRoot: 'C:\\lib', kind: 'agent', messages: [{ role: 'user', content: '旧会话' }], updatedAt: 5 },
    { foo: 1 },
    null,
    { id: 's2', filePath: 'C:\\lib\\b.md', kind: 'pdf', title: '自定义', messages: [] },
  ])
  const byId = Object.fromEntries(clean.map((item) => [item.id, item]))
  check(
    'sanitizeSessions 过滤坏记录并补标题/相对路径',
    clean.length === 2 && byId.s1.title === '旧会话' && byId.s1.relPath === 'a.md' && byId.s2.title === '自定义' && byId.s2.kind === 'pdf',
    JSON.stringify(clean),
  )
  equal('sanitizeSessions 非数组返回空', sessions.sanitizeSessions(null), [])
  equal('model 识别 DeepSeek', model.detectModelProvider('DeepSeek-V4.1-Flash', 'https://api.deepseek.com'), 'deepseek')
  equal('model 识别 OpenAI', model.detectModelProvider('gpt-4o-mini', ''), 'openai')
  equal('model 识别 Claude', model.detectModelProvider('claude-3-7-sonnet', ''), 'claude')
  equal('model 识别 Gemini', model.detectModelProvider('gemini-2.5-pro', ''), 'gemini')
  equal('model 按接口地址识别通义', model.detectModelProvider('my-model', 'https://dashscope.aliyuncs.com/v1'), 'qwen')
  equal('model 认不出时退回通用图标', model.detectModelProvider('local-llama', 'http://127.0.0.1:11434'), 'generic')

  /* 内嵌浏览器：地址归一化、页面标识、网页 AI 提示词、网页会话 */
  equal('web.normalizeUrl 域名补 https', web.normalizeUrl('example.com/a?b=1'), 'https://example.com/a?b=1')
  equal('web.normalizeUrl 已带协议原样', web.normalizeUrl('https://example.com/x'), 'https://example.com/x')
  equal('web.normalizeUrl localhost 补 http', web.normalizeUrl('localhost:3000/test'), 'http://localhost:3000/test')
  equal('web.normalizeUrl IP 补 http', web.normalizeUrl('127.0.0.1:8080'), 'http://127.0.0.1:8080')
  check(
    'web.normalizeUrl 搜索词走百度',
    web.normalizeUrl('深度学习 教程').startsWith('https://www.baidu.com/s?wd=') &&
      web.normalizeUrl('深度学习 教程').includes(encodeURIComponent('深度学习 教程')),
  )
  equal('web.normalizeUrl 非域名走搜索', web.normalizeUrl('hello', 'bing'), 'https://www.bing.com/search?q=hello')
  equal('web.normalizeUrl 空串返回空', web.normalizeUrl('   '), '')
  equal('web.displayUrl 去协议', web.displayUrl('https://www.example.com/a?x=1#h'), 'www.example.com/a?x=1#h')
  equal('web.hostOf 去 www', web.hostOf('https://www.bilibili.com/video/1'), 'bilibili.com')
  equal('web.pageKey 忽略 hash 与末尾斜杠', web.pageKey('https://Example.com/a/#x'), web.pageKey('https://example.com/a'))
  equal('web.pageKey 保留 query', web.pageKey('https://example.com/a?q=1'), 'https://example.com/a?q=1')
  check('web.isWebUrl 只认 http/https', web.isWebUrl('https://a.com') && !web.isWebUrl('file:///a') && !web.isWebUrl('about:blank'))
  const clipped = web.clipWebText(`${'a'.repeat(2000)}NEEDLE${'b'.repeat(8000)}`, 'NEEDLE', 600)
  check('web.clipWebText 围绕选区截取', clipped.includes('NEEDLE') && clipped.startsWith('…') && clipped.length <= 602, String(clipped.length))
  const wm = web.buildWebMessages({
    mode: 'explain',
    selection: '自注意力机制',
    pageText: 'Transformer 的核心是自注意力机制。',
    pageUrl: 'https://example.com/p',
    pageTitle: '示例文章',
    history: [{ role: 'user', content: '上一问' }, { role: 'assistant', content: '上一答' }],
  })
  check(
    'web.buildWebMessages 带系统提示、历史、网页信息与选区',
    wm.length === 4 &&
      wm[0].role === 'system' &&
      wm[0].content.includes('示例文章') &&
      wm[0].content.includes('https://example.com/p') &&
      wm[0].content.includes('解释用户') &&
      wm[1].content === '上一问' &&
      wm[2].content === '上一答' &&
      wm[3].content.includes('【网页正文节选】') &&
      wm[3].content.includes('自注意力机制') &&
      wm[3].content.includes('【选中的内容】'),
    JSON.stringify(wm).slice(0, 300),
  )
  const wmSum = web.buildWebMessages({ mode: 'summarize', pageText: '正文', pageUrl: 'https://a.com', pageTitle: 'A' })
  check('web.buildWebMessages 总结本页不需要选区', wmSum[0].content.includes('总结当前网页') && wmSum[1].content.includes('请总结这个网页的主要内容'))
  const wmChat = web.buildWebMessages({ mode: 'chat', question: '这篇讲了什么', pageText: '', pageUrl: 'https://a.com', pageTitle: 'A', history: new Array(12).fill({ role: 'user', content: 'x' }) })
  check('web.buildWebMessages 历史只带最近 8 条', wmChat.length === 10 && wmChat[0].role === 'system' && wmChat[9].content.includes('这篇讲了什么'))
  equal('web.webUserLabel 动作标签', web.webUserLabel('translate', '', 'Hello world'), '翻译：Hello world')
  equal('web.webUserLabel 总结本页', web.webUserLabel('summarize', '', 'x'), '总结本页')

  const webRec = sessions.newSessionRecord({ filePath: 'https://example.com/a', kind: 'web', url: 'https://example.com/a', pageTitle: '示例页', relPath: 'example.com/a' })
  check('newSessionRecord 支持网页会话', webRec.kind === 'web' && webRec.url === 'https://example.com/a' && webRec.pageTitle === '示例页' && webRec.relPath === 'example.com/a', JSON.stringify(webRec))
  const webSaved = sessions.serializeMessages(
    [
      { role: 'user', label: '解释', content: '选中文字' },
      { role: 'assistant', content: '答案', usage: { totalTokens: 7 } },
      { role: 'assistant', content: '', streaming: true },
    ],
    'web',
  )
  check('serializeMessages 网页会话保留正文与用量', webSaved.length === 2 && webSaved[1].content === '答案' && webSaved[1].usage.totalTokens === 7, JSON.stringify(webSaved))
  const webClean = sessions.sanitizeSessions([
    { id: 'w1', filePath: 'https://example.com/a', url: 'https://example.com/a', pageTitle: '示例页', kind: 'web', messages: [], updatedAt: 9 },
  ])
  check(
    'sanitizeSessions 保留网页会话字段并退回页面标题',
    webClean.length === 1 && webClean[0].kind === 'web' && webClean[0].url === 'https://example.com/a' && webClean[0].pageTitle === '示例页' && webClean[0].title === '示例页',
    JSON.stringify(webClean),
  )
}

/* ------------------------------------------------------------------ */
/* dsh（DeepSeek Harness）事件映射与提示词                              */
/* ------------------------------------------------------------------ */
{
  const w = dshEvents.toolMeta('write', { file_path: 'notes/a.md', content: 'x' })
  check('dsh toolMeta 写文件', w.label === '写入文件' && w.mutates === true && w.summary === 'notes/a.md', JSON.stringify(w))
  const r = dshEvents.toolMeta('read', { file_path: 'a.md' })
  check('dsh toolMeta 读文件', r.label === '读取文件' && r.mutates === false && r.summary === 'a.md', JSON.stringify(r))
  const ws = dshEvents.toolMeta('web_search', { queries: ['deepseek', 'harness'] })
  check('dsh toolMeta 联网搜索', ws.label === '联网搜索' && ws.summary === 'deepseek / harness', JSON.stringify(ws))
  const patch = dshEvents.toolMeta('apply_patch', { input: '*** Begin Patch\n*** Update File: a.md\n@@\n*** Add File: b/c.md\n+x\n*** End Patch' })
  check('dsh toolMeta 补丁路径', patch.mutates === true && patch.summary === 'a.md, b/c.md', JSON.stringify(patch))
  const unknown = dshEvents.toolMeta('whatever', { a: 1 })
  check('dsh toolMeta 未知工具', unknown.label === 'whatever' && unknown.mutates === false, JSON.stringify(unknown))
  equal('dsh parseArgs 非法 JSON 回退空对象', dshEvents.parseArgs('{bad'), {})
  equal('dsh parseArgs 对象原样返回', dshEvents.parseArgs({ x: 1 }), { x: 1 })
  equal('dsh extractText 只取 text 块', dshEvents.extractText([{ type: 'reasoning', text: 'r' }, { type: 'text', text: 'a' }, { type: 'text', text: 'b' }]), 'a\nb')
  const u = dshEvents.usageFromDsh({ inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 10, totalTokens: 160 })
  check('dsh usage 映射（输入含缓存读写）', u.promptTokens === 140 && u.completionTokens === 20 && u.cachedTokens === 30 && u.totalTokens === 160 && u.cacheHitRate === 21.4, JSON.stringify(u))
  equal('dsh turnErrorText 正常结束为空', dshEvents.turnErrorText({ kind: 'completed' }), '')
  equal('dsh turnErrorText 错误原因', dshEvents.turnErrorText({ kind: 'error', error: { message: 'boom' } }), 'boom')
  equal('dsh turnErrorText 取消', dshEvents.turnErrorText({ kind: 'aborted' }), '已取消')
  equal('dsh approvalSummary 翻译沙箱升级原因', dshEvents.approvalSummary('escalate sandbox to workspace-write: 用户要求创建文件', 'write'), '请求写入笔记库：用户要求创建文件')
  equal('dsh approvalSummary 空原因兜底', dshEvents.approvalSummary('', 'write'), 'AI 请求执行需要确认的操作')
  equal('dsh mutatedPaths write', dshEvents.mutatedPaths('write', { file_path: 'a.md' }), ['a.md'])
  equal('dsh mutatedPaths edit', dshEvents.mutatedPaths('edit', { file_path: 'b.md' }), ['b.md'])
  equal('dsh mutatedPaths apply_patch', dshEvents.mutatedPaths('apply_patch', { input: '*** Begin Patch\n*** Delete File: c.md\n*** End Patch' }), ['c.md'])
  equal('dsh mutatedPaths read 为空', dshEvents.mutatedPaths('read', { file_path: 'a.md' }), [])
  const transcript = dshEvents.historyTranscript([
    { role: 'system', content: 'sys' },
    { role: 'user', content: '第一问' },
    { role: 'assistant', content: '第一答' },
    { role: 'user', content: '当前问题' },
  ])
  check('dsh historyTranscript 跳过 system 与当前问题', transcript.includes('用户：第一问') && transcript.includes('助手：第一答') && !transcript.includes('sys') && !transcript.includes('当前问题'), transcript)
  equal('dsh historyTranscript 没有历史返回空串', dshEvents.historyTranscript([{ role: 'system', content: 's' }, { role: 'user', content: 'q' }]), '')

  const p = agentPrompt.buildDshPrompt({
    question: '这是什么意思',
    mode: 'explain',
    selection: '选中的句子',
    file: { relPath: 'notes/a.md', kindLabel: 'Markdown' },
  })
  check('buildDshPrompt 带文件与选区', p.includes('【当前文件】notes/a.md（Markdown）') && p.includes('【选中的内容】\n选中的句子') && p.includes('【用户请求】\n这是什么意思'), p)
  check('buildDshPrompt 带快捷动作的补充要求', p.includes('【补充要求】') && p.includes('解释用户选中的这段内容'), p)
  const p2 = agentPrompt.buildDshPrompt({ mode: 'chat', question: '', file: { relPath: 'x.md' } })
  check('buildDshPrompt 无选区不带选区段', !p2.includes('【选中的内容】') && p2.includes('请帮我看看当前内容'), p2)
  const p3 = agentPrompt.buildDshPrompt({ mode: 'chat', question: '', file: { relPath: 'x.md' }, imageCount: 2 })
  check(
    'buildDshPrompt 带图片附件说明与默认提问',
    p3.includes('【附带图片】') && p3.includes('2 张图片') && p3.includes('请查看我附带的图片并回答'),
    p3,
  )

  const avail = dshRuntime.availability(root)
  check('dsh 运行时随仓库分发（node + dsh + 补丁）', avail.available === true && Boolean(avail.version), JSON.stringify(avail))

  const rmb = dshRuntime.resolveMessagesBaseUrl
  check('dsh 官方地址映射到 /anthropic', rmb('https://api.deepseek.com/v1') === 'https://api.deepseek.com/anthropic' && rmb('https://api.deepseek.com') === 'https://api.deepseek.com/anthropic', rmb('https://api.deepseek.com/v1'))
  check('dsh 第三方网关去掉末尾 /v1 作为 Anthropic 根', rmb('https://amr-link.open-design.ai/v1') === 'https://amr-link.open-design.ai' && rmb('https://gateway.example.com') === 'https://gateway.example.com', rmb('https://amr-link.open-design.ai/v1'))
  check('dsh 已带 /anthropic 的地址原样使用', rmb('https://gateway.example.com/anthropic') === 'https://gateway.example.com/anthropic')
  check('dsh 自定义地址优先于自动推断', rmb('https://amr-link.open-design.ai/v1', 'https://custom.example.com/anthropic/') === 'https://custom.example.com/anthropic')
  check('dsh 空地址回退官方', rmb('') === 'https://api.deepseek.com/anthropic')
  check('dsh withV1 不重复补 /v1', dshRuntime.withV1('https://api.deepseek.com/anthropic') === 'https://api.deepseek.com/anthropic/v1' && dshRuntime.withV1('https://gateway.example.com/v1') === 'https://gateway.example.com/v1')
}

/* ------------------------------------------------------------------ */
/* 应用菜单模板（electron/menu.js）                                      */
/* ------------------------------------------------------------------ */
{
  const actions = []
  const tpl = appMenu.buildMenuTemplate({
    state: {
      engine: 'dsh',
      dshVersion: '0.3.0-rc.3',
      mode: 'source',
      fontSize: 18,
      codeZoom: 1.25,
      htmlZoom: 0.8,
      sidebarOpen: false,
      sidebarTab: 'browser',
      dockOpen: true,
      dockTab: 'ai',
      searchEngine: 'bing',
      hasRoot: true,
    },
    send: (_channel, action) => actions.push(action),
    showAbout: () => actions.push('about'),
    openPath: () => actions.push('open-path'),
    openConfigDir: () => actions.push('open-config'),
  })
  const labels = tpl.map((item) => item.label)
  equal('菜单顶层分组', labels, ['文件', '编辑', '视图', 'AI', '浏览器', '帮助'])

  const find = (menuLabel, itemLabel) => {
    const menu = tpl.find((item) => item.label === menuLabel)
    const stack = [...(menu?.submenu || [])]
    while (stack.length) {
      const item = stack.shift()
      if (item.label === itemLabel) return item
      if (Array.isArray(item.submenu)) stack.push(...item.submenu)
    }
    return null
  }
  check('文件菜单含图片保存位置入口', Boolean(find('文件', '图片保存位置…')))
  const aiSettings = find('AI', 'AI 设置…（接口 · 模型 · API Key · 参数）')
  check('AI 设置菜单项带快捷键', aiSettings?.accelerator === 'CmdOrCtrl+,')
  const dshItem = find('AI', 'DeepSeek Harness（dsh 0.3.0-rc.3 · 增强）')
  const builtinItem = find('AI', '内置 Agent（轻量）')
  check('Agent 引擎单选跟随当前配置', dshItem?.type === 'radio' && dshItem?.checked === true && builtinItem?.checked === false)
  const sourceMode = find('视图', '当前编辑模式：源码')
  check('编辑模式提示随配置变化', sourceMode?.enabled === false)
  const sidebar = find('视图', '显示侧栏')
  check('侧栏勾选状态跟随配置', sidebar?.type === 'checkbox' && sidebar?.checked === false)
  const browserTab = find('视图', '浏览（内嵌浏览器）')
  check('侧栏页签单选跟随配置', browserTab?.type === 'radio' && browserTab?.checked === true)
  const aiDock = find('视图', 'AI 文件助手')
  check('右侧面板单选跟随配置', aiDock?.type === 'radio' && aiDock?.checked === true)
  check('字号菜单显示当前值', Boolean(find('视图', '字号（当前 18px）')))
  check('缩放菜单显示当前百分比', Boolean(find('视图', '代码与文本缩放（当前 125%）')) && Boolean(find('视图', 'HTML 预览缩放（当前 80%）')))
  const bing = find('浏览器', '必应')
  check('搜索引擎单选跟随配置', bing?.type === 'radio' && bing?.checked === true)
  check('帮助菜单含关于与目录入口', Boolean(find('帮助', '关于 AiNotes')) && Boolean(find('帮助', '打开配置目录')) && Boolean(find('帮助', '打开笔记库目录')))

  actions.length = 0
  dshItem.click()
  builtinItem.click()
  find('AI', 'AI 设置…（接口 · 模型 · API Key · 参数）').click()
  find('视图', 'AI 文件助手').click()
  find('视图', '放大').click()
  find('浏览器', '必应').click()
  find('浏览器', '后退').click()
  find('文件', '图片保存位置…').click()
  find('帮助', '关于 AiNotes').click()
  equal('菜单项点击发送对应动作', actions, [
    'set-engine:dsh',
    'set-engine:builtin',
    'open-ai-settings',
    'toggle-ai',
    'zoom-code-in',
    'set-search-engine:bing',
    'browser-back',
    'open-image-settings',
    'about',
  ])

  // 主题菜单（浅色多主题，含主题设置入口；不含深色主题）
  const themeLib = require(path.join(root, 'shared', 'themes.json'))
  equal('主题清单去重且都是浅色主题', [new Set(themeLib.themes.map((t) => t.key)).size, themeLib.themes.length, themeLib.themes.some((t) => /dark|black/i.test(t.key))], [themeLib.themes.length, 6, false])
  const themeItems = (tpl.find((item) => item.label === '视图')?.submenu || []).find((item) => item.label === '主题')?.submenu || []
  check('主题子菜单含全部主题与设置入口', themeLib.themes.every((t) => themeItems.some((it) => it.label === t.label && it.type === 'radio')) && themeItems.some((it) => it.label === '主题设置…'))
  const paperItem = themeItems.find((it) => it.label === '暖纸')
  const whiteItem = themeItems.find((it) => it.label === '素白')
  actions.length = 0
  paperItem.click()
  themeItems.find((it) => it.label === '主题设置…').click()
  equal('主题菜单点击发送 set-theme 与设置动作', actions, ['set-theme:paper', 'open-theme-settings'])
  check('主题单选跟随配置', themeItems.some((it) => it.label === '素白' && it.type === 'radio' && it.checked === true) && paperItem.checked === false)
  equal('菜单默认主题为 white', appMenu.normalizeState({}).theme, 'white')
  equal('未知主题回退默认', appMenu.normalizeState({ theme: 'dark-mystery' }).theme, 'white')
  equal('已知主题保留', appMenu.normalizeState({ theme: 'mint' }).theme, 'mint')
  check(
    'shared/themes 与主进程菜单主题一致',
    themes.THEMES.map((t) => t.key).join(',') === themeLib.themes.map((t) => t.key).join(',') &&
      themes.DEFAULT_THEME === themeLib.default &&
      themes.normalizeTheme('nope') === 'white' &&
      themes.themeLabel('sky') === '天青',
  )

  const defaults = appMenu.normalizeState({})
  check(
    '菜单默认状态与界面默认一致',
    defaults.engine === 'builtin' &&
      defaults.mode === 'wysiwyg' &&
      defaults.fontSize === 16 &&
      defaults.sidebarOpen === true &&
      defaults.sidebarTab === 'files' &&
      defaults.dockOpen === true &&
      defaults.dockTab === 'outline' &&
      defaults.searchEngine === 'baidu' &&
      defaults.hasRoot === false,
    JSON.stringify(defaults),
  )
}

/* ------------------------------------------------------------------ */
/* 本地搜索服务（dsh web_search 后端）                                    */
/* ------------------------------------------------------------------ */
{
  const rss = `<?xml version="1.0"?><rss><channel><item>
    <title>HBM &amp; DRAM 价格趋势</title>
    <link>https://example.com/a?x=1&amp;y=2</link>
    <description>&lt;b&gt;2026 年&lt;/b&gt; HBM 合约价上涨</description>
    <pubDate>Thu, 17 Dec 2026 08:00:00 GMT</pubDate>
  </item><item>
    <title>第二篇</title>
    <link>https://example.com/b</link>
    <description><![CDATA[第二篇摘要]]></description>
  </item><item>
    <title>无效链接</title>
    <link>javascript:alert(1)</link>
  </item></channel></rss>`
  const rssItems = localSearch.parseBingRss(rss)
  check(
    'parseBingRss 解析标题/链接/摘要并解码实体',
    rssItems.length === 2 &&
      rssItems[0].title === 'HBM & DRAM 价格趋势' &&
      rssItems[0].url === 'https://example.com/a?x=1&y=2' &&
      rssItems[0].snippet === '2026 年 HBM 合约价上涨' &&
      rssItems[1].title === '第二篇' &&
      rssItems[1].snippet === '第二篇摘要',
    JSON.stringify(rssItems),
  )
  check('parseBingRss 不收录非 http 链接', rssItems.every((item) => /^https?:\/\//.test(item.url)))

  const html = `<li class="b_algo"><h2><a target="_blank" href="https://www.example.org/post">示例标题 &amp; 副标题</a></h2><div class="b_caption"><p>这是示例摘要。</p></div></li>
    <li class="b_algo"><h2><a href="https://www.bing.com/search?q=next">站内搜索</a></h2><p>不该收录</p></li>
    <li class="b_algo"><h2><a href="https://www.example.org/post">重复链接</a></h2><p>重复</p></li>`
  const htmlItems = localSearch.parseBingHtml(html)
  check(
    'parseBingHtml 解析结果并去重、过滤站内链接',
    htmlItems.length === 1 &&
      htmlItems[0].url === 'https://www.example.org/post' &&
      htmlItems[0].title === '示例标题 & 副标题' &&
      htmlItems[0].snippet === '这是示例摘要。',
    JSON.stringify(htmlItems),
  )

  equal('decodeEntities 解码命名与数字实体', localSearch.decodeEntities('a&amp;b&#39;c&#x4e2d;'), "a&b'c中")
  equal('stripHtml 去标签压空白', localSearch.stripHtml('<p>a <b>b</b></p>\n<script>x()</script>'), 'a b')
  equal('normalizeUrl 过滤搜索引擎站内跳转', localSearch.normalizeUrl('https://www.bing.com/search?q=x'), '')
  equal('normalizeUrl 解出 bing ck/a 的真实地址', localSearch.normalizeUrl(`https://www.bing.com/ck/a?u=a1${Buffer.from('https://ok.example.com/p').toString('base64url')}`), 'https://ok.example.com/p')

  const dshBody = {
    model: 'deepseek-v4-flash',
    max_tokens: 4096,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Perform a web search for the query: HBM 价格 2026' }] }],
    tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }],
  }
  equal('extractSearchQuery 取出 dsh 的查询词', localSearch.extractSearchQuery(dshBody), 'HBM 价格 2026')
  equal('extractSearchQuery 兼容纯文本', localSearch.extractSearchQuery({ messages: [{ role: 'user', content: ' 量子计算 ' }] }), '量子计算')

  const resp = localSearch.buildAnthropicSearchResponse('q', [
    { url: 'https://a.example.com', title: 'A', snippet: '摘要', publishedAt: '2026-12-17' },
    { url: '', title: '空链接会被丢掉' },
  ])
  const resultBlock = resp.content.find((b) => b.type === 'web_search_tool_result')
  check(
    'buildAnthropicSearchResponse 结构符合 dsh 解析要求',
    Boolean(resultBlock) &&
      resultBlock.content.length === 1 &&
      resultBlock.content[0].type === 'web_search_result' &&
      resultBlock.content[0].url === 'https://a.example.com' &&
      resultBlock.content[0].snippet === '摘要' &&
      resultBlock.content[0].page_age === '2026-12-17',
    JSON.stringify(resp),
  )

  // 起一个本地 HTTP 服务，用注入的假搜索验证协议、缓存与错误分支
  let calls = 0
  const server = await localSearch.createLocalSearchServer({
    search: async (query) => {
      calls += 1
      return [{ url: `https://example.com/${encodeURIComponent(query)}`, title: `结果 ${query}`, snippet: '测试摘要' }]
    },
  })
  const post = async (url, body) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: res.status, json: await res.json() }
  }
  const r1 = await post(`${server.url}/messages`, dshBody)
  const r2 = await post(`${server.url}/messages`, dshBody)
  check(
    '本地搜索服务返回 dsh 可解析的结果',
    r1.status === 200 &&
      r1.json.content?.[0]?.content?.[0]?.url === `https://example.com/${encodeURIComponent('HBM 价格 2026')}` &&
      r1.json.content?.[0]?.content?.[0]?.snippet === '测试摘要',
    JSON.stringify(r1),
  )
  check('本地搜索服务对相同查询命中缓存', calls === 1, `calls=${calls}`)
  const bad = await post(`${server.url}/messages`, { messages: [{ role: 'user', content: '' }] })
  check('本地搜索服务缺少查询词返回 400', bad.status === 400 && Boolean(bad.json.error))
  const health = await fetch(`http://127.0.0.1:${server.port}/health`).then((r) => r.json())
  check('本地搜索服务健康检查', health.ok === true)
  await server.close()
}

/* ------------------------------------------------------------------ */
/* 对话图片附件工具                                                      */
/* ------------------------------------------------------------------ */
{
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
  const gif = Buffer.from('GIF89a0102', 'ascii')
  const webp = Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.alloc(4), Buffer.from('WEBP', 'ascii')])
  equal('sniffMime 识别 PNG', agentImages.sniffMime(png), 'image/png')
  equal('sniffMime 识别 JPEG', agentImages.sniffMime(jpeg), 'image/jpeg')
  equal('sniffMime 识别 GIF', agentImages.sniffMime(gif), 'image/gif')
  equal('sniffMime 识别 WebP', agentImages.sniffMime(webp), 'image/webp')
  equal('sniffMime 拒绝非图片', agentImages.sniffMime(Buffer.from('hello world', 'utf8')), '')
  equal('normalizeMime 归一化 image/jpg', agentImages.normalizeMime('image/jpg'), 'image/jpeg')

  const block = agentImages.toDshImageBlock({ buffer: png, mimeType: 'image/png', name: '截图.png' })
  check(
    'toDshImageBlock 生成 SDK image 内容块',
    block.type === 'image' && block.mimeType === 'image/png' && block.data === png.toString('base64') && block.name === '截图.png',
    JSON.stringify(block),
  )
  const part = agentImages.toOpenAIImagePart({ buffer: jpeg, mimeType: '' })
  check(
    'toOpenAIImagePart 生成 image_url data URL 且按文件头识别 mime',
    part.type === 'image_url' && part.image_url.url === `data:image/jpeg;base64,${jpeg.toString('base64')}`,
    JSON.stringify(part),
  )
  let badImage = false
  try {
    agentImages.toDshImageBlock({ buffer: Buffer.from('not image'), mimeType: 'image/png' })
  } catch {
    badImage = true
  }
  check('toDshImageBlock 拒绝伪造 mime 的非图片内容', badImage)

  const cleanAtts = agentImages.sanitizeAttachments([
    { path: 'C:/x/a.png', name: 'a.png', mime: 'image/png', size: 10 },
    { path: '', name: 'empty' },
    { path: 'C:/x/b.bin', mime: 'application/octet-stream' },
    { path: 'C:/x/c.jpg', mime: 'image/jpg', size: '12' },
  ])
  check(
    'sanitizeAttachments 过滤无效项并归一化',
    cleanAtts.length === 2 &&
      cleanAtts[0].path === 'C:/x/a.png' &&
      cleanAtts[1].mime === 'image/jpeg' &&
      cleanAtts[1].size === 12,
    JSON.stringify(cleanAtts),
  )

  const serialized = sessions.serializeMessages(
    [
      {
        id: 'u1',
        role: 'user',
        label: '提问',
        content: '看看这张图',
        attachments: [{ path: 'C:/x/a.png', name: 'a.png', mime: 'image/png', size: 10 }],
      },
      { id: 'a1', role: 'assistant', blocks: [{ type: 'text', text: '看到了' }] },
    ],
    'agent',
  )
  check(
    '会话序列化保留用户消息的图片附件',
    serialized[0].attachments?.length === 1 && serialized[0].attachments[0].path === 'C:/x/a.png',
    JSON.stringify(serialized),
  )
  const history = sessions.historyFromMessages(serialized, 'agent')
  check(
    '历史消息里带图片附件的用户消息会注明张数',
    history[0].role === 'user' && history[0].content.includes('看看这张图') && history[0].content.includes('附带 1 张图片'),
    JSON.stringify(history),
  )
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* Markdown 表格模型与单元格公式渲染                                      */
/* ------------------------------------------------------------------ */
{
  const raw = [
    '| 名称 | 公式 | 备注 |',
    '| :--- | ---: | :---: |',
    '| A\\|B | $$E=mc^2$$ | 测试 |',
    '| 短 | $a_i + b$ | **加粗** |',
  ].join('\n')
  const t = tableModel.parseTableText(raw)
  equal('parseTableText 列数与对齐解析', [t.colCount, t.aligns], [3, ['left', 'right', 'center']])
  check('splitRowRaw 支持转义竖线 \\|', t.header[0] === '名称' && t.rows[0][0] === 'A|B', JSON.stringify(t.rows[0]))

  const edited = tableModel.setTableCell(t, 1, 0, '新值 | 带竖线')
  check(
    'setTableCell + serializeTable 正确转义竖线',
    tableModel.serializeTable(edited).includes('新值 \\| 带竖线'),
  )
  equal('只改目标单元格，同行其他列不变', edited.rows[0][1], '$$E=mc^2$$')

  const rowAdded = tableModel.insertTableRow(t, 1, 'below')
  equal('在下方插入行后数据行数 +1', rowAdded.rows.length, t.rows.length + 1)
  equal('插入空行的列数对齐', rowAdded.rows[1], ['', '', ''])
  const rowDel = tableModel.deleteTableRow(t, 1)
  equal('删除数据行', rowDel.rows.length, t.rows.length - 1)
  check('表头行不允许删除', tableModel.deleteTableRow(t, 0) === t)

  const colAdded = tableModel.insertTableColumn(t, 1, 'right')
  equal('右侧插入列后列数 +1 且原列对齐保留', [colAdded.colCount, colAdded.aligns[1], colAdded.aligns[2]], [4, 'right', ''])
  const colDel = tableModel.deleteTableColumn(t, 1)
  equal('删除列后表头与数据行同步缩减', [colDel.colCount, colDel.header], [2, ['名称', '备注']])
  const oneCol = tableModel.parseTableText('| A |\n| --- |')
  check('仅剩一列时禁止再删列', tableModel.deleteTableColumn(oneCol, 0) === oneCol)

  equal('修改列对齐冒号', tableModel.serializeTable(tableModel.setTableColumnAlign(t, 2, 'right')).split('\n')[1], '| :--- | ---: | ---: |')
  const lineUpdated = tableModel.updateRowLineText('| A\\|B | $$E=mc^2$$ | 测试 |', 1, '$x+y$')
  equal('updateRowLineText 只重写目标行', lineUpdated, '| A\\|B | $x+y$ | 测试 |')

  const docText = `前文\n\n${raw}\n\n后记`
  const st = EditorState.create({ doc: docText })
  const loc = tableModel.findTableAtLine(st.doc, 5)
  check('findTableAtLine 从数据行找到整张表', Boolean(loc) && loc.firstLine === 3 && loc.table.rows.length === 2)
  check('findTableAtLine 对非表格行返回 null', tableModel.findTableAtLine(st.doc, 1) === null)

  const htmlMath = tableRender.renderCellInlineHtml('公式 $$\\frac{1}{2}$$ 与 $x^2$')
  check('单元格 $$...$$ 渲染为 KaTeX display 模式', htmlMath.includes('class="cm-cell-math is-display"') && htmlMath.includes('katex-display'), htmlMath)
  check('单元格 $...$ 渲染为 KaTeX inline 模式', htmlMath.includes('class="cm-cell-math is-inline"'), htmlMath)
  const htmlLink = tableRender.renderCellInlineHtml('[阅读提问卡模板.md](阅读提问卡模板.md)')
  check('单元格链接带 data-md-href 且不另开窗口', htmlLink.includes('data-md-href="阅读提问卡模板.md"') && !htmlLink.includes('target='), htmlLink)
  const htmlCode = tableRender.renderCellInlineHtml('`a$b` 与 $x$')
  check('行内代码里的 $ 不当成公式', htmlCode.includes('<code>a$b</code>') && htmlCode.includes('class="cm-cell-math is-inline"'))
}

/* ------------------------------------------------------------------ */
/* 普通 Markdown 链接解析与标题锚点匹配                                   */
/* ------------------------------------------------------------------ */
{
  const notes = [
    { path: 'D:/Notes/README.md', rel: 'README.md' },
    { path: 'D:/Notes/阅读提问卡模板.md', rel: '阅读提问卡模板.md' },
    { path: 'D:/Notes/06-阅读与兴趣/ReadingNotes.md', rel: '06-阅读与兴趣/ReadingNotes.md' },
  ]
  const cur = 'D:/Notes/06-阅读与兴趣/Current.md'

  const sameDir = markdownLinks.parseMarkdownHref('阅读提问卡模板.md', 'D:/Notes/README.md', notes)
  check('同目录中文文件名 .md 链接命中库内笔记', sameDir.type === 'file' && sameDir.exists && sameDir.path === 'D:/Notes/阅读提问卡模板.md', JSON.stringify(sameDir))

  const parentRel = markdownLinks.parseMarkdownHref('../阅读提问卡模板.md', cur, notes)
  check('../ 相对路径规范化命中上级目录文件', parentRel.exists && parentRel.path === 'D:/Notes/阅读提问卡模板.md', JSON.stringify(parentRel))

  const subRel = markdownLinks.parseMarkdownHref('06-阅读与兴趣/ReadingNotes.md', 'D:/Notes/README.md', notes)
  check('子目录相对路径命中', subRel.exists && subRel.path.endsWith('ReadingNotes.md'))

  const noExt = markdownLinks.parseMarkdownHref('README', cur, notes)
  check('省略 .md 后缀时补全扩展名匹配', noExt.exists && noExt.path === 'D:/Notes/README.md', JSON.stringify(noExt))

  const fileAnchor = markdownLinks.parseMarkdownHref('README.md#%E5%85%88%E8%AF%BB%EF%BC%88%E6%8C%89%E9%A1%BA%E5%BA%8F%EF%BC%89', cur, notes)
  equal('文件+URL 编码中文锚点拆分且锚点可解码', [fileAnchor.path, markdownLinks.safeDecode(fileAnchor.anchor)], ['D:/Notes/README.md', '先读（按顺序）'])
  check('markdownLinks 文件名带空格（<>包裹）解析', markdownLinks.cleanLinkHref('<my file.md> "标题"') === 'my file.md')

  const anchorOnly = markdownLinks.parseMarkdownHref('#快速开始', cur, notes)
  equal('纯 #锚点 判为当前文档内跳转', anchorOnly, { type: 'anchor', anchor: '快速开始' })

  const ext = markdownLinks.parseMarkdownHref('https://example.com/a?x=1', cur, notes)
  check('外部 http 链接识别为 external', ext.type === 'external' && ext.url === 'https://example.com/a?x=1')

  const missing = markdownLinks.parseMarkdownHref('不存在的笔记.md', cur, notes)
  check('不存在的目标文件 exists=false 且路径已规范化', missing.exists === false && missing.path === 'D:/Notes/06-阅读与兴趣/不存在的笔记.md', JSON.stringify(missing))

  const badProto = markdownLinks.parseMarkdownHref('javascript:alert(1)', cur, notes)
  check('危险 javascript: 协议被拒绝', badProto.type === 'invalid')

  const headings = [
    { title: '先读（按顺序）', line: 3 },
    { title: '阅读与笔记 方法', line: 10 },
    { title: 'API 使用指南', line: 18 },
  ]
  equal('findHeadingLine 精确匹配中文标题', markdownLinks.findHeadingLine(headings, '先读（按顺序）'), 3)
  equal('findHeadingLine 支持 URL 编码锚点', markdownLinks.findHeadingLine(headings, '%E5%85%88%E8%AF%BB%EF%BC%88%E6%8C%89%E9%A1%BA%E5%BA%8F%EF%BC%89'), 3)
  equal('findHeadingLine 支持 slug（空格转 -）', markdownLinks.findHeadingLine(headings, 'API-使用指南'), 18)
  equal('findHeadingLine 找不到时返回 null', markdownLinks.findHeadingLine(headings, '不存在的章节'), null)
  equal('extractHeadingsFromText 跳过代码块内 # 注释', markdownLinks.extractHeadingsFromText('```\n# 注释\n```\n## 真标题\n'), [{ level: 2, title: '真标题', line: 4 }])

  check('isSafeHref 放行笔记内相对 .md 与 #锚点，拒绝 javascript:', htmlRender.isSafeHref('foo/bar.md#标题') && htmlRender.isSafeHref('#标题') && !htmlRender.isSafeHref('javascript:alert(1)'))
}


/* ------------------------------------------------------------------ */
/* Mermaid 围栏块扫描                                                    */
/* ------------------------------------------------------------------ */
{
  const doc = [
    '# 图表示例',
    '',
    '```mermaid',
    'gantt',
    '  title 工作列表',
    '  section Immediate',
    '  A :active, work1, 2025-07-20, 1w',
    '```',
    '',
    '普通代码块不算：',
    '```js',
    'const mermaid = 1',
    '```',
    '',
    '~~~mermaid',
    'kanban',
    '  [日常]',
    '    [任务A]',
    '~~~',
    '',
    '未闭合的围栏不算：',
    '```mermaid',
    'flowchart TD',
  ].join('\n')

  const blocks = mermaidBlocks.scanMermaidBlocks(doc)
  check('扫描到 2 个已闭合的 mermaid 块（未闭合的不算）', blocks.length === 2, JSON.stringify(blocks.map((b) => b.code)))
  check('mermaid 块带起止行号', blocks[0].startLine === 3 && blocks[0].endLine === 8 && blocks[1].startLine === 15 && blocks[1].endLine === 19, JSON.stringify(blocks.map((b) => [b.startLine, b.endLine])))
  check('mermaid 块 code 提取正确（保留 gantt 正文）', blocks[0].code.startsWith('gantt') && blocks[0].code.includes('title 工作列表'), blocks[0].code)
  check('from/to 区间覆盖完整围栏', doc.slice(blocks[0].from, blocks[0].to).startsWith('```mermaid') && doc.slice(blocks[0].from, blocks[0].to).endsWith('```'))
  check('普通 js 代码块不被当成 mermaid', blocks.every((b) => !b.code.includes('const mermaid')))
  check('isMermaidInfo 识别大小写与附加参数', mermaidBlocks.isMermaidInfo('Mermaid') && mermaidBlocks.isMermaidInfo('mermaid title="x"') && !mermaidBlocks.isMermaidInfo('mermaidx') && !mermaidBlocks.isMermaidInfo('js'))
  check('kanban 的 @{ ticket: DT-1 } 注解原样保留', mermaidBlocks.scanMermaidBlocks('```mermaid\nkanban\n  [提升]@{ ticket: DT-1 }\n```')[0].code.includes('@{ ticket: DT-1 }'))
}

/* ------------------------------------------------------------------ */
/* 甘特图宽度与字号配置                                                  */
/* ------------------------------------------------------------------ */
{
  check('isGanttSource 识别 gantt 与 frontmatter 配置', mermaidRender.isGanttSource('gantt\n  title x') && mermaidRender.isGanttSource('---\ntitle: t\n---\ngantt\n  title x') && mermaidRender.isGanttSource('  GANTT\n  title x'))
  check('isGanttSource 不误判 kanban / flowchart / 含 gantt 字样标题', !mermaidRender.isGanttSource('kanban\n  [a]') && !mermaidRender.isGanttSource('flowchart TD\n  A-->B') && !mermaidRender.isGanttSource('flowchart TD\n  A[gantt]-->B'))
  equal('clampGanttWidth 默认 / 下限 / 上限', [mermaidRender.clampGanttWidth(undefined), mermaidRender.clampGanttWidth(100), mermaidRender.clampGanttWidth(99999), mermaidRender.clampGanttWidth(640)], [mermaidRender.GANTT_DEFAULT_WIDTH, mermaidRender.GANTT_MIN_WIDTH, mermaidRender.GANTT_MAX_WIDTH, 640])
  equal('clampGanttWidth 四舍五入', mermaidRender.clampGanttWidth(639.6), 640)
  const cfg = mermaidRender.themeConfigOf('paper', 688)
  check('甘特图配置按容器宽度排版且字号放大', cfg.gantt.useWidth === 688 && cfg.gantt.fontSize === 14 && cfg.gantt.sectionFontSize === 14 && cfg.gantt.barHeight >= 24, JSON.stringify(cfg.gantt))
  check('未传宽度时甘特图用默认宽度', mermaidRender.themeConfigOf('default').gantt.useWidth === mermaidRender.GANTT_DEFAULT_WIDTH)
}

/* ------------------------------------------------------------------ */
/* 表格单元格 DOM -> Markdown 反序列化                                   */
/* ------------------------------------------------------------------ */
{
  const text = (value) => ({ nodeType: 3, nodeValue: value })
  const el = (tag, attrs, children) => ({
    nodeType: 1,
    nodeName: tag,
    tagName: tag,
    childNodes: children || [],
    attrs: attrs || {},
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null
    },
    get textContent() {
      return (this.childNodes || []).map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('')
    },
  })

  equal('纯文本原样还原', tableRender.serializeCellMarkdown(el('TD', {}, [text('普通文字')])), '普通文字')
  equal('加粗 / 斜体 / 删除线还原', tableRender.serializeCellMarkdown(el('TD', {}, [el('STRONG', {}, [text('粗')]), text(' '), el('EM', {}, [text('斜')]), text(' '), el('DEL', {}, [text('删')])])), '**粗** *斜* ~~删~~')
  equal('行内代码还原', tableRender.serializeCellMarkdown(el('TD', {}, [el('CODE', {}, [text('a$b')])])), '`a$b`')
  equal('行内公式还原为 $...$', tableRender.serializeCellMarkdown(el('TD', {}, [el('SPAN', { class: 'cm-cell-math is-inline', 'data-tex': 'x^2', 'data-display': '0' }, [text('x2')])])), '$x^2$')
  equal('块公式还原为 $$...$$', tableRender.serializeCellMarkdown(el('TD', {}, [el('SPAN', { class: 'cm-cell-math is-display', 'data-tex': '\\frac{1}{2}', 'data-display': '1' }, [text('1/2')])])), '$$\\frac{1}{2}$$')
  equal('链接还原为 [文字](data-md-href)', tableRender.serializeCellMarkdown(el('TD', {}, [el('A', { 'data-md-href': '阅读提问卡模板.md', href: '#' }, [text('模板')])])), '[模板](阅读提问卡模板.md)')
  equal('<br> 转空格且折叠换行', tableRender.serializeCellMarkdown(el('TD', {}, [text('甲'), el('BR'), text('乙\n丙')])), '甲 乙 丙')
  equal('嵌套加粗里的公式保留标记', tableRender.serializeCellMarkdown(el('TD', {}, [el('STRONG', {}, [el('SPAN', { class: 'cm-cell-math is-inline', 'data-tex': 'a+b', 'data-display': '0' }, [text('a+b')])])])), '**$a+b$**')
  equal('nbsp 归一成普通空格', tableRender.serializeCellMarkdown(el('TD', {}, [text('a\u00a0b')])), 'a b')
}

removeTmpDir(outDir)

console.log(`通过 ${passed} 项`)
if (failures.length) {
  console.log(`失败 ${failures.length} 项：`)
  for (const item of failures) console.log(`  ✗ ${item}`)
  process.exit(1)
}
console.log('全部通过')
