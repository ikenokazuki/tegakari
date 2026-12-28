import type { Pixels } from './fill.js'
import { check, type Decoded, DecodeError, MAX_PIXELS } from './format.js'
import { resize } from './resize.js'

export { type Decoded, DecodeError, MAX_PIXELS }

/** decode.ts と同じことを、ブラウザの機能だけでする。Worker の中でも動く */
export async function decode(bytes: Uint8Array, maxSide = 2048): Promise<Decoded> {
  const type = check(bytes)
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
    .catch(() => { throw new DecodeError('unreadable') })
  const { width, height } = bitmap
  if (width * height > MAX_PIXELS) throw new DecodeError('too-large')
  const g = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!g) throw new DecodeError('too-large')

  // 追跡を防ぐために、読み戻した画素へ雑音を足すブラウザがある。塗りの検査が狂うので、先に確かめる
  const sample = [90, 160, 215, 255]
  g.fillStyle = `rgb(${sample.slice(0, 3)})`
  g.fillRect(0, 0, width, height)
  if (g.getImageData(0, 0, Math.min(width, 64), Math.min(height, 64)).data.some((v, i) => v !== sample[i % 4])) throw new DecodeError('altered')

  g.clearRect(0, 0, width, height)
  g.drawImage(bitmap, 0, 0)
  bitmap.close()
  const full: Pixels = { data: g.getImageData(0, 0, width, height).data, width, height }, k = maxSide / Math.max(width, height)
  return { pixels: k < 1 ? resize(full, Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))) : full, original: { width, height } }
}
