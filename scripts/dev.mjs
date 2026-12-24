// 开发启动脚本：先起 Vite dev server，再拉起 Electron
import { spawn } from 'node:child_process'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const PORT = 5173
const URL = `http://localhost:${PORT}`

function waitForServer(url, tries = 120) {
  return new Promise((resolve, reject) => {
    const tick = (n) => {
      if (n <= 0) return reject(new Error('Vite dev server 启动超时'))
      http
        .get(url, (res) => {
          res.resume()
          resolve()
        })
        .on('error', () => setTimeout(() => tick(n - 1), 300))
    }
    tick(tries)
  })
}

const vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
})

let electron = null

waitForServer(URL)
  .then(() => {
    const electronBin = require('electron')
    electron = spawn(electronBin, ['.'], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, VITE_DEV_SERVER_URL: URL },
    })
    electron.on('close', () => {
      vite.kill()
      process.exit(0)
    })
  })
  .catch((err) => {
    console.error(err.message)
    vite.kill()
    process.exit(1)
  })

process.on('SIGINT', () => {
  if (electron) electron.kill()
  vite.kill()
  process.exit(0)
})
