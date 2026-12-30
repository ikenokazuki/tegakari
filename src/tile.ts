import tiles from '../data/tiles.js'
import type { Pixels } from './fill.js'
import { type Plane, residual } from './pattern.js'
import { resample } from './resize.js'

/**
 * weights は、readTiles が返す値に掛ける重み。sizes は、この癖を持つ生成 AI が出す画像の大きさ。
 * crop があれば、切り抜いた画像でも升目の位置を探す。256 通りから最高の点を選ぶので、threshold より高い境目を使う
 */
export type Tile = (typeof tiles)[number]
export interface TileHit { maker: Tile['maker']; score: number; threshold: number; found: boolean }
/** 型の並び */
export const TILES: readonly Tile[] = tiles

const CELL = 16
/**
 * 使う波（升目あたりの縦と横の数）。どちらも偶数のものは 8 画素の升目の波で、どの JPEG にも出るので使わない。
 * 横が 0 か 8 で縦が 8 より大きいものは、ほかの波の裏返しなので要らない
 */
const WAVES = Array.from({ length: CELL * 9 }, (_, i) => [Math.floor(i / 9), i % 9] as const).filter(([y, x]) => (y % 2 || x % 2) && !(x % 8 === 0 && y > 8))
/** 重みの数。波ごとに実部と虚部 */
export const TILE_LENGTH = WAVES.length * 2
const COS = Float64Array.from({ length: CELL }, (_, k) => Math.cos(2 * Math.PI * k / CELL))
const LIMIT = 3 // 1 つの波だけが飛び抜けて強い絵に引きずられないように、頭打ちにする
const USUAL = .9 // 癖のない絵での、波の大きさ。これより全体に強い絵では、その分だけ点を割り引く
const MIN_SIDE = 300
const SAME = .012 // 縦横比の違いを、ここまで許す

/** 外から届いた型が、使える形か。大きさは、測るのに使うメモリーを抑えるために限る */
export const isTile = (t: Tile): boolean => t.maker === 'xai' && typeof t.name === 'string' && Number.isFinite(t.threshold) && t.threshold > 0
  && (t.crop === undefined || Number.isFinite(t.crop) && t.crop > 0) && Array.isArray(t.sizes) && t.sizes.length <= 10 && t.sizes.every(v => Array.isArray(v) && v.length === 2 && v.every(n => Number.isInteger(n) && n >= MIN_SIDE && n <= 4096))
  && Array.isArray(t.weights) && t.weights.length === TILE_LENGTH && t.weights.every(Number.isFinite)

/** 明るさ。色は使わない。色を半分の細かさで持つ JPEG では、色に 16 画素ごとの波が出る。透明な部分は白と混ぜる */
function brightness({ data, width, height }: Pixels): Plane {
  const out = new Float32Array(width * height)
  for (let k = 0, i = 0; k < out.length; k++, i += 4) {
    const alpha = data[i + 3]! / 255
    out[k] = (data[i]! * .299 + data[i + 1]! * .587 + data[i + 2]! * .114) * alpha + 255 * (1 - alpha)
  }
  return { data: out, width, height }
}

/** 16 画素の升目に区切り、波ごとに、升目どうしでそろっている強さを測る。そろっていなければ平均 0、ばらつき 1 */
function measure(p: Plane): Float32Array {
  const input = residual(p, p.width, p.height), cols = Math.floor(p.width / CELL), rows = Math.floor(p.height / CELL)
  const mean = new Float64Array(TILE_LENGTH), power = new Float64Array(WAVES.length), re = new Float64Array(CELL * 9), im = new Float64Array(CELL * 9)
  let n = 0
  for (let row = 1; row < rows - 1; row++) for (let col = 1; col < cols - 1; col++, n++) {
    for (let y = 0; y < CELL; y++) for (let kx = 0, from = (row * CELL + y) * p.width + col * CELL; kx < 9; kx++) {
      let a = 0, b = 0
      for (let x = 0; x < CELL; x++) { const v = input[from + x]!; a += v * COS[kx * x & 15]!; b -= v * COS[kx * x - 4 & 15]! }
      re[y * 9 + kx] = a; im[y * 9 + kx] = b
    }
    for (let i = 0; i < WAVES.length; i++) {
      const [ky, kx] = WAVES[i]!
      let a = 0, b = 0
      for (let y = 0; y < CELL; y++) {
        const c = COS[ky * y & 15]!, s = -COS[ky * y - 4 & 15]!, r = re[y * 9 + kx]!, m = im[y * 9 + kx]!
        a += r * c - m * s; b += r * s + m * c
      }
      mean[i * 2]! += a; mean[i * 2 + 1]! += b
      power[i]! += a * a + b * b
    }
  }
  const out = new Float32Array(TILE_LENGTH)
  for (let i = 0; i < TILE_LENGTH; i += 2) {
    const a = mean[i]! / n, b = mean[i + 1]! / n, k = Math.sqrt(n / (power[i / 2]! / n - a * a - b * b + 1e-6)), cap = Math.min(1, LIMIT / Math.max(1e-6, Math.hypot(a, b) * k))
    out[i] = a * k * cap; out[i + 1] = b * k * cap
  }
  return out
}

