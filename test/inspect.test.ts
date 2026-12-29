import { expect, test } from 'bun:test'
import { type FillResult, inspect, type LineResult, type PatternHit, resize } from '../src/index'
import { type Found, judge } from '../src/inspect'
import { bytes, fixtures, pixels } from './images'
import { drawing, paint, wobbly } from './paint'

const none = new Uint8Array(0)
const look = (p: Parameters<typeof inspect>[1], options?: Parameters<typeof inspect>[2]) => inspect(none, p, options)

test('人が描いたような絵は、手がかりなし', async () => {
  const r = await look(drawing())
  expect([r.verdict, r.clues, r.traces, r.watermark]).toEqual(['none', [], [], null])
  expect(r.fill.whole!.ratio).toBe(1)
  expect(r.line!.jitter).toBeLessThan(1)
})
test('塗りと線がばらついた絵。平らな絵と分かっているときだけ、強い疑いにする', async () => {
  const [plain, flat] = await Promise.all([look(wobbly()), look(wobbly(), { flat: true })])
  expect([plain.verdict, plain.clues.map(c => [c.kind, c.strength])]).toEqual(['check', [['fill', 'check'], ['line', 'check']]])
  expect([flat.verdict, flat.clues.map(c => [c.kind, c.strength])]).toEqual(['strong', [['fill', 'strong'], ['line', 'strong']]])
})
test('写真のように平らな面の少ない絵は、塗りと線では疑わない', async () => {
  let seed = 1
  const photo = paint(900, 700, (x, y) => { seed = Math.imul(seed, 48271) % 2147483647; const v = 90 + 60 * Math.sin(x / 90) + (x % 160 < 100 ? (seed >>> 8) % 40 : (seed >>> 8) % 5) + y / 20; return [v, v * .9, v * .8].map(Math.round) })
  const r = await look(photo)
  expect(r.fill.whole!.ratio).toBeLessThan(.61)
  expect(r.fill.flat).toBeLessThan(.35)
  expect([r.verdict, r.clues]).toEqual(['unknown', []])
  expect((await look(photo, { flat: true })).verdict).not.toBe('unknown')
})
test('Google の画像は、模様で強い疑い', async () => {
  const b = await bytes(fixtures('google')[0]!), r = await inspect(b, await pixels(b))
  expect(r.verdict).toBe('strong')
  expect(r.clues[0]).toMatchObject({ kind: 'pattern', strength: 'strong', where: null })
})
test('ファイル名も手がかりにする。結果には、ファイル名そのものを入れない', async () => {
  const r = await look(drawing(), { name: 'ChatGPT Image himitsu 1.png' })
  expect(r.clues).toEqual([{ kind: 'name', strength: 'strong', text: expect.stringContaining('ChatGPT'), where: null }])
  expect(JSON.stringify(r)).not.toContain('himitsu')
  expect((await look(drawing(), { name: 'himitsu.png' })).clues).toEqual([])
})
test('記録に AI の表示があれば証拠', async () => {
  const r = await inspect(new TextEncoder().encode('trainedAlgorithmicMedia'), drawing())
  expect([r.verdict, r.clues[0]]).toEqual(['evidence', { kind: 'record', strength: 'evidence', text: expect.stringContaining('trainedAlgorithmicMedia'), where: null }])
})
test('大きな画素は、縮めてから渡したときと同じ結果になる', async () => {
  const big = wobbly(3000, 2400), small = resize(big, 2048, 1638)
  const [a, b] = await Promise.all([look(big), look(small, { original: { width: 3000, height: 2400 } })])
  expect([a.verdict, a.fill, a.line, a.pattern]).toEqual([b.verdict, b.fill, b.line, b.pattern])
  expect(b.watermark).toBe('skipped') // 縮めた画素からは、公開の透かしを読めない
  expect(a.watermark).toBeNull()
})
test('白い紙だけ、極端に小さい画像は判定不能', async () => {
  expect((await look(paint(600, 600, () => [255, 255, 255]))).verdict).toBe('unknown')
  expect((await look(paint(1, 1, () => [9, 9, 9]))).verdict).toBe('unknown')
})
test('長さの合わない画素は例外', () => expect(look({ data: new Uint8Array(10), width: 4, height: 4 })).rejects.toThrow(RangeError))

