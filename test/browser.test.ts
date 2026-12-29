import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createReader } from '../src/c2pa'
import { decode } from '../src/decode'
import { inspect, latestTemplates, loadTemplates, TEMPLATES, TILES } from '../src/index'
import { buildSite } from '../tools/site'
import { bytes, fixtures, pasted, pixels, toPng, withText } from './images'
import { drawing, wobbly } from './paint'

const plain = toPng(drawing(700, 600)), files: Record<string, Uint8Array> = {
  'plain.png': plain, 'wobbly.png': toPng(wobbly()), 'label.png': withText(plain, 'XML:com.adobe.xmp', 'trainedAlgorithmicMedia'),
  'ChatGPT Image Dec 27, 2026.png': plain, 'broken.png': plain.subarray(0, 900), 'text.txt': new TextEncoder().encode('こんにちは'),
  'signed.png': await bytes(fixtures('c2pa').find(f => f.endsWith('google.png'))!),
  'google.jpg': await bytes(fixtures('google').find(f => f.endsWith('nb3.jpg'))!), 'openai.jpg': await bytes(fixtures('openai')[0]!),
}
let dir: string, server: Bun.Server<undefined>, view: Bun.WebView
const errors: unknown[] = [], outside: string[] = []

beforeAll(async () => {
  dir = await mkdtemp(`${tmpdir()}/site-`)
  await buildSite(dir)
  server = Bun.serve({ port: 0, fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname).slice(1)
    if (path.startsWith('try/')) return new Response(files[path.slice(4)] as Uint8Array<ArrayBuffer>)
    if (request.method !== 'GET') outside.push(path)
    return new Response(Bun.file(`${dir}/${path || 'index.html'}`))
  } })
  view = new Bun.WebView({ width: 390, height: 844, console: (type, ...args) => type === 'error' && errors.push(args), backend: {
    type: 'chrome', url: false, argv: ['--no-sandbox'], // 場所を変えるときは、環境変数 BUN_CHROME_PATH
  } })
  await view.navigate(`${server.url}`)
})
afterAll(async () => { view?.close(); server?.stop(true); await rm(dir, { recursive: true }) })

/** 画像を 1 枚入れて、画面に出た結果を読む */
async function put(name: string) {
  return JSON.parse(await view.evaluate<string>(`(async () => {
    const files = new DataTransfer(), input = document.querySelector('input[type=file]')
    files.items.add(new File([await (await fetch('try/' + encodeURIComponent(${JSON.stringify(name)}))).blob()], ${JSON.stringify(name)}))
    document.body.dataset.state = ''
    input.files = files.files
    input.dispatchEvent(new Event('change'))
    while (!['done', 'failed'].includes(document.body.dataset.state)) await new Promise(r => setTimeout(r, 50))
    const text = s => document.querySelector(s).innerText
    return JSON.stringify({ verdict: document.querySelector('#verdict').className, clues: [...document.querySelectorAll('#clues li')].map(v => v.innerText), status: text('#status'), details: text('#details'), wide: document.documentElement.scrollWidth > innerWidth })
  })()`)) as { verdict: string; clues: string[]; status: string; details: string; wide: boolean }
}

test('ブラウザでも Bun と同じ判定になり、画像を外へ送らない', async () => {
  const read = await createReader(await Bun.file(new URL(import.meta.resolve('@contentauth/c2pa-wasm/c2pa.wasm'))).arrayBuffer())
  const seen: string[] = []
  for (const name of ['plain.png', 'wobbly.png', 'label.png', 'ChatGPT Image Dec 27, 2026.png', 'signed.png', 'google.jpg', 'openai.jpg']) {
    const b = files[name]!, { pixels, original } = await decode(b), here = await inspect(b, pixels, { name, original, signature: await read(b) }), there = await put(name)
    expect([name, there.verdict, there.clues.length]).toEqual([name, here.verdict, here.clues.length])
    seen.push(there.verdict)
    if (name === 'signed.png') expect(there.details).toContain('Google LLC')
    if (name.startsWith('ChatGPT')) expect(there.details).toMatch(/^記録\s+なし\s/) // ファイル名は、画像の中の記録ではない
    expect(there.wide).toBe(false)
  }
  expect(seen).toEqual(['none', 'check', 'evidence', 'strong', 'evidence', 'strong', 'strong'])
  expect(outside).toEqual([])
  // ページの決まりとして、外への通信を止めている。Worker にも同じ決まりがかかる
  const probe = `addEventListener('securitypolicyviolation', e => done(e.effectiveDirective)); fetch('https://example.com/', { mode: 'no-cors' }).then(() => done('sent'), () => {})`
  expect(await view.evaluate<string>(`new Promise(done => { ${probe} })`)).toBe('connect-src')
  expect(await view.evaluate<string>(`new Promise(done => { new Worker(URL.createObjectURL(new Blob([${JSON.stringify(`const done = v => postMessage(v); ${probe}`)}]))).onmessage = e => done(e.data) })`)).toBe('connect-src')
})
test('画像の一部だけで見つかったときは、その範囲を切り出して見せる', async () => {
  const art = await pixels(files['google.jpg']!)
  files['pasted.png'] = toPng(pasted(art, 200, 120, art.width + 500, art.height + 300))
  expect((await put('pasted.png')).verdict).toBe('strong')
  const [count, shape, red] = JSON.parse(await view.evaluate<string>(`(() => {
    const all = document.querySelectorAll('#clues canvas'), c = all[0], d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let red = 0; for (let i = 0; i < d.length; i += 4) red += d[i]
    return JSON.stringify([all.length, c.width / c.height, red / (d.length / 4)])
  })()`)) as number[]
  expect(count).toBe(1)
  expect(shape!).toBeCloseTo(art.width / art.height, 1)
  expect(Math.abs(red! - Uint8Array.from(art.data).reduce((sum, v, i) => i % 4 ? sum : sum + v, 0) / (art.data.length / 4))).toBeLessThan(3)
  await put('google.jpg')
  expect(await view.evaluate<number>(`document.querySelectorAll('#clues canvas').length`)).toBe(0)
})
test('試用ページと一緒に、最新の型も配る', async () => {
  const errors: unknown[] = []
  expect(await latestTemplates({ url: `${server.url}data/v1/templates.json`, onError: e => errors.push(e) })).toEqual({ list: TEMPLATES, data: await loadTemplates(), tiles: TILES })
  expect(errors).toEqual([])
})
test('読めない画像では理由を出し、次の画像はまた調べられる', async () => {
  errors.length = 0
  expect((await put('broken.png')).status).toContain('読めません')
  expect((await put('text.txt')).status).toContain('JPEG、PNG、WebP')
  expect((await put('plain.png')).verdict).toBe('none')
  expect(errors).toEqual([])
})