/** 縦横比の合う大きさに引き伸ばし、大きさごとに波を測る。型を作るときも、これを使う */
export function readTiles(pixels: Pixels, sizes: Iterable<readonly [width: number, height: number]>): Map<string, Float32Array> {
  const { width, height } = pixels, out = new Map<string, Float32Array>()
  if (Math.min(width, height) < MIN_SIDE) return out
  const p = brightness(pixels)
  for (const [w, h] of sizes) {
    const key = `${w}x${h}`
    if (out.has(key) || Math.abs(w / h / (width / height) - 1) >= SAME) continue
    out.set(key, measure(w === width && h === height ? p : { data: resample(p.data, 1, width, height, w, h, new Float32Array(w * h)), width: w, height: h }))
  }
  return out
}

/** 波が 1 画素ずれるごとに進む角度は、縦と横の波の数で決まる。256 通りの位置の点のうち、いちばん高いもの */
function bestShift(x: Float32Array, weights: readonly number[]): number {
  let best = -Infinity
  for (let at = 0; at < CELL * CELL; at++) {
    let sum = 0
    for (let i = 0; i < WAVES.length; i++) {
      const [ky, kx] = WAVES[i]!, k = ky * (at >> 4) + kx * (at & 15), c = COS[k & 15]!, s = COS[k - 4 & 15]!, a = x[i * 2]!, b = x[i * 2 + 1]!
      sum += (a * c - b * s) * weights[i * 2]! + (a * s + b * c) * weights[i * 2 + 1]!
    }
    if (sum > best) best = sum
  }
  return best
}

/** 測った波を、型と比べる。own は、画像をそのままの大きさで測った波。どの型とも比べられなければ null */
export function matchTiles(waves: ReadonlyMap<string, Float32Array>, tiles: readonly Tile[] = TILES, own?: Float32Array): TileHit | null {
  let best: TileHit | null = null
  const add = (maker: Tile['maker'], x: Float32Array, sum: number, threshold: number) => {
    const score = sum / Math.max(1, Math.sqrt(x.reduce((power, v) => power + v * v, 0) / TILE_LENGTH) / USUAL)
    if (!best || score - threshold > best.score - best.threshold) best = { maker, score, threshold, found: score >= threshold }
  }
  for (const { maker, sizes, weights, threshold, crop } of tiles) {
    for (const [w, h] of sizes) {
      const x = waves.get(`${w}x${h}`)
      if (x) add(maker, x, x.reduce((sum, v, i) => sum + v * weights[i]!, 0), threshold)
    }
    if (crop && own) add(maker, own, bestShift(own, weights), crop)
  }
  return best
}

/**
 * 16 画素の升目ごとにくり返す、生成 AI の描き方の癖を探す。切り抜いた画像は、型に crop があり、拡大も縮小もしていないときだけ見つかる。
 * どの型とも比べられなければ null
 */
export function findTile(pixels: Pixels, tiles: readonly Tile[] = TILES): TileHit | null {
  const own = [pixels.width, pixels.height] as const, waves = readTiles(pixels, [...tiles.flatMap(t => t.sizes), ...tiles.some(t => t.crop) ? [own] : []])
  return matchTiles(waves, tiles, waves.get(own.join('x')))
}
