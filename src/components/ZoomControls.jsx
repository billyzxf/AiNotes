import { zoomPercent } from '../../shared/zoom.mjs'

/* 页面缩放工具条：− / 百分比 / + / 适合宽度 / 重置。
   代码页与 HTML 预览共用；Ctrl + 滚轮触发同一套 stepZoom 档位。 */
export default function ZoomControls({
  zoom,
  onStep,
  onFit,
  fitActive = false,
  fitTitle = '适合宽度',
  onReset,
  resetTitle = '恢复 100%',
}) {
  return (
    <div className="zoom-tools" role="group" aria-label="页面缩放">
      <button className="btn ghost" onClick={() => onStep(-1)} title="缩小（Ctrl + 滚轮向下）">
        −
      </button>
      <span className="zoom-scale" title="当前缩放比例">
        {zoomPercent(zoom)}
      </span>
      <button className="btn ghost" onClick={() => onStep(1)} title="放大（Ctrl + 滚轮向上）">
        +
      </button>
      {onFit ? (
        <button
          className={`btn ghost zoom-fit${fitActive ? ' is-active' : ''}`}
          onClick={onFit}
          title={fitTitle}
          aria-pressed={fitActive}
        >
          适合宽度
        </button>
      ) : null}
      <button className="btn ghost" onClick={onReset} title={resetTitle}>
        重置
      </button>
    </div>
  )
}
