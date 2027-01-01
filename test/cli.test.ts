import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { $ } from 'bun'
import { fixtures, toPng, withText } from './images'
import { drawing, placed, wobbly } from './paint'

const dir = await mkdtemp(`${tmpdir()}/cli-`)
afterAll(() => rm(dir, { recursive: true }))
const plain = toPng(drawing(600, 600))
await Promise.all([
  Bun.write(`${dir}/plain.png`, plain), Bun.write(`${dir}/broken.png`, plain.subarray(0, 900)),
  Bun.write(`${dir}/label.png`, withText(plain, 'XML:com.adobe.xmp', 'trainedAlgorithmicMedia')),
  Bun.write(`${dir}/ChatGPT Image Dec 27, 2026.png`, plain), Bun.write(`${dir}/a\x1b[2Jb.png`, plain),
])
const run = (...args: string[]) => $`bun ${import.meta.dir}/../src/cli.ts ${args}`.cwd(dir).nothrow().quiet().then(r => ({ code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }))

test('手がかりがなければ 0。AI ではないとは言わない', async () => {
  const r = await run('plain.png')
  expect([r.code, r.err]).toEqual([0, ''])
  expect(r.out).toContain('plain.png: 手がかりなし')
  expect(r.out).toContain('AI を使っていない証明にはなりません')
})
test('手がかりがあれば 1。理由を出す', async () => {
  const r = await run('label.png', 'ChatGPT Image Dec 27, 2026.png')
  expect(r.code).toBe(1)
  expect(r.out).toMatch(/label\.png: 証拠あり\n.*trainedAlgorithmicMedia/)
  expect(r.out).toMatch(/2026\.png: 強い疑い\n.*ChatGPT/)
})
test('画像の一部で見つかったら、元の画像での場所も出す', async () => {
  await Bun.write(`${dir}/part.png`, toPng(placed(wobbly(1000, 1000), 1400, 1300, drawing(2560, 2400))))
  const r = await run('part.png'), [, x, y, w, h] = /要確認\n  - .*（左から (\d+)、上から (\d+) 画素の所の、(\d+)×(\d+) 画素）/.exec(r.out)!.map(Number) as number[]
  expect(r.code).toBe(1)
  expect(x!).toBeGreaterThan(1340)
  expect(y!).toBeGreaterThan(1240)
  expect(x! + w!).toBeLessThan(2460)
  expect(y! + h!).toBeLessThanOrEqual(2400)
})
test('--json は、読めなかった画像も含めて 1 つの配列で返す', async () => {
  const r = await run('--json', 'broken.png', 'missing.png', `${fixtures('c2pa').find(f => f.endsWith('google.png'))}`), list = JSON.parse(r.out)
  expect(r.code).toBe(2) // 読めない画像があれば 2
  expect(list.map((v: { file: string }) => v.file.split('/').at(-1))).toEqual(['broken.png', 'missing.png', 'google.png'])
  expect(list[0].error).toContain('読めません')
  expect(list[1].error).toContain('見つかりません')
  expect(list[2]).toMatchObject({ verdict: 'evidence', signature: { state: 'trusted', issuer: 'Google LLC' }, clues: expect.arrayContaining([expect.objectContaining({ kind: 'signature' })]) })
})
test('使い方の誤りは 2', async () => {
  for (const args of [[], ['--nope', 'plain.png']]) {
    const r = await run(...args)
    expect(r.code).toBe(2)
    expect(r.err).toContain('使い方')
  }
  expect(await run('--help')).toMatchObject({ code: 0, err: '' })
})
/** OpenAI の代わりに REPLY の答えを返し、送られたことを stderr に出す */
await Bun.write(`${dir}/openai.ts`, `globalThis.fetch = (async () => { console.error('送信'); return Response.json({ results: [{ type: 'synthid', outcome: process.env.REPLY, model: null, generated_at: null }] }, { status: process.env.REPLY ? 200 : 429 }) }) as never`)
const ask = (env: Record<string, string>, ...args: string[]) => $`bun --preload ./openai.ts ${import.meta.dir}/../src/cli.ts ${args}`.cwd(dir).env({ ...process.env, OPENAI_API_KEY: 'sk-test', ...env }).nothrow().quiet().then(r => ({ code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }))

test('--openai は、証拠のない画像だけを OpenAI に送る', async () => {
  const [found, none, failed, json, keyless, unasked] = await Promise.all([
    ask({ REPLY: 'detected' }, '--openai', 'plain.png', 'label.png'), ask({ REPLY: 'not_detected' }, '--openai', 'plain.png'), ask({}, '--openai', 'plain.png'),
    ask({ REPLY: 'not_detected' }, '--openai', '--json', 'plain.png', 'label.png'), ask({ OPENAI_API_KEY: '' }, '--openai', 'plain.png'), ask({}, 'plain.png'),
  ])
  expect([found.code, found.err]).toEqual([1, '送信\n'])
  expect(found.out).toMatch(/plain\.png: 証拠あり\n.*OpenAI.*SynthID/)
  expect([none.code, none.err]).toEqual([0, '送信\n'])
  expect(none.out).toMatch(/plain\.png: 手がかりなし.*\n.*OpenAI.*見つかりませんでした/)
  expect([failed.code, failed.err]).toEqual([2, '送信\n']) // 頼まれた調べができなかったので、手がかりなしの 0 にしない
  expect(failed.out).toMatch(/plain\.png: 手がかりなし.*\n.*OpenAI に聞けませんでした.*429/)
  const [plain, label] = JSON.parse(json.out)
  expect(plain).toMatchObject({ verdict: 'none', openai: 'not_detected' })
  expect(label).not.toHaveProperty('openai')
  expect([keyless.code, keyless.out]).toEqual([2, ''])
  expect(keyless.err).toContain('OPENAI_API_KEY')
  expect(keyless.err).not.toContain('送信')
  expect([unasked.code, unasked.err]).toEqual([0, '']) // 鍵があっても、頼まれなければ送らない
})
test('ファイル名の制御文字を、端末へそのまま出さない', async () => {
  const r = await run('a\x1b[2Jb.png')
  expect(r.code).toBe(0)
  expect(r.out).toContain('a [2Jb.png: 手がかりなし')
  expect(r.out).not.toContain('\x1b')
})
