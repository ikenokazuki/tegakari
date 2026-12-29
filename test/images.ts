import { crc32, deflateSync } from 'node:zlib'
import { Glob } from 'bun'
import { decode } from '../src/decode'
import type { Pixels } from '../src/index'

const root = `${import.meta.dir}/fixtures`
export const fixtures = (name: string) => [...new Glob(`${name}/*`).scanSync(root)].sort().map(f => `${root}/${f}`)
export const bytes = (path: string) => Bun.file(path).bytes()
export const pixels = async (b: Uint8Array) => (await decode(b)).pixels
/** 画像の一部を切り出す */
export const crop = (p: Pixels, x: number, y: number, width: number, height: number): Pixels => {
  const data = new Uint8Array(width * height * 4)
  for (let row = 0; row < height; row++) { const from = ((y + row) * p.width + x) * 4; data.set(p.data.subarray(from, from + width * 4), row * width * 4) }
  return { data, width, height }
}
/** 左右を反転する */
export const mirror = ({ data, width, height }: Pixels): Pixels => {
  const out = new Uint32Array(width * height), from = new Uint32Array(new Uint8Array(data).buffer)
  for (let i = 0; i < out.length; i++) out[i] = from[i + width - 1 - 2 * (i % width)]!
  return { data: new Uint8Array(out.buffer), width, height }
}
/** 色と形でうまった紙面に、絵を四角く貼る */
export const pasted = (p: Pixels, x: number, y: number, width: number, height: number): Pixels => {
  const data = new Uint8Array(width * height * 4)
  for (let v = 0, i = 0; v < height; v++) for (let u = 0; u < width; u++, i += 4) {
    if (u >= x && u < x + p.width && v >= y && v < y + p.height) { data.set(p.data.subarray(((v - y) * p.width + u - x) * 4, ((v - y) * p.width + u - x) * 4 + 4), i); continue }
    const disc = Math.hypot(u % 340 - 170, v % 290 - 145) < 90, band = v % 410 < 60
    data.set(disc ? [240, 130, 150, 255] : band ? [90, 160, 210, 255] : [250 - (u >> 5), 225, 120 + (v >> 5), 255], i)
  }
  return { data, width, height }
}
export const toPng = (p: Pixels) => png(p.width, p.height, new Uint8Array(p.data))

export function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), out.length - 4)
  return out
}

/** 画素から PNG を作る。channels は 4 が RGBA、1 が灰色 */
export function png(width: number, height: number, data: Uint8Array, channels: 1 | 4 = 4): Uint8Array {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4)
  head[8] = 8; head[9] = channels === 4 ? 6 : 0
  const line = width * channels, raw = Buffer.alloc((line + 1) * height)
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * line, (y + 1) * line), y * (line + 1) + 1)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', new Uint8Array(0)),
  ])
}

/** PNG の先頭の区画（IHDR）のあとに、文字の記録を足す */
export function withText(image: Uint8Array, key: string, text: string): Uint8Array {
  return Buffer.concat([image.subarray(0, 33), chunk('tEXt', Buffer.from(`${key}\0${text}`, 'latin1')), image.subarray(33)])
}
