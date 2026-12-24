/**
 * 生成应用图标（build/icon.ico + build/icon.png），不依赖任何三方库。
 * 纯 JS 手绘 256px 画布后多倍超采样降采样，输出标准 ICO（32 位 DIB 多尺寸）。
 *
 * 运行：node scripts/make-icon.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT, 'build')

const SS = 4 // 超采样倍数

/* ---------------- 基础绘制（RGBA、非预乘） ---------------- */

function makeCanvas(size) {
  return { w: size, h: size, data: new Float64Array(size * size * 4) }
}

function blend(cv, x, y, r, g, b, a) {
  if (a <= 0 || x < 0 || y < 0 || x >= cv.w || y >= cv.h) return
  const i = (y * cv.w + x) * 4
  const d = cv.data
  const da = d[i + 3]
  const outA = a + da * (1 - a)
  if (outA <= 0) return
  d[i] = (r * a + d[i] * da * (1 - a)) / outA
  d[i + 1] = (g * a + d[i + 1] * da * (1 - a)) / outA
  d[i + 2] = (b * a + d[i + 2] * da * (1 - a)) / outA
  d[i + 3] = outA
}

function hexToRgb(hex) {
  const v = parseInt(hex.replace('#', ''), 16)
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

function fillRoundRect(cv, x, y, w, h, radius, colorFn) {
  const x0 = Math.max(0, Math.floor(x))
  const y0 = Math.max(0, Math.floor(y))
  const x1 = Math.min(cv.w - 1, Math.ceil(x + w))
  const y1 = Math.min(cv.h - 1, Math.ceil(y + h))

  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const cx = px + 0.5
      const cy = py + 0.5
      // 圆角判定：距离最近的圆角圆心
      const nx = Math.min(Math.max(cx, x + radius), x + w - radius)
      const ny = Math.min(Math.max(cy, y + radius), y + h - radius)
      const dx = cx - nx
      const dy = cy - ny
      const inside = dx * dx + dy * dy <= radius * radius
      if (!inside) continue
      const c = colorFn(px / cv.w, py / cv.h)
      blend(cv, px, py, c[0], c[1], c[2], c[3] ?? 1)
    }
  }
}

function fillCircle(cv, cx, cy, r, rgb, alpha = 1) {
  const x0 = Math.max(0, Math.floor(cx - r - 1))
  const x1 = Math.min(cv.w - 1, Math.ceil(cx + r + 1))
  const y0 = Math.max(0, Math.floor(cy - r - 1))
  const y1 = Math.min(cv.h - 1, Math.ceil(cy + r + 1))
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const dx = px + 0.5 - cx
      const dy = py + 0.5 - cy
      if (dx * dx + dy * dy <= r * r) blend(cv, px, py, rgb[0], rgb[1], rgb[2], alpha)
    }
  }
}

function fillThickLine(cv, x1, y1, x2, y2, width, rgb, alpha = 1) {
  const half = width / 2
  const x0 = Math.max(0, Math.floor(Math.min(x1, x2) - half - 1))
  const xe = Math.min(cv.w - 1, Math.ceil(Math.max(x1, x2) + half + 1))
  const y0 = Math.max(0, Math.floor(Math.min(y1, y2) - half - 1))
  const ye = Math.min(cv.h - 1, Math.ceil(Math.max(y1, y2) + half + 1))

  const vx = x2 - x1
  const vy = y2 - y1
  const len2 = vx * vx + vy * vy || 1

  for (let py = y0; py <= ye; py++) {
    for (let px = x0; px <= xe; px++) {
      const cx = px + 0.5
      const cy = py + 0.5
      let t = ((cx - x1) * vx + (cy - y1) * vy) / len2
      t = Math.min(1, Math.max(0, t))
      const dx = cx - (x1 + t * vx)
      const dy = cy - (y1 + t * vy)
      if (dx * dx + dy * dy <= half * half) blend(cv, px, py, rgb[0], rgb[1], rgb[2], alpha)
    }
  }
}

/* ---------------- 画面内容 ---------------- */

const TOP = hexToRgb('#5b86f8')
const BOTTOM = hexToRgb('#2b4ecc')

