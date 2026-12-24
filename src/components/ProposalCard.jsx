const ACTION_LABEL = {
  rewrite: '润色',
  shorten: '缩写',
  expand: '扩写',
  continue: '续写',
}

/* 一条待审核的 AI 建议：左边是它看到的原文，右边是它想换上去的新文。
   AI 不能直接改笔记，只有这里点了「接受」才会真的写进文档。 */

export default function ProposalCard({ proposal, onAccept, onDismiss, onLocate }) {
  const isInsert = proposal.op === 'insert'
  return (
    <div className={`proposal${proposal.status === 'conflict' ? ' is-conflict' : ''}`}>
      <div className="proposal-head">
        <span className="proposal-tag">{ACTION_LABEL[proposal.action] || '修改'}</span>
        <span className="proposal-title">
          {isInsert ? '在光标处插入' : `替换 ${proposal.originalText.length} 个字符`}
        </span>
        <button className="btn ghost tiny" onClick={() => onLocate(proposal)} title="在笔记里定位这段文字">
          定位
        </button>
      </div>

      {!isInsert ? (
        <div className="proposal-block old">
          <div className="proposal-label">原文</div>
          <pre>{proposal.originalText}</pre>
        </div>
      ) : null}

      <div className="proposal-block new">
        <div className="proposal-label">{isInsert ? '插入内容' : '改为'}</div>
        <pre>{proposal.newText}</pre>
      </div>

      {proposal.explanation ? <div className="proposal-note">{proposal.explanation}</div> : null}

      {proposal.status === 'conflict' ? (
        <div className="proposal-conflict">
          这段原文在提案创建之后被改过，为避免覆盖你的修改，这条建议已失效。重新选中再让 AI 生成一次。
        </div>
      ) : (
        <div className="proposal-actions">
          <button className="btn primary tiny" onClick={() => onAccept(proposal)}>
            接受
          </button>
          <button className="btn ghost tiny" onClick={() => onDismiss(proposal)}>
            拒绝
          </button>
        </div>
      )}
    </div>
  )
}
