/* 修 electron-builder 25.1.8 在 Windows 上的一个坑：
   它给 rcedit 传 `--set-version-string OriginalFilename ""`（空字符串），
   rcedit 2.6.0 遇到空值会直接报 "Fatal error: Unable to commit changes"，
   导致 exe 的版本信息和图标都写不进去，electron-builder 重试 4 次后放弃。
   这里把空值换成 exe 文件名，幂等，重复执行不会重复改。 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const target = path.join(root, 'node_modules', 'app-builder-lib', 'out', 'winPackager.js')

const BAD = '"--set-version-string", "OriginalFilename", ""'
const GOOD = '"--set-version-string", "OriginalFilename", internalName + ".exe"'

if (!fs.existsSync(target)) {
  console.log('[patch-rcedit] 没找到 app-builder-lib，跳过（还没装依赖？）')
  process.exit(0)
}

const source = fs.readFileSync(target, 'utf8')
if (source.includes(GOOD)) {
  console.log('[patch-rcedit] 已经打过补丁了')
  process.exit(0)
}
if (!source.includes(BAD)) {
  console.log('[patch-rcedit] 没找到需要改的那一行，electron-builder 可能已升级，跳过')
  process.exit(0)
}

fs.writeFileSync(target, source.replace(BAD, GOOD), 'utf8')
console.log('[patch-rcedit] 已修复 OriginalFilename 空值问题')
