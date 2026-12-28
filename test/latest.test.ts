import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { decode } from '../src/decode'
import { inspect, latestTemplates, loadTemplates, PATTERN_LENGTH, TEMPLATES, type TemplateSet } from '../src/index'
import { packLatest } from '../tools/templates'
import { bytes, fixtures } from './images'

const builtIn: TemplateSet = { list: TEMPLATES, data: await loadTemplates() }
/** 型を 1 つに減らしたもの。中身も内蔵の型とは違う */
const google: TemplateSet = { list: TEMPLATES.slice(0, 1), data: builtIn.data.slice(0, PATTERN_LENGTH) }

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

const manifest = async () => await Bun.file(`${dir}/templates.json`).json() as { list: { maker: string; name: string; sizes: number[][] }[]; sha256: string }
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
