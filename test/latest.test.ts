import { afterAll, beforeAll, beforeEach, expect, setSystemTime, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import lists from '../data/trust.js'
import { latestTrust } from '../src/c2pa'
import { decode } from '../src/decode'
import { inspect, latestTemplates, loadTemplates, PATTERN_LENGTH, TEMPLATES, type TemplateSet, type Tile, TILES } from '../src/index'
import { packLatest } from '../tools/templates'
import { bytes, fixtures } from './images'

const builtIn: TemplateSet = { list: TEMPLATES, data: await loadTemplates(), tiles: TILES }
/** 型を 1 つに減らしたもの。中身も内蔵の型とは違う */
const google: TemplateSet = { list: TEMPLATES.slice(0, 1), data: builtIn.data.slice(0, PATTERN_LENGTH), tiles: TILES.slice(0, 1) }

let dir: string, server: Bun.Server<undefined>, url: string, asked: string[] = [], count = 0
let answer: (path: string) => Response | Promise<Response> = path => new Response(Bun.file(`${dir}/${path}`))
const normal = answer
beforeAll(async () => {
  dir = await mkdtemp(`${tmpdir()}/latest-`)
  server = Bun.serve({ port: 0, fetch(request) {
    const path = new URL(request.url).pathname.split('/').at(-1)!
    asked.push(path)
    return answer(path)
  } })
})
beforeEach(() => { asked = []; answer = normal; url = `${server.url}${count++}/templates.json` }) // 試験ごとに、覚えている型を分ける
afterAll(async () => { server.stop(true); await rm(dir, { recursive: true }) })

test('配られている型を取ってきて、期限までは覚えておく', async () => {
  await packLatest(google, dir)
  const [a, b] = await Promise.all([latestTemplates({ url }), latestTemplates({ url })]) // 同時に呼んでも、取りに行くのは 1 回
  expect(a).toEqual(google)
  expect(b).toBe(a)
  expect(await latestTemplates({ url })).toBe(a)
  expect(asked.length).toBe(2)
  const { pixels, original } = await decode(await bytes(fixtures('google')[0]!))
  expect((await inspect(new Uint8Array(), pixels, { original, templates: a })).pattern).toMatchObject({ maker: 'google', found: true })
})
test('期限を過ぎたら確かめ直し、変わっていれば替える。中身が同じなら、一覧だけを読む', async () => {
  await packLatest(builtIn, dir)
  expect(await latestTemplates({ url, maxAge: 0 })).toEqual(builtIn)
  expect(asked).toEqual(['templates.json'])
  await packLatest(google, dir)
  expect(await latestTemplates({ url, maxAge: 0 })).toEqual(google)
})
test('升目の癖だけが変わったときも替える。一覧に癖の型がなければ、内蔵のものを使う', async () => {
  const tiles = TILES.map(t => ({ ...t, threshold: 9 }))
  await packLatest({ ...builtIn, tiles }, dir)
  expect((await latestTemplates({ url, maxAge: 0 })).tiles).toEqual(tiles)
  expect(asked).toEqual(['templates.json'])
  await packLatest({ list: builtIn.list, data: builtIn.data }, dir)
  expect(await latestTemplates({ url, maxAge: 0 })).toEqual(builtIn)
})

test('4K の画像の大きさが型に入っても、受け取る', async () => {
  const list = TEMPLATES.map((t, i) => i ? t : { ...t, sizes: [...t.sizes, [5504, 3072] as const] })
  await packLatest({ ...builtIn, list }, dir)
  expect((await latestTemplates({ url, maxAge: 0 })).list).toEqual(list)
})

const manifest = async () => await Bun.file(`${dir}/templates.json`).json() as { list: { maker: string; name: string; sizes: number[][] }[]; sha256: string; tiles: { -readonly [K in keyof Tile]: unknown }[] }
const json = (change: (m: Awaited<ReturnType<typeof manifest>>) => unknown) => async (path: string) => {
  if (path !== 'templates.json') return normal(path)
  const m = await manifest()
  return Response.json(change(m) ?? m)
}
const body = (change: (b: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>) => async (path: string) =>
  path === 'templates.json' ? normal(path) : new Response(change(await Bun.file(`${dir}/${path}`).bytes()))
test.each<[string, typeof answer]>([
  ['届かない', () => new Response('', { status: 404 })],
  ['返事が来ない', () => new Promise(() => {})],
  ['一覧が JSON ではない', () => new Response('<html>')],
  ['一覧が null', () => new Response('null')],
  ['知らない会社の型', json(m => { m.list[0]!.maker = 'someone' })],
  ['大きさが数ではない', json(m => { m.list[0]!.sizes[0] = [1024, NaN] })],
  ['大きさが 0', json(m => { m.list[0]!.sizes[0] = [1024, 0] })],
  ['型の数が合わない', json(m => { m.list.push(m.list[0]!) })],
  ['型がない', json(m => { m.list = [] })],
  ['ほかの場所を指す', json(m => { m.sha256 = '../x' })],
  ['癖の型が知らない会社', json(m => { m.tiles[0]!.maker = 'someone' })],
  ['癖の型の重みが足りない', json(m => { m.tiles[0]!.weights = [1, 2] })],
  ['癖の型の重みが数ではない', json(m => { m.tiles[0]!.weights = TILES[0]!.weights.map(() => null) })],
  ['癖の型の境目が 0', json(m => { m.tiles[0]!.threshold = 0 })],
  ['癖の型の大きさが、とても大きい', json(m => { m.tiles[0]!.sizes = [[90000, 90000]] })],
  ['癖の型の大きさが、小さすぎる', json(m => { m.tiles[0]!.sizes = [[40, 40]] })],
  ['癖の型の境目が文字', json(m => { m.tiles[0]!.threshold = '5' })],
  ['癖の型の、切り抜きの境目が文字', json(m => { m.tiles[0]!.crop = '5' })],
  ['癖の型の、切り抜きの境目が 0', json(m => { m.tiles[0]!.crop = 0 })],
  ['ハッシュが違う', json(m => { m.sha256 = 'a'.repeat(64) })],
  ['中身が途中で切れた', body(b => b.subarray(0, 5000))],
  ['中身が 1 か所違う', body(b => { const raw = Bun.gunzipSync(b); raw[9]! ^= 1; return Bun.gzipSync(raw) })],
  ['中身が長すぎる', body(() => Bun.gzipSync(new Uint8Array(PATTERN_LENGTH * 90)))],
])('%s ときは、直前の型か内蔵の型で続ける', async (_, broken) => {
  await packLatest(google, dir)
  const errors: unknown[] = [], options = { url, maxAge: 0, timeout: 300, onError: (e: unknown) => errors.push(e) }
  answer = broken
  expect(await latestTemplates(options)).toEqual(builtIn)
  answer = normal
  expect(await latestTemplates(options)).toEqual(google)
  await packLatest(builtIn, dir) // 中身も替わっていないと、取りに行かない
  answer = broken
  expect(await latestTemplates(options)).toEqual(google)
  expect(errors.length).toBe(2)
})

test('C2PA の発行元のリストも、取ってきて覚えておく', async () => {
  const next = { ...lists, c2pa: lists.interim }
  answer = () => Response.json(next)
  const [a, b] = await Promise.all([latestTrust({ url }), latestTrust({ url })])
  expect(a).toEqual(next)
  expect(b).toBe(a)
  expect(await latestTrust({ url })).toBe(a)
  expect(asked.length).toBe(1)
})
const trust = (change: (pem: string) => unknown) => () => Response.json({ ...lists, c2pa: change(lists.c2pa) })
test.each<[string, () => Response]>([
  ['届かない', () => new Response('', { status: 404 })],
  ['JSON ではない', () => new Response('<html>')],
  ['null', () => new Response('null')],
  ...Object.keys(lists).map(name => [`1 つ足りない（${name}）`, () => Response.json({ ...lists, [name]: undefined })] as [string, () => Response]),
  ['文字ではない', trust(pem => [pem])],
  ['空', trust(() => '')],
  // 証明書が 1 枚でも壊れていると、署名を読む部品は、例外を出さずにリストを丸ごと無視するか、その後ろを読まない
  ['途中で切れた', trust(pem => pem.slice(0, -300))],
  ['1 文字抜けた', trust(pem => pem.replace('MIIC', 'MIC'))],
  ['1 行抜けた', trust(pem => pem.replace(/(\n.{64})\n.{64}\n/, '$1\n'))],
  ['末尾の = が抜けた', trust(pem => pem.replace(/=+\n-----END/, '\n-----END'))],
  ['証明書の始まりが前の行とつながった', trust(pem => pem.replace('\n-----BEGIN', '-----BEGIN'))],
  ['長すぎる', trust(pem => pem.repeat(30))],
])('発行元のリストが %s ときは、直前のリストか内蔵のリストで続ける', async (_, broken) => {
  const errors: unknown[] = [], next = { ...lists, c2pa: lists.interim }, options = { url, maxAge: 0, onError: (e: unknown) => errors.push(e) }
  answer = broken
  expect(await latestTrust(options)).toEqual(lists)
  answer = () => Response.json(next)
  expect(await latestTrust(options)).toEqual(next)
  answer = broken
  expect(await latestTrust(options)).toEqual(next)
  expect(errors.length).toBe(2)
})
test('1 日たつまで確かめ直さない。取ってこられなければ、1 時間後に確かめ直す', async () => {
  const now = Date.now(), after = async (minutes: number) => { setSystemTime(now + minutes * 60_000); await latestTrust({ url }); return asked.length }
  try {
    answer = () => Response.json(lists)
    expect([await after(0), await after(1439), await after(1441)]).toEqual([1, 1, 2])
    answer = () => new Response('', { status: 503 })
    expect([await after(2882), await after(2941), await after(2943)]).toEqual([3, 3, 4])
  } finally { setSystemTime() }
})
