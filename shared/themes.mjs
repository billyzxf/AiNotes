/**
 * 主题清单（全部为浅色主题，不含深色主题）。
 * 元数据唯一来源是 shared/themes.json：主进程菜单（electron/menu.js，CommonJS 直接 require）
 * 与渲染进程（通过本模块）共用同一份数据；每个主题的具体颜色在 src/styles.css 的
 * [data-theme="key"] 里用 CSS 变量覆盖。
 */
import themesData from './themes.json' with { type: 'json' }

export const THEMES = themesData.themes
export const DEFAULT_THEME = themesData.default
export const THEME_KEYS = THEMES.map((item) => item.key)

/** 归一化主题 key：未知 / 空值回退到默认主题 */
export function normalizeTheme(key) {
  return THEME_KEYS.includes(key) ? key : DEFAULT_THEME
}

/** 主题显示名 */
export function themeLabel(key) {
  const found = THEMES.find((item) => item.key === normalizeTheme(key))
  return found ? found.label : ''
}
