/// <reference types="bun" />
import { inflateSync } from 'node:zlib'
import type { Pixels } from './fill.js'
import { type Decoded, DecodeError, MAX_PIXELS, reader } from './format.js'

export { type Decoded, DecodeError, MAX_PIXELS }

/** Bun.Image には生の画素を返す口がないので、出力の PNG（8 ビットの RGBA）を自分で戻す */
function unpack(png: Uint8Array): Pixels {
  const view = Buffer.from(png.buffer, png.byteOffset, png.byteLength)
  const width = view.readUInt32BE(16), height = view.readUInt32BE(20)
  if (view[24] !== 8 || view[25] !== 6 || view[28] !== 0) throw new Error('unexpected PNG layout')
  const parts: Buffer[] = []
  for (let at = 8; at < view.length;) {
    const size = view.readUInt32BE(at)
    if (view.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(view.subarray(at + 8, at + 8 + size))
    at += size + 12
  }
  const raw = inflateSync(Buffer.concat(parts)), line = width * 4, data = new Uint8Array(line * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (line + 1)]!, from = y * (line + 1) + 1, to = y * line
    for (let x = 0; x < line; x++) {
      const left = x >= 4 ? data[to + x - 4]! : 0, up = y ? data[to + x - line]! : 0
      let guess = 0
      if (filter === 1) guess = left
      else if (filter === 2) guess = up
      else if (filter === 3) guess = left + up >> 1
      else if (filter === 4) {
        const corner = x >= 4 && y ? data[to + x - line - 4]! : 0, p = left + up - corner
        const a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner)
        guess = a <= b && a <= c ? left : b <= c ? up : corner
      }
      data[to + x] = raw[from + x]! + guess
    }
  }
  return { data, width, height }
}

export async function withBun(bytes: Uint8Array, maxSide: number): Promise<Decoded> {
  const open = () => new Bun.Image(bytes, { maxPixels: MAX_PIXELS }), { width, height } = await open().metadata()
  const pixels = unpack(await open().resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 1 }).bytes())
  const turned = width > height !== pixels.width > pixels.height && width !== height // metadata は、回転を直す前の大きさを返す
  return { pixels, original: turned ? { width: height, height: width } : { width, height } }
}

/** decode.ts と同じことを、Bun の機能だけでする。sharp を読み込む行がないので、sharp を入れずに 1 つのファイルにまとめられる */
export const decode = reader(withBun)
