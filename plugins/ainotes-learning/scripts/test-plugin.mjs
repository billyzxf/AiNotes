import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(here, '../../..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ainotes-learning-plugin-test-'))
const vault = path.join(tmp, 'vault')
fs.mkdirSync(vault, { recursive: true })
fs.copyFileSync(path.join(projectRoot, 'demo-notes', '样例论文.pdf'), path.join(vault, 'paper.pdf'))
fs.writeFileSync(path.join(vault, 'index.md'), '# 索引\n\n学习 Transformer。\n', 'utf8')

const tools = new Map()
const sections = []
let route = null
let disposers = []
const ctx = {
  effect(fn, label) {
    const dispose = fn()
    if (typeof dispose === 'function') disposers.push(dispose)
    return () => {}
  },
  webServer: { register(value) { route = value; return () => { route = null } } },
  tools: { register(definition) { tools.set(definition.name, definition); return () => tools.delete(definition.name) } },
  systemPrompt: { section(section) { sections.push(section); return () => {} } },
  on() { return () => {} },
  get() { return undefined },
}
apply(ctx, { vaultRoot: vault })
assert.equal(route.path, '/ainotes-api')
assert.deepEqual([...tools.keys()].sort(), ['learning_annotations', 'learning_overview', 'learning_read_pdf', 'learning_search'])
assert.equal(sections.length, 1)
assert.match(sections[0].text(), /当前学习笔记库/)
assert.match(sections[0].text(), /learning_overview/)

const overview = await tools.get('learning_overview').execute({}, {})
assert.equal(overview.counts.notes, 1)
assert.equal(overview.counts.pdfs, 1)
assert.match(tools.get('learning_overview').output.render({}, overview)[0].text, /paper\.pdf/)
const found = await tools.get('learning_search').execute({ query: 'Transformer' }, {})
assert.equal(found.hits[0].path, 'index.md')
const pdfText = await tools.get('learning_read_pdf').execute({ path: 'paper.pdf', startPage: 1, endPage: 1 }, {})
assert.match(pdfText.pages[0].text, /Attention Is All You Need/i)
assert.match(tools.get('learning_read_pdf').output.render({}, pdfText)[0].text, /第 1 页/)

const server = http.createServer((req, res) => route.handler(req, res))
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`
async function call(method, args) {
  const response = await fetch(`${origin}/ainotes-api/rpc`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, args }),
  })
  return { status: response.status, body: await response.json() }
}
try {
  const state = await call('state', {})
  assert.equal(state.status, 200)
  assert.equal(state.body.ok, true)
  assert.equal(state.body.value.vault, vault)
  assert.equal(state.body.value.files.length, 2)

  const note = await call('readNote', { path: 'index.md' })
  assert.match(note.body.value.content, /Transformer/)
  const created = await call('createNote', { path: '笔记/新建.md' })
  assert.equal(created.status, 200)
  const saved = await call('saveNote', { path: '笔记/新建.md', content: '# 新建\n\n正文\n', expectedMtimeMs: created.body.value.mtimeMs })
  assert.equal(saved.status, 200)
  const stale = await call('saveNote', { path: '笔记/新建.md', content: 'stale', expectedMtimeMs: created.body.value.mtimeMs })
  assert.equal(stale.status, 409)
  assert.equal(stale.body.error.code, 'STALE')

  const added = await call('addPdfAnnotation', {
    path: 'paper.pdf',
    annotation: { page: 1, text: 'Attention Is All You Need', rects: [{ x: .1, y: .1, w: .4, h: .03 }], color: 'yellow' },
  })
  assert.equal(added.status, 200)
  const updated = await call('updatePdfAnnotation', { path: 'paper.pdf', id: added.body.value.id, patch: { note: '核心论文', color: 'green' } })
  assert.equal(updated.body.value.color, 'green')
  const listed = await call('state', {})
  assert.equal(listed.body.value.annotations.length, 1)
  const toolAnnotations = await tools.get('learning_annotations').execute({ path: 'paper.pdf' }, {})
  assert.equal(toolAnnotations.count, 1)
  assert.equal(toolAnnotations.annotations[0].note, '核心论文')
  const appended = await call('appendExcerpt', {
    target: '笔记/新建.md', text: 'Attention Is All You Need', source: { kind: 'pdf', path: 'paper.pdf', page: 1 }, note: '标题',
  })
  assert.equal(appended.status, 200)
  assert.match(appended.body.value.content, /来源：《paper\.pdf》第 1 页/)

  const pdfResponse = await fetch(`${origin}/ainotes-api/file?vault=${encodeURIComponent(vault)}&path=paper.pdf`)
  assert.equal(pdfResponse.status, 200)
  assert.equal(pdfResponse.headers.get('content-type'), 'application/pdf')
  assert.ok((await pdfResponse.arrayBuffer()).byteLength > 1000)
  const blocked = await fetch(`${origin}/ainotes-api/file?vault=${encodeURIComponent(vault)}&path=../secret.txt`)
  assert.equal(blocked.status, 400)
  const deleted = await call('deletePdfAnnotation', { path: 'paper.pdf', id: added.body.value.id })
  assert.equal(deleted.status, 200)

  const invalid = await call('not-a-method', {})
  assert.equal(invalid.status, 404)
  const web = await call('fetchWeb', { url: 'ftp://example.com' })
  assert.equal(web.status, 400)
} finally {
  await new Promise(resolve => server.close(resolve))
  for (const dispose of disposers.reverse()) { try { dispose() } catch {} }
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log('Plugin tests passed: activation, four tools, RPC CRUD, conflict guard, PDF bytes, path traversal guard.')
