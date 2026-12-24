import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const pluginDir = path.resolve(here, '..')
const projectDir = path.resolve(pluginDir, '../..')
const clientDir = path.join(pluginDir, 'src/client')
const resolver = createRequire(import.meta.url)

function inlineKatexCss() {
  const katexDir = path.join(projectDir, 'node_modules/katex')
  let css = fs.readFileSync(path.join(katexDir, 'dist/katex.min.css'), 'utf8')
  css = css.replace(/url\(fonts\/([^)]+?\.woff2)\)/g, (_match, file) => {
    const bytes = fs.readFileSync(path.join(katexDir, 'dist/fonts', file))
    return `url(data:font/woff2;base64,${bytes.toString('base64')})`
  })
  const target = path.join(clientDir, 'generated-katex-css.js')
  fs.writeFileSync(target, `export default ${JSON.stringify(css)}\n`, 'utf8')
}

const rawTextPlugin = {
  name: 'ainotes-raw-text',
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, args => {
      const request = args.path.slice(0, -4)
      const resolved = request.startsWith('.') ? path.resolve(args.resolveDir, request) : resolver.resolve(request)
      return { path: resolved, namespace: 'raw-text' }
    })
    b.onLoad({ filter: /.*/, namespace: 'raw-text' }, args => ({
      contents: `export default ${JSON.stringify(fs.readFileSync(args.path, 'utf8'))}`,
      loader: 'js',
    }))
  },
}

inlineKatexCss()

const result = await build({
  entryPoints: [path.join(clientDir, 'index.jsx')],
  outfile: path.join(pluginDir, '.client-built.cjs'),
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['chrome124'],
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  external: ['react', 'react/jsx-runtime', 'react-dom'],
  loader: { '.css': 'text' },
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  plugins: [rawTextPlugin],
  logLevel: 'warning',
})

if (result.errors.length) {
  process.exitCode = 1
} else {
  const code = fs.readFileSync(path.join(pluginDir, '.client-built.cjs'), 'utf8')
  const wrapped = [
    'window.__ModuleLoader__.load({',
    `id: ${JSON.stringify('@local/ainotes-learning')},`,
    'factory: function(require) {',
    '  var module = { exports: {} };',
    '  var exports = module.exports;',
    code,
    '  return module.exports;',
    '}',
    '});',
    '',
  ].join('\n')
  fs.writeFileSync(path.join(pluginDir, 'client.js'), wrapped, 'utf8')
  fs.rmSync(path.join(pluginDir, '.client-built.cjs'), { force: true })
  const bytes = fs.statSync(path.join(pluginDir, 'client.js')).size
  console.log(`Built client.js (${(bytes / 1024 / 1024).toFixed(2)} MB)`)
}
