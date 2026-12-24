/* 根据模型名 / 接口地址猜测服务商，用来给模型挑一个图标；认不出来就返回 generic */
export function detectModelProvider(model, baseUrl) {
  const text = `${model || ''} ${baseUrl || ''}`.toLowerCase()
  if (/deepseek/.test(text)) return 'deepseek'
  if (/claude|anthropic/.test(text)) return 'claude'
  if (/gemini|generativelanguage|googleapis|palm/.test(text)) return 'gemini'
  if (/qwen|qwq|通义|dashscope|aliyuncs/.test(text)) return 'qwen'
  if (/gpt|openai|chatgpt|o1\b|o3\b|o4\b/.test(text)) return 'openai'
  return 'generic'
}
