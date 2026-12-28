// invisible-watermark（MIT、https://github.com/ShieldMnt/invisible-watermark）の dwtDct の読み取りの処理を、Python から書き直したもの
import type { Pixels } from './fill.js'

/** match は、既知の値とビットが一致した割合 */
export interface Watermark { name: 'Stable Diffusion XL' | 'FLUX.2' | 'Stable Diffusion 1'; match: number }

const KNOWN: readonly { name: Watermark['name']; bits: string }[] = [
  { name: 'Stable Diffusion XL', bits: '101100111110110010010000011110111011000110011110' },
  { name: 'FLUX.2', bits: '001010101111111010000111100111001111010100101110' },
  { name: 'Stable Diffusion 1', bits: Array.from('StableDiffusionV1', c => c.charCodeAt(0).toString(2).padStart(8, '0')).join('') },
]
const BLOCK = 8
const SCALE = 36
const MIN_MATCH = .9

/** 縮小前の画素を渡す。区画ごとに 1 ビットが入っているので、縮小すると読めなくなる */
export function readWatermark({ data, width, height }: Pixels): Watermark | null {
  if (width * height < 256 * 256) return null

  // OpenCV の BGR2YUV と同じ丸めの U 成分
  const u = (x: number, y: number) => {
    const i = (y * width + x) * 4, b = data[i + 2]!
    const luma = Math.round(.299 * data[i]! + .587 * data[i + 1]! + .114 * b)
    return Math.min(255, Math.max(0, Math.round((b - luma) * .492) + 128))
  }
  const cols = Math.floor(width / BLOCK), rows = Math.floor(height / BLOCK)
  const blocks = new Uint8Array(cols * rows)
  for (let i = 0; i < blocks.length; i++) {
    const left = i % cols * BLOCK, top = Math.floor(i / cols) * BLOCK
    let peak = 0 // 最初の 1 つを除いた最大。U は 0 以上なので、本家の絶対値の処理は要らない
    for (let k = 1; k < 16; k++) {
      const x = left + k % 4 * 2, y = top + (k >> 2) * 2
      peak = Math.max(peak, (u(x, y) + u(x + 1, y) + u(x, y + 1) + u(x + 1, y + 1)) / 2)
    }
    blocks[i] = peak % SCALE > SCALE / 2 ? 1 : 0
  }

  let best: Watermark | null = null
  for (const { name, bits } of KNOWN) {
    const ones = new Uint32Array(bits.length), total = new Uint32Array(bits.length)
    blocks.forEach((b, i) => { ones[i % bits.length]! += b; total[i % bits.length]!++ })
    const same = [...bits].filter((b, i) => (ones[i]! / total[i]! * 255 > 127) === (b === '1')).length
    const match = same / bits.length
    if (match >= MIN_MATCH && match > (best?.match ?? 0)) best = { name, match }
  }
  return best
}
