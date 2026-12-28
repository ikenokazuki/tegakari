import { expect, test } from 'bun:test'
import { findTile, loadTemplates, PATTERN_LENGTH, type Pixels, resize, type Size, TEMPLATES, type Tile } from '../src/index'
import { readTiles } from '../src/tile'
import { rebuildTile } from '../tools/tiles'
import { type Entry, type Source, watch } from '../tools/watch'
import { bytes, fixtures, pixels, toPng } from './images'

const human = await Promise.all(fixtures('human').slice(0, 16).map(async f => pixels(await bytes(f))))
/** 決まった乱数の 16×16 の並び */
function cell(seed: number): number[] {
  let s = seed
  return Array.from({ length: 256 }, () => { s = Math.imul(s ^ s >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return (s >>> 16) % 5 - 2 })
}
/** i 番目の絵を size の大きさにして、16 画素ごとにくり返す模様を重ねる */
function picture(i: number, [w, h]: Size, mark?: readonly number[]): Uint8Array {
  const p: Pixels = resize(human[i % human.length]!, w, h)
  for (let k = 0; k < p.data.length; k += 4) {
    const at = k >> 2, v = mark ? mark[Math.floor(at / w) % 16 * 16 + at % w % 16]! : 0, a = p.data[k + 3]! / 255
    for (let c = k; c < k + 3; c++) p.data[c] = Math.max(0, Math.min(255, (p.data[c]! * a + 255 * (1 - a)) * .8 + 24 + v + i % 7))
    p.data[k + 3] = 255
  }
  return toPng(p)
}
const SMALL: Size = [512, 512], OLD = cell(1), NEW = cell(2)
const waves = async (n: number, mark: readonly number[]) => Promise.all(Array.from({ length: n }, async (_, i) => readTiles(await pixels(picture(i, SMALL, mark)), [SMALL]).get('512x512')!))
const old: Tile = { maker: 'xai', name: 'grok', sizes: [SMALL], threshold: 4, weights: rebuildTile(await waves(6, OLD)) }

const xai: Source = { id: 'x', maker: 'xai', model: 'X', template: 'grok', repo: 'a/x', files: '^\\d+\\.parquet$', license: 'CC BY 4.0', models: 'grok', least: .3 }
const google: Source = { id: 'g', maker: 'google', model: 'G', template: 'google', repo: 'a/g', files: '^\\d+\\.png$', license: 'MIT', fixed: true }
const names = Array.from({ length: 60 }, (_, i) => `${i + 1}`)
const get = async (url: string) => url.includes('/api/')
  ? Response.json({ sha: 'abc', lastModified: '2027-01-08T05:00:00.000Z', siblings: names.map(n => ({ rfilename: n + (url.endsWith('/x') ? '.parquet' : '.png') })) })
  : new Response(picture(+/(\d+)\.png$/.exec(url)![1]!, SMALL) as Uint8Array<ArrayBuffer>)
const rates = { images: 40, flat: 20, record: 0, pattern: .6, fill: 0, line: 0, any: 1 }
const before = (id: string, over: Partial<Entry> = {}): Entry => ({ id, date: '2027-01-03', newest: '60.parquet', rates, ...over })
/** 切り抜きを試す時間を省くため、模様の型の大きさは 1 つにする */
const templates = { list: [{ ...TEMPLATES[0]!, sizes: [SMALL] }], data: (await loadTemplates()).slice(0, PATTERN_LENGTH), tiles: [old] }, asked: string[] = []
/** 表の代わり。make は、モデルごとに画像を作る */
const run = (make: Record<string, (n: number) => Uint8Array>, previous = [before('x'), before('g', { newest: '60.png' })], people = human.slice(0, 2).map(toPng)) => {
  asked.length = 0
  return watch({
    get, now: new Date('2027-01-10T00:00:00Z'), set: templates, sources: [xai, google], previous, human: people, look: 32, more: 80, least: 40,
    table: async (url, match) => { asked.push(url); return Object.entries(make).filter(([m]) => match.test(m)).map(([model, f]) => ({ model, bytes: f(+/(\d+)\.parquet$/.exec(url)![1]!) })) },
  })
}

test('データ集が変わっていなければ、何も測らない', async () => {
  const same = [before('x', { date: '2027-01-09' }), before('g')]
  expect(await run({}, same)).toEqual({ report: same, notices: [], changes: [], set: null })
  expect((await run({}, [before('x', { date: '2027-01-08' }), before('g')])).report[0]).not.toMatchObject({ date: '2027-01-08' }) // 測った日のうちに変わったかもしれないので、同じ日なら測る
  expect(asked.length).toBeGreaterThan(0)
})
test('癖が見つかっている間は、割合だけを書き直す', async () => {
  const r = await run({ 'Grok 1': n => picture(n, SMALL, OLD), Other: n => picture(n, SMALL) })
  expect(r).toMatchObject({ notices: [], changes: [], set: null, report: [{ id: 'x', date: '2027-01-10', newest: '60.parquet', rates: { images: 8, pattern: 1 } }, before('g', { newest: '60.png' })] })
})
test('癖の違うモデルが増えたら、前の型を残したまま、型を 1 つ足す', async () => {
  const r = await run({ 'Grok 1': n => picture(n, SMALL, OLD), 'Grok 2': n => picture(n, SMALL, NEW) })
  expect(r.notices).toEqual([])
  expect(r.changes).toEqual([{ id: 'x', before: 0, added: true, check: { human: 0, others: 0, kept: [], held: expect.any(Number) } }])
  expect(r.changes[0]!.check.held).toBeGreaterThan(.8)
  expect([r.set!.list, r.set!.data]).toEqual([templates.list, templates.data])
  expect(r.set!.tiles).toEqual([old, { maker: 'xai', name: 'grok-2027-01', sizes: [SMALL], threshold: expect.any(Number), weights: expect.any(Array) }])
  expect(findTile(await pixels(picture(3, SMALL, NEW)), r.set!.tiles)!.found).toBe(true)
  expect(findTile(await pixels(picture(3, SMALL)), r.set!.tiles)!.found).toBe(false)
  expect(r.report[0]!.rates.pattern).toBeGreaterThan(.8) // 足した型で測り直した割合
  // 測り直すのは、型を作るのに使っていない表だけ。はじめに 8 つ、型を作るのに 20、測り直すのに 7 つ
  const [made, again] = [asked.slice(8, 28), asked.slice(28)]
  expect(again).toHaveLength(7)
  expect(again.every(u => made.indexOf(u) % 3 === 0)).toBe(true)
})
test('人の絵でも見つかる型は、足さずに知らせる', async () => {
  const r = await run({ 'Grok 2': n => picture(n, SMALL, NEW) }, undefined, [picture(0, SMALL, NEW)])
  expect([r.set, r.changes]).toEqual([null, []])
  expect(r.notices).toMatchObject([{ kind: 'rebuild', id: 'x', tried: [{ human: 1 }] }])
})
test('癖のないモデルが増えたら、型を足さずに知らせる', async () => {
  const r = await run({ 'Grok 1': n => picture(n, SMALL, OLD), 'Grok 3': n => picture(n, SMALL) })
  expect([r.set, r.changes]).toEqual([null, []])
  expect(r.notices).toMatchObject([{ kind: 'rebuild', id: 'x', pattern: 0, tried: [{ human: 0 }] }])
})
