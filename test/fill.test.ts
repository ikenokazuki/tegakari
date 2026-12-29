import { expect, test } from 'bun:test'
import { checkFill, CORE_THRESHOLD, FILL_THRESHOLD, RIPPLE_THRESHOLD } from '../src/index'
import { paint } from './paint'

const wobble = (x: number, y: number) => ((x / 12 | 0) * 7 + (y / 12 | 0) * 13) % 3 // 区画ごとに 0〜2

test('単色の面は 1', () => {
  const r = checkFill(paint(240, 240, () => [247, 200, 100]))
  expect(r.whole).toEqual({ ratio: 1, pairs: 760 })
  expect(r.core).toBeCloseTo(324 / 400)
  expect([r.cols, r.rows]).toEqual([20, 20])
  expect(r.map.every(v => v === 1)).toBe(true)
})
test('区画ごとに少しずれる面は境目を下回り、地図が 2 になる', () => {
  const r = checkFill(paint(240, 240, (x, y) => [240 + wobble(x, y), 200, 100]))
  expect(r.whole!.ratio).toBeLessThan(FILL_THRESHOLD)
  expect(r.core).toBeLessThan(CORE_THRESHOLD)
  expect(r.map).toContain(2)
})
test('なだらかに変わる色と、行ったり来たりする色を区別する', () => {
  const smooth = checkFill(paint(600, 240, x => [150 + Math.floor(x / 12), 200, 100])), back = checkFill(paint(600, 240, (x, y) => [240 + wobble(x, y), 200, 100]))
  expect(smooth.whole!.ratio).toBeLessThan(FILL_THRESHOLD) // 隣と違うことだけでは、区別できない
  expect(smooth.ripple).toEqual({ ratio: 0, pairs: 50 * 18 + 48 * 20 })
  expect(back.ripple!.ratio).toBeGreaterThan(RIPPLE_THRESHOLD)
  expect(checkFill(paint(60, 60, () => [200, 100, 90])).ripple).toBeNull()
})
test('単色の面がなければ判定しない', () => {
  const r = checkFill(paint(240, 240, (x, y) => [(x * 37 + y * 91) % 256, (x * 53) % 256, (y * 71) % 256]))
  expect(r.whole).toBeNull()
  expect(r.map.every(v => v === 0)).toBe(true)
})
test('透明な画素を含む区画は調べない', () => {
  const r = checkFill(paint(240, 240, x => [247, 200, 100, x < 120 ? 0 : 255]))
  expect(r.map[0]).toBe(0)
  expect(r.whole!.pairs).toBe(370)
})
test('白と黒は全体の計算に入れない', () => {
  expect(checkFill(paint(240, 240, () => [255, 255, 255])).whole).toBeNull()
  expect(checkFill(paint(240, 240, () => [0, 0, 0])).whole).toBeNull()
})
test('色見本に近い面だけを別に測る', () => {
  const p = paint(240, 240, (x, y) => x < 120 ? [230 + wobble(x, y), 150, 150] : [90, 200, 90])
  const r = checkFill(p, [[230, 150, 150]])
  expect(r.palette!.ratio).toBeLessThan(0.75)
  expect(r.palette!.ratio).toBeLessThan(r.whole!.ratio)
  expect(checkFill(p, [[10, 10, 200]]).palette).toBeNull()
})
test('白に近い色見本でも、白い紙は測らない', () => {
  const pale = [[240, 238, 236]] as const
  const r = checkFill(paint(240, 240, (x, y) => x < 96 ? [238 + wobble(x, y), 238, 236] : [255, 255, 255]), pale)
  expect(r.palette!.ratio).toBeLessThan(0.75)
  expect(checkFill(paint(240, 240, () => [255, 255, 255]), pale).palette).toBeNull()
})
test('区画より小さい画像でも落ちない', () => {
  expect(checkFill(paint(5, 5, () => [1, 2, 3])).whole).toBeNull()
})
test('単色の区画の割合は、透明な所を除いて数える', () => {
  const half = (x: number, y: number) => x < 120 ? [200, 180, 90] : [(x * 37 + y * 91) % 256, 0, 0]
  expect(checkFill(paint(240, 240, half)).flat).toBe(.5)
  expect(checkFill(paint(240, 240, (x, y) => y < 120 ? [0, 0, 0, 0] : half(x, y))).flat).toBe(.5)
  expect(checkFill(paint(240, 240, () => [0, 0, 0, 0])).flat).toBe(0)
})
