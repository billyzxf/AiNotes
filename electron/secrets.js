const { app, safeStorage } = require('electron')
const path = require('path')
const fs = require('fs')

/* API Key 这类凭证单独放一个文件，和 config.json 分开：
   config.json 会被渲染进程整体读走，凭证文件永远不读给渲染进程。 */

function secretsPath() {
  return path.join(app.getPath('userData'), 'secrets.json')
}

function readAll() {
  try {
    const data = JSON.parse(fs.readFileSync(secretsPath(), 'utf8'))
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

function writeAll(data) {
  const target = secretsPath()
  const tmp = `${target}.tmp`
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, target)
}

function isAvailable() {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
}

function setSecret(key, value) {
  if (!isAvailable()) {
    throw new Error('当前系统不支持安全存储（safeStorage），无法加密保存 API Key')
  }
  const plain = String(value || '')
  if (!plain) {
    clearSecret(key)
    return true
  }
  const all = readAll()
  all[key] = safeStorage.encryptString(plain).toString('base64')
  writeAll(all)
  return true
}

function getSecret(key) {
  const raw = readAll()[key]
  if (!raw || !isAvailable()) return null
  try {
    return safeStorage.decryptString(Buffer.from(raw, 'base64'))
  } catch {
    return null
  }
}

function hasSecret(key) {
  return Boolean(readAll()[key])
}

function clearSecret(key) {
  const all = readAll()
  if (!(key in all)) return true
  delete all[key]
  writeAll(all)
  return true
}

module.exports = { setSecret, getSecret, hasSecret, clearSecret, isAvailable }
