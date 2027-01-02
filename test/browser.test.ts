import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import lists from '../data/trust.js'
import { createReader, latestTrust } from '../src/c2pa'
import { decode } from '../src/decode'
import { inspect, latestTemplates, loadTemplates, TEMPLATES, TILES } from '../src/index'
import { buildSite } from '../tools/site'
import { bytes, fixtures, pasted, pixels, toPng, withText } from './images'
import { drawing, wobbly } from './paint'

const plain = toPng(drawing(700, 600)), files: Record<string, Uint8Array> = {
  'plain.png': plain, 'wobbly.png': toPng(wobbly()), 'label.png': withText(plain, 'XML:com.adobe.xmp', 'trainedAlgorithmicMedia'),
  'ChatGPT Image Dec 27, 2026.png': plain, 'broken.png': plain.subarray(0, 900), 'white.png': toPng({ data: new Uint8Array(600 * 600 * 4).fill(255), width: 600, height: 600 }), 'text.txt': new TextEncoder().encode('こんにちは'),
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
    return JSON.stringify({ verdict: document.querySelector('#verdict').className, title: document.querySelector('#verdict h2')?.innerText, legend: [...document.querySelectorAll('#legend > div')].map(v => v.innerText), now: [...document.querySelectorAll('#legend [aria-current=true]')].map(v => [v.className, v.innerText]), clues: [...document.querySelectorAll('#clues li')].map(v => v.innerText), status: text('#status'), details: text('#details'), wide: document.documentElement.scrollWidth > innerWidth })
  })()`)) as { verdict: string; title?: string; legend: string[]; now: [string, string][]; clues: string[]; status: string; details: string; wide: boolean }
}

test('ブラウザでも Bun と同じ判定になり、画像を外へ送らない', async () => {
  const read = await createReader(await Bun.file(new URL(import.meta.resolve('@contentauth/c2pa-wasm/c2pa.wasm'))).arrayBuffer())
  const seen: string[] = []
  for (const name of ['plain.png', 'wobbly.png', 'label.png', 'ChatGPT Image Dec 27, 2026.png', 'signed.png', 'google.jpg', 'openai.jpg']) {
    const b = files[name]!, { pixels, original } = await decode(b), here = await inspect(b, pixels, { name, original, signature: await read(b) }), there = await put(name)
    expect([name, there.verdict, there.clues.length]).toEqual([name, here.verdict, here.clues.length])
    seen.push(there.verdict)
    // 結果の見かたでは、今の結果の行だけに印が付く
    expect(there.now.map(([level]) => level)).toEqual([there.verdict])
    expect(there.now[0]![1]).toStartWith(`${there.title}（今の結果）`)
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
test('結果の見かたは 5 段階を並べ、割合は README の表と合う', async () => {
  const { legend } = await put('plain.png'), readme = await Bun.file(`${import.meta.dir}/../README.md`).text()
  expect(legend.map(v => v.split(/[\n（]/)[0]!.trim())).toEqual(['AI 使用の証拠あり', '強い疑い', '要確認', '手がかりなし', '判定不能'])
  const table = [...readme.split('## 人の作品を疑う割合')[1]!.split('\n## ')[0]!.matchAll(/^\| .*?(\d+) 枚.* \| (\d+) \|$/gm)]
  expect(table).toHaveLength(4)
  const [all, hit] = table.reduce(([a, h], row) => [a + +row[1]!, h + +row[2]!], [0, 0]), [, some, none] = readme.match(/模様は、人の画像 (\d+) 枚で (\d+) 枚/)!
  expect(legend[1]).toContain(`${some} 枚で ${none} 枚`)
  expect(legend[2]).toContain(`${all} 枚のうち ${hit} 枚`)
})
test('判定不能のときだけ、結果の所で公式の検出器を案内する', async () => {
  const link = () => view.evaluate<string>(`document.querySelector('#verdict a')?.href ?? ''`)
  expect((await put('white.png')).verdict).toBe('unknown')
  expect(await link()).toBe('https://synthid.com/')
  expect(await view.evaluate<string>(`document.querySelector('#verdict').innerText`)).toContain('Google に送られます')
  expect((await put('plain.png')).verdict).toBe('none')
  expect(await link()).toBe('')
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
test('試用ページと一緒に、最新の型と発行元のリストも配る', async () => {
  const errors: unknown[] = []
  expect(await latestTemplates({ url: `${server.url}data/v1/templates.json`, onError: e => errors.push(e) })).toEqual({ list: TEMPLATES, data: await loadTemplates(), tiles: TILES })
  expect(await latestTrust({ url: `${server.url}data/v1/trust.json`, onError: e => errors.push(e) })).toEqual(lists)
  expect(errors).toEqual([])
})
test('読めない画像では理由を出し、次の画像はまた調べられる', async () => {
  errors.length = 0
  expect((await put('broken.png')).status).toContain('読めません')
  expect((await put('text.txt')).status).toContain('JPEG、PNG、WebP')
  expect((await put('plain.png')).verdict).toBe('none')
  expect(errors).toEqual([])
})
