import { useEffect, useState } from 'react'

const api = typeof window !== 'undefined' ? window.native : undefined

/* 常见服务都走 OpenAI 兼容协议，换服务只要换这两项 */
const PRESETS = [
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  {
    label: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
  },
  { label: 'Kimi', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  {
    label: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-7B-Instruct',
  },
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { label: 'Ollama 本地', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
]

/* 生成参数：默认值与参考建议都写在这里，设置界面按这张表渲染。
   主进程 electron/llm.js 的 normalizeOptions 会按同样的范围做一次兜底校验。 */
const PARAM_DEFS = [
  {
    key: 'temperature',
    label: '温度 temperature',
    type: 'range',
    min: 0,
    max: 2,
    step: 0.1,
    default: 0.7,
    format: (v) => Number(v).toFixed(1),
    hint: '越低越稳定、越贴合原文；越高越发散。建议：翻译 / 改写 / 提取 0.2–0.5，日常问答 0.5–0.7，续写 / 创意 0.7–1.0。',
  },
  {
    key: 'top_p',
    label: '核采样 top_p',
    type: 'range',
    min: 0,
    max: 1,
    step: 0.05,
    default: 1,
    format: (v) => Number(v).toFixed(2),
    hint: '按累计概率截断候选词。建议保持 1；想更保守可设 0.9。一般与温度二选一微调即可，两个都调低容易答得死板。',
  },
  {
    key: 'max_tokens',
    label: '最大输出 max_tokens',
    type: 'number',
    min: 0,
    max: 200000,
    step: 1,
    default: 0,
    format: (v) => (Number(v) > 0 ? `${Number(v)} tokens` : '不限制'),
    hint: '单次回复最多生成多少 token；0 = 不限制（由服务端 / 模型决定）。建议长文续写设 4096–8192，回答被截断时调大。',
  },
  {
    key: 'presence_penalty',
    label: '话题新鲜度 presence_penalty',
    type: 'range',
    min: -2,
    max: 2,
    step: 0.1,
    default: 0,
    format: (v) => Number(v).toFixed(1),
    hint: '鼓励模型展开新话题。建议保持 0；觉得它老重复话题时可设 0.1–0.5。',
  },
  {
    key: 'frequency_penalty',
    label: '重复惩罚 frequency_penalty',
    type: 'range',
    min: -2,
    max: 2,
    step: 0.1,
    default: 0,
    format: (v) => Number(v).toFixed(1),
    hint: '降低重复用词。建议保持 0；出现反复用词时可设 0.1–0.5。',
  },
  {
    key: 'stop',
    label: '停止词 stop',
    type: 'text',
    default: '',
    placeholder: '用逗号分隔，最多 4 个（一般留空）',
    hint: '模型输出遇到这些词就立即停止。建议留空；需要截断固定结尾时可填，如「---」「</answer>」。',
  },
]

function defaultOptions() {
  const out = {}
  for (const def of PARAM_DEFS) out[def.key] = def.default
  return out
}

function optionsFromSettings(settings) {
  const raw = settings?.options && typeof settings.options === 'object' ? settings.options : {}
  const out = defaultOptions()
  for (const def of PARAM_DEFS) {
    const value = raw[def.key]
    if (value === undefined || value === null) continue
    if (def.type === 'text') {
      out[def.key] = Array.isArray(value) ? value.join(', ') : String(value)
    } else {
      out[def.key] = Number(value)
    }
  }
  // 兼容更早只存了顶层 temperature 的配置
  if (raw.temperature === undefined && typeof settings?.temperature === 'number') {
    out.temperature = settings.temperature
  }
  return out
}

export default function AiSettings({ onClose, onSaved }) {
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [options, setOptions] = useState(defaultOptions)
  const [key, setKey] = useState('')
  const [hasKey, setHasKey] = useState(false)
  const [encryption, setEncryption] = useState(true)
  const [engine, setEngine] = useState('builtin')
  const [dshInfo, setDshInfo] = useState(null)
  const [dshBaseUrl, setDshBaseUrl] = useState('')
  const [dshSearch, setDshSearch] = useState('local')
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(false)
  // 服务商通过 /v1/models 返回的可用模型；拿到后渲染成下拉框，选完直接写进上面的输入框
  const [models, setModels] = useState([])
  const [probing, setProbing] = useState(false)

  const probe = async ({ silent = false } = {}) => {
    if (!api) return
    if (!silent) {
      setBusy(true)
      setStatus(null)
    } else {
      setProbing(true)
    }
    try {
      if (key.trim()) await api.ai.setKey(key.trim())
      const res = await api.ai.test({ baseUrl })
      if (res.ok) {
        const list = Array.isArray(res.models) ? res.models : []
        setModels(list)
        setHasKey(true)
        if (key.trim()) setKey('')
        if (!silent) {
          const sample = list.slice(0, 6).join('、')
          setStatus({
            ok: true,
            text: list.length
              ? `连接成功，可用模型 ${list.length} 个${sample ? `：${sample}${list.length > 6 ? ' …' : ''}` : ''}`
              : '连接成功，但服务没有返回模型列表，可以直接手填模型名',
          })
        }
      } else if (!silent) {
        setStatus({ ok: false, text: `连接失败：${res.error}` })
      }
    } catch (err) {
      if (!silent) setStatus({ ok: false, text: `连接失败：${err.message}` })
    } finally {
      setBusy(false)
      setProbing(false)
    }
  }

  useEffect(() => {
    let alive = true
    ;(async () => {
      if (!api) return
      const settings = await api.ai.getSettings()
      if (!alive) return
      setBaseUrl(settings.baseUrl)
      setModel(settings.model)
      setOptions(optionsFromSettings(settings))
      setHasKey(settings.hasKey)
      setEncryption(settings.encryptionAvailable)
      setEngine(settings.engine === 'dsh' ? 'dsh' : 'builtin')
      setDshInfo(settings.dsh || null)
      setDshBaseUrl(settings.dshBaseUrl || '')
      setDshSearch(settings.dshSearch === 'deepseek' ? 'deepseek' : 'local')
      // 已经存过 Key 的话，打开设置就顺手拉一次可用模型，不用每次手动点「测试连接」
      if (settings.hasKey) {
        api.ai
          .test({ baseUrl: settings.baseUrl })
          .then((res) => {
            if (alive && res?.ok) setModels(Array.isArray(res.models) ? res.models : [])
          })
          .catch(() => {})
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const test = () => probe({ silent: false })

  const setOption = (name, value) => {
    setOptions((prev) => ({ ...prev, [name]: value }))
  }

  const save = async () => {
    if (!api) return
    setBusy(true)
    try {
      if (key.trim()) await api.ai.setKey(key.trim())
      const next = await api.ai.setSettings({ baseUrl, model, options, engine, dshBaseUrl, dshSearch })
      setHasKey(next.hasKey)
      onSaved?.(next)
      onClose()
    } catch (err) {
      setStatus({ ok: false, text: `保存失败：${err.message}` })
    } finally {
      setBusy(false)
    }
  }

  const clearKey = async () => {
    if (!api) return
    await api.ai.clearKey()
    setHasKey(false)
    setKey('')
    setStatus({ ok: true, text: '已清除保存的 API Key' })
  }

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="modal settings-modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span>AI 设置</span>
          <button className="btn icon" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="settings-body">
          <div className="field">
            <label>Agent 引擎（文件助手）</label>
            <div className="engine-options">
              <button
                type="button"
                className={`engine-option${engine === 'builtin' ? ' active' : ''}`}
                onClick={() => setEngine('builtin')}
              >
                <span className="engine-option-title">
                  内置 Agent<span className="engine-option-badge">轻量</span>
                </span>
                <span className="engine-option-desc">
                  文件读写、搜索、重命名、删除等 9 个笔记库工具；走当前配置的 OpenAI 兼容接口，启动快、依赖少。
                </span>
              </button>
              <button
                type="button"
                className={`engine-option${engine === 'dsh' ? ' active' : ''}`}
                onClick={() => setEngine('dsh')}
              >
                <span className="engine-option-title">
                  DeepSeek Harness（dsh）
                  <span className="engine-option-badge">增强</span>
                </span>
                <span className="engine-option-desc">
                  联网搜索、抓取网页、读图、待办计划、多步任务与上下文压缩；内置 dsh{' '}
                  {dshInfo?.version ? `${dshInfo.version} ` : ''}运行时（随应用分发，首次启动约 10 秒）。写操作默认只读拦截并弹出确认。
                </span>
              </button>
            </div>
            {engine === 'dsh' && dshInfo && !dshInfo.available ? (
              <div className="field-hint engine-warn">
                未找到内置 dsh 运行时（缺少 {dshInfo.missing?.join('、') || 'vendor'}），请确认安装目录完整。
              </div>
            ) : null}
            {engine === 'dsh' && baseUrl && !/deepseek\.com/i.test(baseUrl) && !dshBaseUrl.trim() ? (
              <div className="field-hint">
                当前不是 DeepSeek 官方地址：dsh 会把「接口地址」去掉末尾 /v1 作为 Anthropic 根地址，请求
                <code> &lt;根地址&gt;/v1/messages</code>。只要该网关支持 Anthropic Messages 协议（多数中转网关都支持）即可用；
                如果它的 Anthropic 地址路径不同，在下方单独填写。
              </div>
            ) : null}
            <div className="field-hint">
              切换后从下一条消息开始生效；两种引擎共用同一个 API Key 与模型名。
            </div>
          </div>

          {engine === 'dsh' ? (
            <div className="field">
              <label>
                dsh 接口地址（Anthropic 兼容，可选）
                {dshBaseUrl.trim() ? <span className="field-value">已自定义</span> : null}
              </label>
              <input
                value={dshBaseUrl}
                onChange={(event) => setDshBaseUrl(event.target.value)}
                placeholder="留空自动推断（DeepSeek 官方用 /anthropic，其它网关用当前地址去掉 /v1）"
                spellCheck={false}
              />
              <div className="field-hint">
                dsh 使用 Anthropic Messages 协议（POST …/v1/messages，x-api-key 鉴权），与上面「接口地址（OpenAI
                兼容）」是两套协议。留空时：DeepSeek 官方自动用 <code>https://api.deepseek.com/anthropic</code>；
                第三方网关自动用「接口地址去掉 /v1」作为根地址（如 <code>https://gateway.example.com/v1</code> →{' '}
                <code>https://gateway.example.com</code>）。若网关的 Anthropic 地址不同，可在此填写根地址（如{' '}
                <code>https://gateway.example.com/anthropic</code> 或带 <code>/v1</code> 的完整地址）。
              </div>
            </div>
          ) : null}

          {engine === 'dsh' ? (
            <div className="field">
              <label>联网搜索（web_search 后端）</label>
              <div className="engine-options">
                <button
                  type="button"
                  className={`engine-option${dshSearch === 'local' ? ' active' : ''}`}
                  onClick={() => setDshSearch('local')}
                >
                  <span className="engine-option-title">
                    本地搜索<span className="engine-option-badge">推荐 · 免 Key</span>
                  </span>
                  <span className="engine-option-desc">
                    应用内自带搜索服务（仅监听本机 127.0.0.1，随应用运行，无需额外常驻进程），直接抓取 Bing
                    搜索结果的标题、链接与摘要；不依赖网关是否支持 DeepSeek 服务端搜索。
                  </span>
                </button>
                <button
                  type="button"
                  className={`engine-option${dshSearch === 'deepseek' ? ' active' : ''}`}
                  onClick={() => setDshSearch('deepseek')}
                >
                  <span className="engine-option-title">
                    DeepSeek 服务端搜索<span className="engine-option-badge">官方</span>
                  </span>
                  <span className="engine-option-desc">
                    走 DeepSeek 原生的服务端 web_search（消耗模型 token）。需要 DeepSeek 官方接口或明确支持该能力的网关；第三方中转网关通常不支持，会报错。
                  </span>
                </button>
              </div>
              <div className="field-hint">
                只影响 dsh 引擎的 <code>web_search</code> 工具；抓取具体网页的 <code>web_fetch</code>{' '}
                始终直接访问目标网址。切换后从下一条消息开始生效。
              </div>
            </div>
          ) : null}

          <div className="field">
            <label>常用服务</label>
            <div className="preset-row">
              {PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  className="chip"
                  onClick={() => {
                    setBaseUrl(preset.baseUrl)
                    setModel(preset.model)
                    setModels([])
                    setStatus(null)
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>接口地址（OpenAI 兼容）</label>
            <input
              value={baseUrl}
              onChange={(event) => {
                setBaseUrl(event.target.value)
                setModels([])
              }}
              placeholder="https://api.deepseek.com"
              spellCheck={false}
            />
            <div className="field-hint">填到域名即可，程序会自动补 /v1/chat/completions</div>
          </div>

          <div className="field">
            <label>
              模型
              {model ? <span className="field-value">当前：{model}</span> : null}
            </label>
            <div className="model-picker">
              <input
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder="deepseek-chat"
                spellCheck={false}
              />
              {models.length ? (
                <select
                  className="model-select"
                  aria-label="选择可用模型"
                  value={models.includes(model) ? model : ''}
                  onChange={(event) => {
                    if (event.target.value) setModel(event.target.value)
                  }}
                >
                  <option value="">选择可用模型（{models.length}）…</option>
                  {models.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
            <div className="field-hint">
              {probing
                ? '正在获取该接口支持的模型列表…'
                : models.length
                  ? `已获取 ${models.length} 个可用模型，可从右侧下拉框直接选，也可以手填其它模型名。`
                  : '可以手填任意模型名（如 deepseek-v4-flash）；点「测试连接」可拉取该接口支持的模型列表再选。'}
            </div>
          </div>

          <div className="field">
            <label>API Key</label>
            <input
              type="password"
              value={key}
              onChange={(event) => setKey(event.target.value)}
              placeholder={hasKey ? '已加密保存，留空表示不修改' : 'sk-…'}
              spellCheck={false}
            />
            <div className="field-hint">
              {encryption
                ? '用系统安全存储加密后存在本机，不会随笔记同步，也不会回传给界面。'
                : '当前系统不支持安全存储，无法保存 API Key。'}
              {hasKey ? (
                <button className="link" onClick={clearKey}>
                  清除已保存的 Key
                </button>
              ) : null}
            </div>
          </div>

          <div className="field">
            <label className="ai-params-title">
              <span>模型参数</span>
              <button
                type="button"
                className="link ai-params-reset"
                onClick={() => setOptions(defaultOptions())}
              >
                恢复默认
              </button>
            </label>
            <div className="ai-params">
              {PARAM_DEFS.map((def) => (
                <div key={def.key} className="ai-param">
                  <div className="ai-param-head">
                    <span className="ai-param-label">{def.label}</span>
                    {def.type !== 'text' ? (
                      <span className="ai-param-value">{def.format(options[def.key])}</span>
                    ) : null}
                  </div>
                  {def.type === 'range' ? (
                    <input
                      type="range"
                      min={def.min}
                      max={def.max}
                      step={def.step}
                      value={options[def.key]}
                      onChange={(event) => setOption(def.key, Number(event.target.value))}
                    />
                  ) : def.type === 'number' ? (
                    <input
                      type="number"
                      min={def.min}
                      max={def.max}
                      step={def.step}
                      value={options[def.key]}
                      onChange={(event) =>
                        setOption(def.key, event.target.value === '' ? 0 : Number(event.target.value))
                      }
                    />
                  ) : (
                    <input
                      type="text"
                      value={options[def.key]}
                      placeholder={def.placeholder}
                      onChange={(event) => setOption(def.key, event.target.value)}
                      spellCheck={false}
                    />
                  )}
                  <div className="field-hint">{def.hint}</div>
                </div>
              ))}
            </div>
            <div className="field-hint">
              以上参数对所有对话、PDF 阅读助手和文件助手统一生效；不确定时保持默认即可。
            </div>
          </div>

          {status ? (
            <div className={`settings-status${status.ok ? ' ok' : ' bad'}`}>{status.text}</div>
          ) : null}
        </div>

        <div className="modal-foot">
          <button className="btn ghost" onClick={test} disabled={busy}>
            测试连接
          </button>
          <div style={{ flex: 1 }} />
          <button className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={save} disabled={busy}>
            保存
          </button>
        </div>
      </div>
    </div>
  )
}
