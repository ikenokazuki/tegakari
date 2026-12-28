import { expect, test } from 'bun:test'
import { resize } from '../src/index'

const solid = (width: number, height: number, color: number[]) => ({ data: new Uint8Array(width * height * 4).map((_, i) => color[i % 4]!), width, height })

test('同じ大きさなら、元と同じ画素の写しを返す', () => {
  const p = { data: Uint8Array.from({ length: 5 * 3 * 4 }, (_, i) => i * 7 % 256), width: 5, height: 3 }, r = resize(p, 5, 3)
  expect([...r.data]).toEqual([...p.data])
  expect(r.data).not.toBe(p.data)
})
test.each([[7, 5], [300, 11], [40, 200]])('1 色の絵は、%i×%i にしても 1 色のまま', (w, h) => {
  const color = [90, 160, 215, 255], r = resize(solid(61, 47, color), w, h)
  expect([r.width, r.height, r.data.length]).toEqual([w, h, w * h * 4])
  expect(r.data.every((v, i) => v === color[i % 4])).toBe(true)
})
test('左右の色と境目の位置が変わらない', () => {
  const p = solid(40, 20, [0, 0, 0, 255])
  for (let i = 0; i < p.data.length; i += 4) if (i / 4 % 40 >= 20) p.data.set([200, 100, 50], i)
  for (const k of [.5, 2, 3.5]) {
    const { data, width } = resize(p, 40 * k, 20 * k), at = (x: number) => [...data.subarray((width * 5 + x) * 4, (width * 5 + x) * 4 + 3)]
    expect(at(0)).toEqual([0, 0, 0])
    expect(at(width - 1)).toEqual([200, 100, 50])
    expect(at(width / 2 - 1)[0]).toBeLessThan(100)
    expect(at(width / 2)[0]).toBeGreaterThan(100)
  }
})
