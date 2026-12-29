import type { Pixels } from './fill.js'

export interface Rect { x: number; y: number; width: number; height: number }
type Size = Pick<Rect, 'width' | 'height'>

/** 大きさ from の画像での範囲を、大きさ to の画像での範囲に直す。端を丸めてから幅を求めるので、画像からはみ出さない */
export function rescale({ x, y, width, height }: Rect, from: Size, to: Size): Rect {
  const h = (v: number) => Math.round(v * to.width / from.width), v = (n: number) => Math.round(n * to.height / from.height)
  return { x: h(x), y: v(y), width: h(x + width) - h(x), height: v(y + height) - v(y) }
}

function kernel(x: number): number {
  const d = Math.abs(x)
  if (d < 1e-8) return 1
  if (d >= 3) return 0
  const p = Math.PI * d
  return 3 * Math.sin(p) * Math.sin(p / 3) / (p * p)
}
/** 出力の 1 画素ごとに、混ぜる元の画素の先頭と重み */
function weights(from: number, to: number): { start: number; w: Float32Array }[] {
  const scale = from / to, spread = Math.max(1, scale), reach = 3 * spread
  return Array.from({ length: to }, (_, i) => {
    const center = (i + .5) * scale - .5, start = Math.max(0, Math.ceil(center - reach)), end = Math.min(from - 1, Math.floor(center + reach))
    const w = Float32Array.from({ length: end - start + 1 }, (_, k) => kernel((start + k - center) / spread)), sum = w.reduce((a, b) => a + b, 0)
    return { start, w: w.map(v => v / sum) }
  })
}
/** Lanczos3 の拡大と縮小。channels は 1 画素あたりの値の数。横、縦の順にかけ、最後だけ out の型（渡さなければ 8 ビット）に丸める */
export function resample<T extends Uint8ClampedArray | Float32Array = Uint8ClampedArray>(data: ArrayLike<number>, channels: 1 | 4, width: number, height: number, toWidth: number, toHeight: number, out = new Uint8ClampedArray(toWidth * toHeight * channels) as T): T {
  if (width === toWidth && height === toHeight) { out.set(data); return out }
  const line = toWidth * channels, middle = new Float32Array(line * height)
  const across = weights(width, toWidth), down = weights(height, toHeight)
  for (let y = 0; y < height; y++) for (let x = 0; x < toWidth; x++) {
    const { start, w } = across[x]!
    for (let c = 0; c < channels; c++) {
      let sum = 0
      for (let k = 0, i = (y * width + start) * channels + c; k < w.length; k++, i += channels) sum += data[i]! * w[k]!
      middle[y * line + x * channels + c] = sum
    }
  }
  const row = new Float32Array(line)
  for (let y = 0; y < toHeight; y++) {
    const { start, w } = down[y]!
    row.fill(0)
    for (let k = 0; k < w.length; k++) {
      const v = w[k]!, from = (start + k) * line
      for (let x = 0; x < line; x++) row[x]! += middle[from + x]! * v
    }
    out.set(row, y * line)
  }
  return out
}

/** 画像を、縦横比を気にせず引き伸ばすか縮める */
export function resize({ data, width, height }: Pixels, toWidth: number, toHeight: number): Pixels {
  return { data: resample(data, 4, width, height, toWidth, toHeight), width: toWidth, height: toHeight }
}
