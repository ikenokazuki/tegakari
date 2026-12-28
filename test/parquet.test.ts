import { afterAll, expect, test } from 'bun:test'
import { loader } from '../tools/fetch'
import { modelImages } from '../tools/parquet'

const table = `${import.meta.dir}/fixtures/pairs.parquet`, size = Bun.file(table).size
let asked: string[] = [], cut = 0, whole = false
/** データ集の代わり。はじめの場所は、期限つきの別の場所へ送る */
const server = Bun.serve({ port: 0, async fetch(request) {
  const { pathname } = new URL(request.url), range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('range') ?? '')
  if (pathname === '/table') return Response.redirect('/signed')
  if (whole || !range) return new Response(await Bun.file(table).bytes())
  asked.push(range[0])
  if (cut && !--cut) return new Response('', { status: 503 })
  const [from, to] = [+range[1]!, Math.min(+range[2]!, size - 1)]
  return new Response(await Bun.file(table).slice(from, to + 1).bytes(), { status: 206, headers: { 'content-range': `bytes ${from}-${to}/${size}` } })
} })
afterAll(() => server.stop(true))
const read = (match: RegExp) => modelImages(`${server.url}table`, match, loader((url, init) => fetch(url, init), 0))
const text = (list: Awaited<ReturnType<typeof read>>) => list.map(({ model, bytes }) => [model, new TextDecoder('latin1').decode(bytes).replace(/\.+$/, ''), bytes.length])

test('名前の合うモデルごとに、画像を 1 枚ずつ取り出す。画像は、要る所だけを読む', async () => {
  asked = []
  expect(text(await read(/alpha/i))).toEqual([['Alpha 1', 'Alpha 1#0-1\xff', 1500], ['Alpha 2', 'Alpha 2#1-2\xff', 1500]])
  expect(asked.length).toBeGreaterThan(3)
  expect(await read(/none/)).toEqual([])
})
test('途中で失敗したら、そこだけをやり直す', async () => {
  cut = 3
  expect(await read(/gamma/i)).toHaveLength(1)
  expect(cut).toBe(0)
})
test('一部だけを返さない相手からは、全体を受け取らずにやめる', async () => {
  whole = true
  await expect(read(/gamma/i)).rejects.toThrow('range')
  whole = false
})
