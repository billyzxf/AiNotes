import { detectModelProvider } from '../ai/model.js'

/* 模型图标：按模型名 / 接口地址选服务商图标（DeepSeek 鲸鱼、OpenAI 花结、Claude 星芒、
   Gemini 四角星、通义环、通用星火），统一用 currentColor，跟随主题文字颜色。 */
export function ModelIcon({ model, baseUrl, size = 14 }) {
  const provider = detectModelProvider(model, baseUrl)
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.25,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  }
  if (provider === 'deepseek') {
    return (
      <svg {...common}>
        <path d="M1.8 9.4c0-2.4 2.1-4.3 4.8-4.3 2 0 3.6 1 4.4 2.4l2.9-1.9-.6 2.7 1.5.8-2 1.1c-.6 2.4-2.8 4-5.5 4-2.9 0-5.5-2-5.5-4.8Z" />
        <circle cx="5.2" cy="9.1" r=".85" fill="currentColor" stroke="none" />
        <path d="M6.6 5c.1-.8.5-1.4 1.2-1.8M7.5 4.5c.6-.2 1.2-.1 1.7.2" strokeWidth="1" />
      </svg>
    )
  }
  if (provider === 'openai') {
    return (
      <svg {...common} strokeWidth="1.1">
        <circle cx="8" cy="8" r="2" />
        <path d="M8 2.1v3.4M8 10.5v3.4M2.9 5l2.9 1.7M10.2 9.3l2.9 1.7M13.1 5l-2.9 1.7M5.8 9.3 2.9 11" />
      </svg>
    )
  }
  if (provider === 'claude') {
    return (
      <svg {...common} strokeWidth="1.35">
        <path d="M8 2v12M2 8h12M3.8 3.8l8.4 8.4M12.2 3.8l-8.4 8.4" />
      </svg>
    )
  }
  if (provider === 'gemini') {
    return (
      <svg {...common} strokeWidth="1.1">
        <path d="M8 1.6c.5 3.4 2.4 5.3 5.8 6.4-3.4 1.1-5.3 3-5.8 6.4-.5-3.4-2.4-5.3-5.8-6.4 3.4-1.1 5.3-3 5.8-6.4Z" />
      </svg>
    )
  }
  if (provider === 'qwen') {
    return (
      <svg {...common} strokeWidth="1.2">
        <path d="M13 8a5 5 0 1 1-1.5-3.6" />
        <path d="M11.5 2.2v2.4H9.1" />
        <circle cx="8" cy="8" r="1.6" />
      </svg>
    )
  }
  return (
    <svg {...common} strokeWidth="1.15">
      <path d="M8 1.8c.4 2.9 2.1 4.6 5 5.2-2.9.6-4.6 2.3-5 5.2-.4-2.9-2.1-4.6-5-5.2 2.9-.6 4.6-2.3 5-5.2Z" />
      <path d="M12.6 11.2v2.2M11.5 12.3h2.2" strokeWidth="1.1" />
    </svg>
  )
}

export default ModelIcon
