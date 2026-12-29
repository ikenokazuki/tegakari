import { expect, test } from 'bun:test'
import { checkFill, checkLines, findParts, inspect, type Pixels, type Rect } from '../src/index'
import { drawing, paint, wobbly } from './paint'

/** 人が描いたような大きな紙面の、決まった場所に別の絵を置く */
function placed(art: Pixels, x: number, y: number): Pixels {
  const page = drawing(1800, 1500)
  for (let row = 0; row < art.height; row++) page.data.set(art.data.subarray(row * art.width * 4, (row + 1) * art.width * 4), ((y + row) * page.width + x) * 4)
  return page
}
const parts = (p: Pixels) => findParts(checkFill(p), checkLines(p), p)
const inside = (r: Rect, x: number, y: number, side: number, slack = 48) => r.x >= x - slack && r.y >= y - slack && r.x + r.width <= x + side + slack && r.y + r.height <= y + side + slack

test('紙面の一部に置いた、ばらついた絵の場所が分かる', async () => {
  const p = placed(wobbly(640, 640), 1000, 700), found = parts(p)
  expect(found.length).toBe(1)
  expect(inside(found[0]!, 1000, 700, 640)).toBe(true)
  expect(found[0]!.width).toBeGreaterThan(300)
  const r = await inspect(new Uint8Array(0), p)
  expect(r.clues.map(c => [c.kind, c.strength, c.where])).toEqual([['part', 'check', found[0]!]])
  expect(r.verdict).toBe('check')
})
test('人が描いたような絵を置いても、疑わない', () => expect(parts(placed(drawing(640, 640), 1000, 700))).toEqual([]))
test('離れた 2 か所は、別々に返す', () => {
  const p = placed(wobbly(560, 560), 1200, 900), q = placed(wobbly(560, 560), 40, 40)
  for (let y = 0; y < 640; y++) p.data.set(q.data.subarray(y * p.width * 4, (y * p.width + 640) * 4), y * p.width * 4)
  expect(parts(p).length).toBe(2)
})
test('絵の全体がばらついていれば、一部とは言わない', async () => {
  expect((await inspect(new Uint8Array(0), wobbly())).clues.map(c => c.kind)).toEqual(['fill', 'line'])
})
test('線のない絵、窓より小さい絵でも落ちない', () => {
  expect(parts(paint(600, 600, () => [200, 100, 90]))).toEqual([])
  expect(parts(wobbly(200, 200))).toEqual([])
  expect(parts(paint(5, 5, () => [1, 2, 3]))).toEqual([])
})