const fill = (ratio: number | null, core = .3): FillResult => ({ whole: ratio === null ? null : { ratio, pairs: 99 }, ripple: null, palette: null, flat: 1, core, cols: 0, rows: 0, map: none })
const line = (jitter: number): LineResult => ({ jitter, cells: 99, cols: 0, rows: 0, map: none })
const pattern: PatternHit = { maker: 'google', score: 0, threshold: 5, cropped: false, flipped: false, frame: null, found: false }
const base: Found = { traces: [], signature: null, watermark: null, fill: fill(1), line: line(0), pattern, tile: null, parts: [], known: true }
const area = { x: 0, y: 0, width: 400, height: 400 }
const label = { kind: 'ai-label', ai: true, text: 'x' } as const
test.each<[string, Partial<Found>, string, string[]]>([
  ['何もない', {}, 'none', []],
  ['AI の記録', { traces: [label] }, 'evidence', ['record']],
  ['C2PA があるだけ', { traces: [{ ...label, kind: 'c2pa', ai: false }] }, 'none', []],
  ['ファイル名', { traces: [{ ...label, kind: 'name' }] }, 'strong', ['name']],
  ['署名された AI の表示', { signature: { state: 'trusted', ai: 'self' } }, 'evidence', ['signature']],
  ['AI の表示がない署名', { signature: { state: 'trusted', ai: null } }, 'none', []],
  ['合わない署名は、手がかりにしない', { signature: { state: 'broken', ai: 'self' } }, 'none', []],
  ['確かめられない署名は、手がかりにしない', { signature: { state: 'unreadable', ai: 'self' } }, 'none', []],
  ['公開の透かし', { watermark: { name: 'FLUX.2', match: 1 } }, 'evidence', ['watermark']],
  ['透かしは対象外', { watermark: 'skipped' }, 'none', []],
  ['塗りだけ', { fill: fill(.5) }, 'check', ['fill']],
  ['なだらかに変わる塗りは疑わない', { fill: { ...fill(.5, .01), ripple: { ratio: .05, pairs: 99 } } }, 'none', []],
  ['行ったり来たりする塗り', { fill: { ...fill(.5), ripple: { ratio: .3, pairs: 99 } } }, 'check', ['fill']],
  ['一部だけのばらつき', { parts: [area, area] }, 'check', ['part', 'part']],
  ['全体のばらつきがあれば、一部は出さない', { parts: [area], line: line(9) }, 'check', ['line']],
  ['平らでない絵の一部は使わない', { known: false, parts: [area], fill: { ...fill(1), flat: .2 } }, 'unknown', []],
  ['塗りと、そろった面がない', { fill: fill(.5, .01) }, 'strong', ['fill']],
  ['そろった面がないだけでは疑わない', { fill: fill(1, .01) }, 'none', []],
  ['線だけ', { line: line(9) }, 'check', ['line']],
  ['線と、そろった面がない', { line: line(9), fill: fill(.9, .01) }, 'strong', ['line']],
  ['塗りを測れない絵の線は、鉛筆の絵かもしれない', { line: line(9), fill: fill(null, 0) }, 'check', ['line']],
  ['平らな面の少ない絵で、塗りだけ', { fill: { ...fill(.5, .01), flat: .2 } }, 'check', ['fill']],
  ['平らな面の少ない絵で、線だけ', { line: line(9), fill: { ...fill(.9, .01), flat: .2 } }, 'check', ['line']],
  ['平らな面の少ない絵で、塗りと線の両方', { line: line(9), fill: { ...fill(.5, .01), flat: .2 } }, 'strong', ['fill', 'line']],
  ['平らな絵と分かっていなければ、強い疑いにしない', { known: false, line: line(9), fill: fill(.5, .01) }, 'check', ['fill', 'line']],
  ['平らでない絵の塗りと線は使わない', { known: false, line: line(9), fill: { ...fill(.5, .01), flat: .2 } }, 'unknown', []],
  ['模様', { pattern: { ...pattern, score: 9, found: true } }, 'strong', ['pattern']],
  ['ほかを測れなくても模様', { fill: fill(null, 0), line: null, pattern: { ...pattern, score: 9, found: true } }, 'strong', ['pattern']],
  ['16 画素ごとの癖', { tile: { maker: 'xai', score: 5, threshold: 4, found: true } }, 'check', ['tile']],
  ['16 画素ごとの癖が弱い', { tile: { maker: 'xai', score: 3, threshold: 4, found: false } }, 'none', []],
  ['線だけ測れた', { fill: fill(null, 0) }, 'none', []],
  ['どれも測れない', { fill: fill(null, 0), line: null }, 'unknown', []],
])('振り分け: %s', (_, part, verdict, kinds) => {
  const r = judge({ ...base, ...part })
  expect([r.verdict as string, r.clues.map(c => c.kind as string)]).toEqual([verdict, kinds])
})
test('左右を反転した向きで見つかった模様は、理由にそう書く', () => {
  const text = (flipped: boolean) => judge({ ...base, pattern: { ...pattern, score: 9, found: true, flipped } }).clues[0]!.text
  expect([text(false).includes('反転'), text(true).includes('反転')]).toEqual([false, true])
})
test('色見本に近い面だけがばらつく', () => {
  const near = (ratio: number, whole: number | null = 1) => ({ ...base, fill: { ...fill(whole), palette: { ratio, pairs: 99 } } })
  expect(judge(near(.7), .75).clues.map(c => c.kind)).toEqual(['palette'])
  expect(judge(near(.7), .75).verdict).toBe('check')
  expect(judge(near(.8, null), .75).verdict).toBe('none')
})
test('署名を確かめられた範囲を、理由に書く', () => {
  const text = (state: 'trusted' | 'interim' | 'unknown' | 'expired') => judge({ ...base, signature: { state, ai: 'self' } }).clues[0]!.text
  expect(text('trusted')).toContain('発行元も確かめました')
  expect(text('interim')).toContain('古いリスト')
  expect(text('unknown')).toContain('発行元は確かめられません')
  expect(text('expired')).toContain('期限')
})
