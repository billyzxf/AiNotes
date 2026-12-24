import { useState } from 'react'
import {
  frontmatterOf,
  outlinksOf,
  propertyEntries,
  tagsOf,
} from '../lib/vaultIndex.js'

/* 笔记之间的「关系」：属性、出链、反链、标签。
   出链和标签从当前编辑中的内容实时算，反链来自主进程的全库索引。 */

export default function LinksPanel({
  content,
  resolve,
  backlinks,
  vaultTags,
  tagFilter,
  tagNotes,
  onOpenFile,
  onCreateFromLink,
  onOpenTag,
  onClearTagFilter,
  onSetProperty,
  onRemoveProperty,
}) {
  const [newKey, setNewKey] = useState('')
  const [newValue, setNewValue] = useState('')

  const properties = propertyEntries(frontmatterOf(content))
  const outlinks = outlinksOf(content, resolve)
  const tags = tagsOf(content)

  const addProperty = () => {
    const key = newKey.trim()
    if (!key) return
    const raw = newValue.trim()
    const value = raw.includes(',')
      ? raw
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : raw
    onSetProperty(key, value)
    setNewKey('')
    setNewValue('')
  }

  return (
    <div className="links-panel">
      {tagFilter ? (
        <section className="links-section">
          <div className="links-head">
            <span>标签 #{tagFilter}</span>
            <button className="link" onClick={onClearTagFilter}>
              清除
            </button>
          </div>
          <div className="links-list">
            {tagNotes.length ? (
              tagNotes.map((note) => (
                <button key={note.path} className="links-item" onClick={() => onOpenFile(note.path)}>
                  <span className="links-name">{note.stem}</span>
                  <span className="links-rel">{note.rel}</span>
                </button>
              ))
            ) : (
              <div className="links-empty">没有笔记带这个标签</div>
            )}
          </div>
        </section>
      ) : null}

      <section className="links-section">
        <div className="links-head">
          <span>属性</span>
          <span className="links-count">{properties.length}</span>
        </div>
        {properties.length ? (
          <div className="prop-list">
            {properties.map((item) => (
              <div className="prop-row" key={item.key}>
                <span className="prop-key">{item.key}</span>
                <span className="prop-value" title={item.text}>
                  {item.text || '—'}
                </span>
                <button
                  className="btn icon tiny"
                  title="删除这个属性"
                  onClick={() => onRemoveProperty(item.key)}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="links-empty">笔记开头加一段 --- 包裹的 YAML 就会出现在这里</div>
        )}
        <div className="prop-add">
          <input
            value={newKey}
            placeholder="属性名"
            onChange={(event) => setNewKey(event.target.value)}
          />
          <input
            value={newValue}
            placeholder="值（逗号分隔变列表）"
            onChange={(event) => setNewValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') addProperty()
            }}
          />
          <button className="btn ghost tiny" onClick={addProperty} disabled={!newKey.trim()}>
            添加
          </button>
        </div>
      </section>

      <section className="links-section">
        <div className="links-head">
          <span>出链</span>
          <span className="links-count">{outlinks.length}</span>
        </div>
        {outlinks.length ? (
          <div className="links-list">
            {outlinks.map((link) => (
              <button
                key={link.target}
                className={`links-item${link.exists ? '' : ' is-missing'}`}
                title={link.exists ? `打开「${link.target}」` : `新建「${link.target}」`}
                onClick={() =>
                  link.exists ? onOpenFile(link.path) : onCreateFromLink(link.target)
                }
              >
                <span className="links-name">{link.alias || link.target}</span>
                <span className="links-rel">{link.exists ? link.rel : '未创建'}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="links-empty">用 [[笔记名]] 建立笔记之间的联系</div>
        )}
      </section>

      <section className="links-section">
        <div className="links-head">
          <span>反向链接</span>
          <span className="links-count">{backlinks.length}</span>
        </div>
        {backlinks.length ? (
          <div className="links-list">
            {backlinks.map((item) => (
              <button key={item.path} className="links-item" onClick={() => onOpenFile(item.path)}>
                <span className="links-name">{item.stem}</span>
                <span className="links-snippet">{item.snippet}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="links-empty">还没有其它笔记链接到这里</div>
        )}
      </section>

      <section className="links-section">
        <div className="links-head">
          <span>本篇标签</span>
          <span className="links-count">{tags.length}</span>
        </div>
        {tags.length ? (
          <div className="tag-row">
            {tags.map((tag) => (
              <button key={tag} className="chip" onClick={() => onOpenTag(tag)}>
                #{tag}
              </button>
            ))}
          </div>
        ) : (
          <div className="links-empty">正文里写 #标签 或在属性里加 tags</div>
        )}
      </section>

      {vaultTags.length ? (
        <section className="links-section">
          <div className="links-head">
            <span>全库标签</span>
            <span className="links-count">{vaultTags.length}</span>
          </div>
          <div className="tag-row">
            {vaultTags.slice(0, 60).map((item) => (
              <button key={item.tag} className="chip" onClick={() => onOpenTag(item.tag)}>
                #{item.tag}
                <span className="chip-count">{item.count}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )
}
