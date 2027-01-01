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
  Bun.write(`${dir}/white.png`, toPng({ data: new Uint8Array(600 * 600 * 4).fill(255), width: 600, height: 600 })),
  Bun.write(`${dir}/ChatGPT Image Dec 27, 2026.png`, plain), Bun.write(`${dir}/a\x1b[2Jb.png`, plain),
])
const run = (...args: string[]) => $`bun ${import.meta.dir}/../src/cli.ts ${args}`.cwd(dir).nothrow().quiet().then(r => ({ code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }))

test('手がかりがなければ 0。AI ではないとは言わない', async () => {
  const r = await run('plain.png')
  expect([r.code, r.err]).toEqual([0, ''])
  expect(r.out).toContain('plain.png: 手がかりなし')
  expect(r.out).toContain('AI を使っていない証明にはなりません')
})
test('判定不能のときだけ、公式の検出器を案内する。画像が送られることも伝える', async () => {
  const r = await run('white.png', 'plain.png')
  expect(r.code).toBe(0)
  expect(r.out).toMatch(/^white\.png: 判定不能.*\n  （.*Google に送られます.*https:\/\/synthid\.com）\nplain\.png: 手がかりなし.*\n$/)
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
test('ファイル名の制御文字を、端末へそのまま出さない', async () => {
  const r = await run('a\x1b[2Jb.png')
  expect(r.code).toBe(0)
  expect(r.out).toContain('a [2Jb.png: 手がかりなし')
  expect(r.out).not.toContain('\x1b')
})
