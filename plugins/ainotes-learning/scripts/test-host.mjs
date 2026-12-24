import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import {
  addAnnotation, appendExcerpt, createFolder, createNote, deleteAnnotation, deletePath,
  fetchWebArticle, htmlToArticle, listAnnotations, overview, readNote, readPdfText,
  renamePath, saveNote, scanVault, searchVault, updateAnnotation,
} from '../lib/core.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(here, '../../..')
const demo = path.join(projectRoot, 'demo-notes')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ainotes-learning-test-'))
const vault = path.join(tmp, 'vault')
fs.mkdirSync(path.join(vault, 'book'), { recursive: true })
fs.copyFileSync(path.join(demo, '样例论文.pdf'), path.join(vault, 'book', 'sample.pdf'))
fs.writeFileSync(path.join(vault, 'index.md'), '# 索引\n\n这是 Transformer 学习索引。\n', 'utf8')
fs.mkdirSync(path.join(vault, 'sub'), { recursive: true })
fs.writeFileSync(path.join(vault, 'sub', 'deep.md'), '# 深入\n\nAttention 是核心。\n', 'utf8')
fs.writeFileSync(path.join(vault, '.hidden.md'), 'hidden', 'utf8')
fs.writeFileSync(path.join(vault, 'skip.txt'), 'skip', 'utf8')

const scanned = scanVault(vault)
assert.deepEqual(scanned.counts, { notes: 2, pdfs: 1 })
assert.deepEqual(scanned.files.map(file => file.path), ['book/sample.pdf', 'index.md', 'sub/deep.md'])

const note = readNote(vault, 'index.md')
assert.match(note.content, /Transformer/)
assert.throws(() => readNote(vault, '../outside.md'), /非法|超出/)

const created = createNote(vault, '新笔记.md', '# 新笔记\n\n')
assert.equal(created.path, '新笔记.md')
assert.throws(() => createNote(vault, '新笔记.md'), error => error.code === 'ALREADY_EXISTS')

const saved = saveNote(vault, '新笔记.md', '# 新笔记\n\n第一版正文。\n', created.mtimeMs)
assert.match(saved.content, /第一版正文/)
assert.throws(() => saveNote(vault, '新笔记.md', 'stale', created.mtimeMs), error => error.code === 'STALE')

const excerpt = appendExcerpt(vault, '新笔记.md', 'The dominant sequence transduction models\nare based on attention.', { kind: 'pdf', path: 'book/sample.pdf', page: 2 }, '重点')
assert.match(excerpt.content, /来源：《book\/sample\.pdf》第 2 页/)
assert.match(excerpt.content, /我的笔记.*重点/)

const anno = addAnnotation(vault, 'book/sample.pdf', {
  page: 2, text: 'sequence transduction', rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], color: 'yellow', note: '序列转导',
})
assert.equal(listAnnotations(vault, 'book/sample.pdf').length, 1)
assert.equal(listAnnotations(vault).length, 1)
assert.equal(updateAnnotation(vault, 'book/sample.pdf', anno.id, { note: '更新后的备注', color: 'green' }).color, 'green')
assert.equal(listAnnotations(vault)[0].note, '更新后的备注')
assert.equal(deleteAnnotation(vault, 'book/sample.pdf', anno.id).id, anno.id)
assert.equal(listAnnotations(vault).length, 0)

const search = searchVault(vault, 'attention')
assert.ok(search.hits.some(hit => hit.path === 'sub/deep.md'))
const info = overview(vault)
assert.equal(info.counts.notes, 3)
assert.equal(info.counts.pdfs, 1)

const pdf = await readPdfText(vault, 'book/sample.pdf', 1, 1)
assert.equal(pdf.numPages, 2)
assert.equal(pdf.startPage, 1)
assert.equal(pdf.endPage, 1)
assert.match(pdf.pages[0].text, /Attention Is All You Need/i)

assert.equal(createFolder(vault, '新目录/子目录').path, '新目录/子目录')
assert.equal(fs.statSync(path.join(vault, '新目录', '子目录')).isDirectory(), true)
assert.equal(renamePath(vault, 'sub/deep.md', '新目录/子目录/deep.md').path, '新目录/子目录/deep.md')
assert.equal(fs.existsSync(path.join(vault, '新目录', '子目录', 'deep.md')), true)
assert.equal(fs.existsSync(path.join(vault, 'sub', 'deep.md')), false)

const movedAnnotation = addAnnotation(vault, 'book/sample.pdf', {
  page: 1, text: 'Attention', rects: [{ x: .1, y: .1, w: .2, h: .02 }], color: 'blue',
})
assert.equal(renamePath(vault, 'book', 'books').path, 'books')
assert.ok(listAnnotations(vault).some(item => item.path === 'books/sample.pdf' && item.id === movedAnnotation.id))
assert.equal(deletePath(vault, 'books').path, 'books')
assert.equal(fs.existsSync(path.join(vault, 'books')), false)
assert.equal(listAnnotations(vault).some(item => item.path.startsWith('books/')), false)
assert.ok(fs.readdirSync(path.join(vault, '.ainotes', 'learning', 'trash')).length > 0)
assert.equal(deletePath(vault, '新笔记.md').path, '新笔记.md')
assert.equal(fs.existsSync(path.join(vault, '新笔记.md')), false)

const article = htmlToArticle('<html><head><title>测试文章</title><script>bad()</script></head><body><article><h1>标题</h1><p>第一段&amp;内容。</p><p>第二段内容。</p></article></body></html>', 'fallback')
assert.equal(article.title, '测试文章')
assert.match(article.text, /第一段&内容/)
assert.doesNotMatch(article.text, /bad\(\)/)

const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end('<html><head><title>本地网页</title></head><body><main><h1>本地网页</h1><p>这是供插件测试使用的本地正文。</p></main></body></html>')
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
try {
  const address = server.address()
  const fetched = await fetchWebArticle(`http://127.0.0.1:${address.port}/article`)
  assert.equal(fetched.title, '本地网页')
  assert.match(fetched.text, /供插件测试使用/)
} finally {
  await new Promise(resolve => server.close(resolve))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log('Host core tests passed: scan, note I/O, conflict guard, excerpts, annotations, search, PDF text, web reader.')
