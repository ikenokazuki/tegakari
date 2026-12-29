import { expect, test } from 'bun:test'
import { checkLines, inspect, type Pixels, type Rect } from '../src/index'
import { measureFill } from '../src/fill'
import { findParts } from '../src/parts'
import { drawing, paint, placed, wobbly } from './paint'

const parts = (p: Pixels) => findParts(measureFill(p), checkLines(p), p)
const inside = (r: Rect, x: number, y: number, side: number, slack = 48) => r.x >= x - slack && r.y >= y - slack && r.x + r.width <= x + side + slack && r.y + r.height <= y + side + slack

test('紙面の一部に置いた、ばらついた絵の場所が分かる', async () => {
  const p = placed(wobbly(640, 640), 1000, 700), found = parts(p)
  expect(found.length).toBe(1)
  expect(inside(found[0]!, 1000, 700, 640)).toBe(true)
  expect(found[0]!.width).toBeGreaterThan(300)
  const r = await inspect(new Uint8Array(0), p)
  expect(r.clues.map(c => [c.kind, c.strength, c.where])).toEqual([['part', 'check', found[0]!]])
  expect(r.verdict).toBe('check')
  expect(r.fill).not.toHaveProperty('turns') // 途中の値は、結果に混ぜない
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
