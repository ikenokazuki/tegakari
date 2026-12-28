import { expect, test } from 'bun:test'
import { checkLines, LINE_CELL, LINE_THRESHOLD } from '../src/index'
import { drawing, paint } from './paint'

/** 白い紙に、幅 10 の横線を 96 おきに引く。濃さは darkness が決める */
const stripes = (darkness: (x: number, y: number) => number, paper: readonly number[] = [255, 255, 255]) =>
  paint(960, 960, (x, y) => { if (y % 96 < 43 || y % 96 > 52) return paper; const v = darkness(x, y); return [v, v, v] })

test('濃さの変わらない線は 0', () => {
  const r = checkLines(stripes(() => 30))!
  expect(r.jitter).toBe(0)
  expect([r.cols, r.rows, r.map.length]).toEqual([960 / LINE_CELL, 960 / LINE_CELL, (960 / LINE_CELL) ** 2])
  expect(r.map).not.toContain(2)
  expect(r.map.filter(v => v === 1).length).toBe(r.cells)
})
test('濃さが細かく変わる線は境目を超え、場所が分かる', () => {
  const wavy = (x: number) => 40 + 14 * Math.sin(x / 7)
  expect(checkLines(stripes(wavy))!.jitter).toBeGreaterThan(LINE_THRESHOLD)
  const half = checkLines(stripes(x => x < 480 ? 40 : wavy(x)))!, cells = [...half.map]
  expect(cells.some((v, i) => v === 2 && i % half.cols >= half.cols / 2)).toBe(true)
  expect(cells.some((v, i) => v === 2 && i % half.cols < half.cols / 2 - 1)).toBe(false)
})
test('線ごとに濃さが違うだけなら 0', () => expect(checkLines(stripes((_, y) => 20 + Math.floor(y / 96) * 6))!.jitter).toBe(0))
test('人が描いたような絵は、ほとんどぶれない', async () => {
  expect(checkLines(drawing())!.jitter).toBeLessThan(1)
})
test('線のない絵、透明な背景に色の面だけの絵は null', () => {
  expect(checkLines(paint(600, 600, () => [255, 255, 255]))).toBeNull()
  expect(checkLines(paint(600, 600, (x, y) => Math.hypot(x - 300, y - 300) < 200 ? [250, 200, 120, 255] : [0, 0, 0, 0]))).toBeNull()
  expect(checkLines(paint(10, 10, () => [0, 0, 0]))).toBeNull()
})
test('小さな絵では線の数が足りないので、判断しない', () => {
  const p = drawing(370, 320), dark = { ...p, data: p.data.map((v, i) => i % 4 === 3 ? v : v === 214 || v === 244 || v === 252 ? 90 : v) } // 暗い背景に置いた形
  expect([checkLines(p), checkLines(dark)]).toEqual([null, null])
})
test('透明な背景の線も、白い紙の線と同じ', () => {
  const v = (x: number) => 40 + 14 * Math.sin(x / 7)
  expect(checkLines(stripes(v, [0, 0, 0, 0]))).toEqual(checkLines(stripes(v)))
})
