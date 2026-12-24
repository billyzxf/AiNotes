import { THEMES } from '../../shared/themes.mjs'

/* 各主题的预览色块（只用于设置弹窗里的小色卡，真正的配色在 styles.css 的 [data-theme] 里）。
   全部是浅色主题，不含深色主题。 */
const PREVIEW = {
  white: { bg: '#ffffff', side: '#f8f8f7', accent: '#3a6df0', text: '#24292f', code: '#f7f8fa', swatch: ['#0000ff', '#795e26', '#a31515', '#098658'] },
  paper: { bg: '#fbf7ee', side: '#f5efe2', accent: '#b06a1f', text: '#3c352b', code: '#f6f0e2', swatch: ['#0000ff', '#7a5310', '#b0261b', '#0a7d4a'] },
  mint: { bg: '#f5fbf6', side: '#ecf6ee', accent: '#1f9d6f', text: '#22322a', code: '#eff8f1', swatch: ['#0033cc', '#7a5a12', '#b01f2e', '#0b7a52'] },
  sky: { bg: '#f4f9fd', side: '#e9f2fa', accent: '#2b7fd4', text: '#1f2c3a', code: '#eef6fc', swatch: ['#0033cc', '#7a5a12', '#b01f2e', '#0a7a52'] },
  rose: { bg: '#fdf6f7', side: '#f9edef', accent: '#d4507a', text: '#3a2830', code: '#fcf2f4', swatch: ['#0033cc', '#7a5a12', '#b01f2e', '#0a7a52'] },
  slate: { bg: '#f7f8fa', side: '#eef0f3', accent: '#4764d4', text: '#232a33', code: '#f1f3f6', swatch: ['#0000ff', '#7a5310', '#a31515', '#098658'] },
}

export default function ThemeSettings({ theme = 'white', onPick, onClose }) {
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="modal settings-modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span>主题</span>
          <button className="btn icon" onClick={onClose} title="关闭">
            ✕
          </button>
        </div>

        <div className="settings-body">
          <div className="field">
            <label>选择界面主题（均为浅色主题，切换后立即生效并自动记住）</label>
            <div className="theme-grid" role="radiogroup" aria-label="主题">
              {THEMES.map((item) => {
                const active = theme === item.key
                const p = PREVIEW[item.key] || PREVIEW.white
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-theme-key={item.key}
                    className={`theme-card${active ? ' is-active' : ''}`}
                    onClick={() => onPick?.(item.key)}
                  >
                    <span className="theme-preview" aria-hidden="true" style={{ background: p.bg }}>
                      <span className="theme-preview-side" style={{ background: p.side }} />
                      <span className="theme-preview-main">
                        <span className="theme-preview-head">
                          <span className="theme-preview-dot" style={{ background: p.accent }} />
                          <span className="theme-preview-line" style={{ background: p.text }} />
                        </span>
                        <span className="theme-preview-code" style={{ background: p.code }}>
                          {p.swatch.map((c, i) => (
                            <span key={i} style={{ background: c }} />
                          ))}
                        </span>
                      </span>
                    </span>
                    <span className="theme-name">
                      <span className="theme-title">{item.label}</span>
                      {active ? <span className="theme-check">✓</span> : null}
                    </span>
                    <span className="theme-desc">{item.desc}</span>
                  </button>
                )
              })}
            </div>
          </div>
          <div className="field-hint">也可以从菜单「视图 → 主题」切换，或点击标题栏最右侧的调色板按钮。</div>
        </div>

        <div className="modal-foot">
          <div style={{ flex: 1 }} />
          <button className="btn primary" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  )
}
