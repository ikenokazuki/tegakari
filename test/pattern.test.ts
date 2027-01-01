import { expect, test } from 'bun:test'
import { matchPattern, PATTERN_LENGTH, type Pixels, readSpectrum } from '../src/index'
import { flipSpectrum } from '../src/pattern'
import { mirror } from './images'
import { paint } from './paint'

const points = Array.from({ length: 40 }, (_, i) => ({
  y: (i * 97) % 401 - 200, x: 20 + (i * 53) % 200, re: i % 2 ? 100 : -60, im: i % 3 ? 80 : -100,
}))
const template = new Int8Array(PATTERN_LENGTH)
for (const { y, x, re, im } of points) template.set([re, im], ((y + 250) * 251 + x) * 2)

const COS = Array.from({ length: 1024 }, (_, k) => Math.cos(2 * Math.PI * k / 1024))

/** 灰色のざらつきに、型の模様を amp の強さで足す。h と y0 は、1024 の高さから切り抜いた範囲 */
function make(amp: number, h = 1024, y0 = 0): Pixels {
  let seed = 1
  return paint(1024, h, (x, y) => {
    seed = Math.imul(seed, 48271) % 2147483647
    let v = 128 + (seed >>> 8) % 7 - 3
    if (amp) for (const p of points) {
      const k = p.y * (y + y0) + p.x * x // sin(k) は、4 分の 1 周ずらした cos
      v += amp * (COS[k & 1023]! * p.re + COS[k - 256 & 1023]! * p.im) / 100
    }
    v = Math.round(v)
    return [v, v, v]
  })
}
const at = (p: Pixels, shift?: { x?: number; y?: number }) => matchPattern(readSpectrum(p), template, shift)

test('左右を反転した画像の波は、元の画像の波から計算できる', () => {
  const p = make(.1), a = readSpectrum(mirror(p)), b = flipSpectrum(readSpectrum(p))
  expect(Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))).toBeLessThan(1e-4)
})
test('入れた模様を見つける', () => expect(at(make(.1))).toBeGreaterThan(20)) // 試作では 35.0
test('模様がなければ低い', () => {
  const plain = make(0)
  expect(Math.abs(at(plain))).toBeLessThan(3) // 試作では -0.2
  expect(at(plain, { y: 324 })).toBeLessThan(5) // 試作では 2.8
  expect(at(plain, { x: 324, y: 324 })).toBeLessThan(6)
})
test('縦に切り抜いた画像は、ずらすと見つかる', () => {
  const p = make(.1, 700, 200)
  expect(at(p)).toBeLessThan(5) // 試作では 2.7
  expect(at(p, { y: 324 })).toBeGreaterThan(20) // 試作では 34.8
  expect(at(p, { y: 199 })).toBeLessThan(at(p, { y: 200 })) // 200 が正しい位置
})
test('横に切り抜いた画像も、ずらすと見つかる', () => {
  const whole = make(.1)
  const p = paint(700, 1024, (x, y) => [...whole.data.subarray((y * 1024 + x + 200) * 4, (y * 1024 + x + 200) * 4 + 4)])
  expect(at(p)).toBeLessThan(5)
  expect(at(p, { x: 324 })).toBeGreaterThan(20)
})
test('四辺を切り取った画像は、縦と横を同時にずらすと見つかる', () => {
  const whole = make(.1)
  const p = paint(800, 700, (x, y) => [...whole.data.subarray(((y + 90) * 1024 + x + 150) * 4, ((y + 90) * 1024 + x + 150) * 4 + 4)])
  const best = at(p, { x: 224, y: 324 })
  expect(best).toBeGreaterThan(20)
  expect(at(p, { x: 150, y: 90 })).toBe(best) // 150 と 90 が正しい位置
  for (const short of [{ x: 149, y: 324 }, { x: 224, y: 89 }, { x: 224 }, { y: 324 }]) expect(at(p, short)).toBeLessThan(best - 1)
})
test('ざらつきの強い面が大半でも、静かな面の模様で見つかる', () => {
  let seed = 7
  const quiet = make(.03), p = paint(1024, 1024, (x, y) => {
    seed = Math.imul(seed, 48271) % 2147483647
    const v = quiet.data[(y * 1024 + x) * 4]! + (y < 900 ? (seed >>> 8) % 121 - 60 : 0)
    return [v, v, v]
  })
  expect(at(p)).toBeGreaterThan(6) // 試作では 9.8。周りのばらつきで割らないと 2.0
})
test('色味だけの乱れには、模様が埋もれない', () => {
  // JPEG と WebP は色味を粗く保存するので、圧縮した画像では色味が乱れる。明るさが変わらない向きに、赤と緑を動かす
  let seed = 3
  const gray = make(.03), p = paint(1024, 1024, (x, y) => {
    seed = Math.imul(seed, 48271) % 2147483647
    const v = gray.data[(y * 1024 + x) * 4]!, n = (seed >>> 8) % 41 - 20
    return [Math.round(v - n * .587 / .299), v + n, v]
  })
  expect(at(p)).toBeGreaterThan(15) // 緑だけを使うと 4.7
})
test('単色は 0', () => expect(at(paint(1024, 1024, () => [200, 200, 200]))).toBe(0))
test('大きすぎれば例外', () => expect(() => readSpectrum(paint(1025, 10, () => [0, 0, 0]))).toThrow(RangeError))
test('型の長さが違えば例外', () => expect(() => matchPattern(new Float32Array(PATTERN_LENGTH), new Int8Array(3))).toThrow(RangeError))
