export default function Outline({ items, onJump }) {
  return (
    <div className="outline-list">
      {items.length ? (
        items.map((item, index) => (
          <button
            key={`${item.pos}-${index}`}
            className={`outline-item lv${item.level}`}
            title={item.title}
            onClick={() => onJump(item.pos)}
          >
            {item.title}
          </button>
        ))
      ) : (
        <div className="outline-empty">
          当前笔记还没有标题。
          <br />
          用 <b>#</b> 开头写一行，就会出现在这里。
        </div>
      )}
    </div>
  )
}
