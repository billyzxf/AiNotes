import { useEffect, useMemo, useState } from 'react'
import {
  cleanRelDir,
  imageDirHint,
  normalizeImageSave,
  resolveImageDir,
} from '../../shared/imageSave.mjs'

const api = typeof window !== 'undefined' ? window.native : undefined

const MODES = [
  {
    value: 'note-assets',
    title: '笔记同目录的 assets/ 文件夹（默认）',
    desc: '每篇笔记旁边建一个 assets/，图片跟着笔记走，移动整篇笔记时不容易丢',
  },
  {
    value: 'note-subdir',
    title: '笔记同目录的指定子文件夹',
    desc: '比如 images、attachments，也可以写多级如 assets/images',
  },
  {
    value: 'root-dir',
    title: '笔记库根目录下的固定文件夹',
    desc: '整个笔记库共用一处，比如 assets/images，所有笔记的图片集中存放',
  },
  {
    value: 'custom',
    title: '自定义目录（固定路径）',
    desc: '自己选一个文件夹，可以在笔记库外面（比如同步盘里的图片目录）',
  },
]

function cleanError(err) {
  const message = err?.message || String(err || '操作失败')
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
}

/** 子目录输入校验：去掉首尾斜杠后必须还剩下东西 */
function subdirValue(input) {
  return cleanRelDir(input)
}

export default function ImageSettings({ root = '', currentFile = '', onClose, onSaved }) {
  const [mode, setMode] = useState('note-assets')
  const [subdir, setSubdir] = useState('images')
  const [customDir, setCustomDir] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      if (!api?.image?.getSaveSettings) {
        setLoaded(true)
        return
      }
      try {
        const cfg = normalizeImageSave(await api.image.getSaveSettings())
        if (!alive) return
        setMode(cfg.mode)
        setSubdir(cfg.subdir)
        setCustomDir(cfg.customDir)
      } catch (err) {
        if (alive) setStatus({ ok: false, text: `读取设置失败：${cleanError(err)}` })
      } finally {
        if (alive) setLoaded(true)
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const preview = useMemo(() => {
    const dir = resolveImageDir(
      { mode, subdir, customDir },
      { root, notePath: currentFile || '' },
    )
    return dir || imageDirHint({ mode, subdir, customDir })
  }, [mode, subdir, customDir, root, currentFile])

  const choose = async () => {
    if (!api?.image?.chooseSaveDir) return
    try {
      const dir = await api.image.chooseSaveDir()
      if (dir) {
        setCustomDir(dir)
        setStatus(null)
      }
    } catch (err) {
      setStatus({ ok: false, text: `选择目录失败：${cleanError(err)}` })
    }
  }

  const save = async () => {
    if (!api?.image?.setSaveSettings) return
    if ((mode === 'note-subdir' || mode === 'root-dir') && !subdirValue(subdir)) {
      setStatus({ ok: false, text: '请填写子文件夹名称，例如 images' })
      return
    }
    if (mode === 'custom' && !customDir.trim()) {
      setStatus({ ok: false, text: '请先点「选择文件夹…」指定保存目录' })
      return
    }
    setBusy(true)
    try {
      const next = await api.image.setSaveSettings({
        mode,
        subdir: subdir.trim(),
        customDir: customDir.trim(),
      })
      onSaved?.(next)
      onClose?.()
    } catch (err) {
      setStatus({ ok: false, text: `保存失败：${cleanError(err)}` })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="modal settings-modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span>图片保存位置</span>
          <button className="btn icon" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="settings-body">
          <div className="field">
            <label>粘贴（Ctrl+V）或插入图片时，文件存到哪里</label>
            <div className="image-modes" role="radiogroup" aria-label="图片保存位置">
              {MODES.map((item) => {
                const active = mode === item.value
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`mode-card${active ? ' is-active' : ''}`}
                    onClick={() => {
                      setMode(item.value)
                      setStatus(null)
                    }}
                  >
                    <span className="mode-dot" aria-hidden="true" />
                    <span className="mode-text">
                      <span className="mode-title">{item.title}</span>
                      <span className="mode-desc">{item.desc}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {mode === 'note-subdir' || mode === 'root-dir' ? (
            <div className="field">
              <label>子文件夹名</label>
              <input
                value={subdir}
                onChange={(event) => setSubdir(event.target.value)}
                placeholder="images"
                spellCheck={false}
              />
              <div className="field-hint">
                相对{mode === 'root-dir' ? '笔记库根目录' : '每篇笔记所在目录'}，可以写多级，如 assets/images
              </div>
            </div>
          ) : null}

          {mode === 'custom' ? (
            <div className="field">
              <label>保存目录</label>
              <div className="dir-row">
                <input
                  value={customDir}
                  readOnly
                  placeholder="点击右侧按钮选择文件夹…"
                  onClick={choose}
                />
                <button className="btn ghost" type="button" onClick={choose}>
                  选择文件夹…
                </button>
              </div>
              <div className="field-hint">选在笔记库外的目录也可以，图片会用相对路径或绝对路径引用</div>
            </div>
          ) : null}

          <div className="dir-preview">
            <span className="dir-preview-label">
              {currentFile ? '当前笔记的新图片将保存到' : '新图片将保存到'}
            </span>
            <code>{preview}</code>
          </div>

          {status ? (
            <div className={`settings-status${status.ok ? ' ok' : ' bad'}`}>{status.text}</div>
          ) : null}
        </div>

        <div className="modal-foot">
          <div style={{ flex: 1 }} />
          <button className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={save} disabled={busy || !loaded}>
            保存
          </button>
        </div>
      </div>
    </div>
  )
}
