import { expect, test } from 'bun:test'
import { findTile, inspect, loadTemplates, PATTERN_LENGTH, type Pixels, resize, TEMPLATES, type Tile, TILES } from '../src/index'
import { bytes, crop, fixtures, pixels } from './images'
import { drawing } from './paint'

/** tile の重みから、その癖そのものの絵を作って重ねる */
function mark(p: Pixels, { weights }: Pick<Tile, 'weights'>, strength = 3): Pixels {
  const cell = new Float64Array(256), data = new Uint8Array(p.data)
  for (let i = 0, ky = 0; ky < 16; ky++) for (let kx = 0; kx <= 8; kx++) {
    if (ky % 2 === 0 && kx % 2 === 0 || kx % 8 === 0 && ky > 8) continue
    for (let k = 0; k < 256; k++) { const a = 2 * Math.PI * (ky * (k >> 4) + kx * (k & 15)) / 16; cell[k]! += weights[i]! * Math.cos(a) - weights[i + 1]! * Math.sin(a) }
    i += 2
  }
  const most = Math.max(...cell.map(Math.abs))
  for (let k = 0; k < data.length; k++) if (k % 4 < 3) {
    const at = k >> 2, y = Math.floor(at / p.width), v = strength * cell[(y % 16) * 16 + at % p.width % 16]! / most
    data[k] = Math.max(0, Math.min(255, Math.round(data[k]! * .9 + 10 + v)))
  }
  return { ...p, data }
}
const [w, h] = TILES[0]!.sizes[0]!, plain = resize(drawing(), w, h), { crop: _crop, ...fixed } = TILES[0]!

test.each(TILES.map(t => [t.name, t] as const))('%s の癖を重ねた絵で見つかる。縮めても見つかる', (_, tile) => {
  const [w, h] = tile.sizes[0]!, marked = mark(resize(drawing(), w, h), tile)
  expect(findTile(marked)).toMatchObject({ maker: 'xai', found: true, threshold: tile.threshold })
  expect(findTile(resize(marked, Math.round(w * .8), Math.round(h * .8)))!.found).toBe(true)
})
test('癖のない絵と、位置のずれた癖では見つからない', () => {
  expect(findTile(plain)!.found).toBe(false)
  const marked = mark(plain, TILES[0]!)
  expect(findTile(resize(crop(marked, 5, 3, w - 40, h - 40), w, h))!.found).toBe(false)
})
test('縦横比の合う大きさがなく、切り抜きも探さない型だけなら、調べない', () => {
  expect(findTile(resize(plain, 1000, 700), [fixed])).toBeNull()
  expect(findTile(resize(plain, 200, 200))).toBeNull() // 小さすぎる
})
test('crop のある型は、切り抜いた画像でも、升目の位置を探して見つける。境目は crop', () => {
  const cut = crop(mark(plain, TILES[0]!), 37, 21, 700, 515)
  expect(findTile(cut)).toMatchObject({ maker: 'xai', found: true, threshold: TILES[0]!.crop })
  expect(findTile(cut, [fixed])).toBeNull()
  expect(findTile(crop(plain, 37, 21, 700, 515))!.found).toBe(false)
})
test('1.5K と 2K の、横長と縦長の比率をすべて調べる', () => {
  const ratios = [[1, 1], [4, 3], [3, 2], [16, 9], [2, 1], [19.5, 9], [20, 9], [21, 9], [5, 2]].flatMap(([a, b]) => [a! / b!, b! / a!])
  for (const name of ['grok-2', 'grok-2k']) {
    const sizes = TILES.filter(t => t.name === name || t.name === `${name}-wide`).flatMap(t => t.sizes)
    for (const r of ratios) expect(sizes.some(([w, h]) => w % 16 === 0 && h % 16 === 0 && Math.abs(w / h / r - 1) < .005)).toBe(true)
  }
})
test('配った版の 0.3.0 も読める形にする。0.3.0 は、大きさが 10 個を超える型を受け取らない', () => {
  for (const t of TILES) expect(t.sizes.length).toBeLessThanOrEqual(10)
})
test('人の絵では見つからない', async () => {
  for (const f of fixtures('human').slice(0, 20)) {
    const p = await pixels(await bytes(f)), side = Math.min(p.width, p.height)
    expect(findTile(crop(p, 0, 0, side, side))!.found).toBe(false)
  }
})
test('ほかの型を渡すと、組み込みの型の代わりに使う', () => {
  const other: Tile = { ...TILES[0]!, name: 'other', weights: TILES[0]!.weights.map((v, i) => i % 3 ? -v : v) }, marked = mark(plain, other)
  expect(findTile(marked, [other])!.found).toBe(true)
  expect(findTile(marked)!.found).toBe(false)
})
test('手がかりは要確認。ほかの会社の模様が見つかった画像では、調べない', async () => {
  const none = new Uint8Array(0), r = await inspect(none, mark(plain, TILES[0]!))
  expect(r.tile!.found).toBe(true)
  expect(r.clues.find(c => c.kind === 'tile')).toMatchObject({ strength: 'check', text: expect.stringContaining('Grok'), where: null })
  expect((await inspect(none, plain)).clues).toEqual([])
  expect((await inspect(none, await pixels(await bytes(fixtures('google')[0]!)))).tile).toBeNull()
  const templates = { list: TEMPLATES.slice(0, 1), data: (await loadTemplates()).slice(0, PATTERN_LENGTH), tiles: [] }
  expect((await inspect(none, mark(plain, TILES[0]!), { templates })).tile).toBeNull()
})
