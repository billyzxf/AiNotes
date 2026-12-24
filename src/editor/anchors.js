import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'

/* 提案锚点：AI 建议改的那段文字在文档里的位置。
   每次编辑都会经过 change mapping，锚点跟着文档一起平移，
   这样用户在提案还没审核时继续打字，锚点不会指错地方。

   映射的关联方向是有讲究的（mapPos 的 assoc 决定「插进来的字算谁的」）：
   - from 用 assoc = 1 ：在 from 处插入的文字，from 会移到它后面 → 算区间之外
   - to   用 assoc = -1：在 to   处插入的文字，to   会停在它前面 → 算区间之外
   也就是说，紧贴着区间前后加字不会破坏锚点，
   只有落在区间内部的编辑才会改变原文哈希，接受时才会被判成冲突。 */

export const setAnchorsEffect = StateEffect.define()

export const anchorField = StateField.define({
  create: () => [],
  update(value, tr) {
    let next = value
    if (tr.docChanged && next.length) {
      next = next.map((anchor) => ({
        ...anchor,
        from: tr.changes.mapPos(anchor.from, 1),
        to: tr.changes.mapPos(anchor.to, -1),
      }))
    }
    for (const effect of tr.effects) {
      if (effect.is(setAnchorsEffect)) next = effect.value
    }
    return next
  },
})

/** 插入型提案（续写）没有可高亮的区间，在插入点画一个标记 */
class InsertMarkWidget extends WidgetType {
  constructor(id) {
    super()
    this.id = id
  }

  eq(other) {
    return other.id === this.id
  }

  toDOM() {
    const span = document.createElement('span')
    span.className = 'cm-proposal-insert'
    span.setAttribute('data-proposal', this.id)
    span.title = 'AI 建议在这里插入内容'
    return span
  }

  ignoreEvent() {
    return true
  }
}

function buildAnchorDecorations(anchors) {
  const decos = []
  for (const anchor of anchors) {
    if (anchor.to > anchor.from) {
      decos.push(
        Decoration.mark({
          class: 'cm-proposal',
          attributes: { 'data-proposal': anchor.id },
        }).range(anchor.from, anchor.to),
      )
    } else {
      decos.push(
        Decoration.widget({ widget: new InsertMarkWidget(anchor.id), side: 1 }).range(anchor.from),
      )
    }
  }
  return Decoration.set(decos, true)
}

export const anchorDecorations = EditorView.decorations.compute([anchorField], (state) =>
  buildAnchorDecorations(state.field(anchorField, false) || []),
)

export function readAnchors(state) {
  return (state.field(anchorField, false) || []).map((anchor) => ({ ...anchor }))
}

export const proposalTheme = EditorView.theme({
  '.cm-proposal': {
    backgroundColor: 'rgba(255, 196, 0, 0.22)',
    borderBottom: '1px dashed rgba(190, 140, 0, 0.7)',
    borderRadius: '2px',
  },
  '.cm-proposal-insert': {
    display: 'inline-block',
    width: '2px',
    height: '1.15em',
    verticalAlign: 'text-bottom',
    marginLeft: '1px',
    backgroundColor: 'rgba(190, 140, 0, 0.85)',
    borderRadius: '1px',
  },
})