function drawIcon(size) {
  const S = size * SS
  const cv = makeCanvas(S)

  // 背景：圆角矩形 + 对角渐变
  fillRoundRect(cv, 0, 0, S, S, S * 0.225, (u, v) => {
    const t = Math.min(1, Math.max(0, (u + v) / 2))
    return [
      TOP[0] + (BOTTOM[0] - TOP[0]) * t,
      TOP[1] + (BOTTOM[1] - TOP[1]) * t,
      TOP[2] + (BOTTOM[2] - TOP[2]) * t,
      1,
    ]
  })

  // 顶部高光，让图标更有体积感
  fillRoundRect(cv, S * 0.08, S * 0.05, S * 0.84, S * 0.42, S * 0.18, () => [255, 255, 255, 0.1])

  // 白色 N 字标
  const white = [255, 255, 255]
  const t = S * 0.088
  const left = S * 0.275
  const right = S * 0.725
  const top = S * 0.255
  const bottom = S * 0.745

  fillThickLine(cv, left + t / 2, top + t / 2, left + t / 2, bottom - t / 2, t, white)
  fillThickLine(cv, right - t / 2, top + t / 2, right - t / 2, bottom - t / 2, t, white)
  fillThickLine(cv, left + t / 2, top + t * 0.35, right - t / 2, bottom - t * 0.35, t * 0.94, white)

  // 右下角小圆点：暗示「AI 补全」的灵感火花
  fillCircle(cv, S * 0.795, S * 0.78, S * 0.045, [255, 226, 122], 1)

  return downsample(cv, SS, size)
}

/* 预乘加权降采样，避免边缘出现黑边 */
function downsample(cv, factor, size) {
  const out = new Uint8ClampedArray(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < factor; sy++) {
        for (let sx = 0; sx < factor; sx++) {
          const i = ((y * factor + sy) * cv.w + (x * factor + sx)) * 4
          const sa = cv.data[i + 3]
          r += cv.data[i] * sa
          g += cv.data[i + 1] * sa
          b += cv.data[i + 2] * sa
          a += sa
        }
      }
      const n = factor * factor
      const o = (y * size + x) * 4
      if (a > 0) {
        out[o] = Math.round(r / a)
        out[o + 1] = Math.round(g / a)
        out[o + 2] = Math.round(b / a)
        out[o + 3] = Math.round((a / n) * 255)
      }
    }
  }
  return out
}

/* ---------------- PNG 编码 ---------------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buf) {
  let c = -1
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function encodePng(rgba, size) {
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0 // filter: none
    Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/* ---------------- ICO 编码（32 位 DIB，多尺寸） ---------------- */

function encodeDibEntry(rgba, size) {
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  header.writeUInt32LE(0, 16)
  header.writeUInt32LE(size * size * 4, 20)

  // 像素数据：BGRA，自下而上
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    const srcRow = (size - 1 - y) * size * 4
    for (let x = 0; x < size; x++) {
      const s = srcRow + x * 4
      const d = (y * size + x) * 4
      pixels[d] = rgba[s + 2]
      pixels[d + 1] = rgba[s + 1]
      pixels[d + 2] = rgba[s]
      pixels[d + 3] = rgba[s + 3]
    }
  }

  // AND 掩码：全 0（交给 alpha 通道），每行按 4 字节对齐
  const maskRow = Math.ceil(size / 32) * 4
  const mask = Buffer.alloc(maskRow * size)

  return Buffer.concat([header, pixels, mask])
}

function encodeIco(images) {
  const count = images.length
  const dir = Buffer.alloc(6 + count * 16)
  dir.writeUInt16LE(0, 0)
  dir.writeUInt16LE(1, 2)
  dir.writeUInt16LE(count, 4)

  let offset = dir.length
  const blobs = []
  images.forEach((img, idx) => {
    const blob = encodeDibEntry(img.rgba, img.size)
    const p = 6 + idx * 16
    dir[p] = img.size >= 256 ? 0 : img.size
    dir[p + 1] = img.size >= 256 ? 0 : img.size
    dir[p + 2] = 0
    dir[p + 3] = 0
    dir.writeUInt16LE(1, p + 4)
    dir.writeUInt16LE(32, p + 6)
    dir.writeUInt32LE(blob.length, p + 8)
    dir.writeUInt32LE(offset, p + 12)
    offset += blob.length
    blobs.push(blob)
  })

  return Buffer.concat([dir, ...blobs])
}

/* ---------------- 主流程 ---------------- */

fs.mkdirSync(OUT_DIR, { recursive: true })

const SIZES = [16, 24, 32, 48, 64, 128, 256]
const images = SIZES.map((size) => ({ size, rgba: drawIcon(size) }))

const ico = encodeIco(images)
fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), ico)

const png = encodePng(images[images.length - 1].rgba, 256)
fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), png)

// 窗口/任务栏图标：打进 electron 目录，随应用一起分发
const ELECTRON_ASSETS = path.join(ROOT, 'electron', 'assets')
fs.mkdirSync(ELECTRON_ASSETS, { recursive: true })
fs.writeFileSync(path.join(ELECTRON_ASSETS, 'icon.png'), png)

console.log(`icon.ico  ${(ico.length / 1024).toFixed(1)} KB  (${SIZES.join(', ')})`)
console.log(`icon.png  ${(png.length / 1024).toFixed(1)} KB  (256x256)`)
console.log('electron/assets/icon.png 已同步')
