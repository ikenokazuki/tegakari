import { afterAll, expect, spyOn, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { $ } from 'bun'
import lists from '../data/trust.js'
import { loadTemplates, PATTERN_LENGTH, type Pixels, TEMPLATES, TILES, wholeSpectrum } from '../src/index'
import { decode } from '../src/decode'
import { TILE_LENGTH } from '../src/tile'
import { apply } from '../tools/apply'
import { loader } from '../tools/fetch'
import { latestTemplate, rebuild, reject } from '../tools/rebuild'
import { fetchTrust, type Trust } from '../tools/trust'
import { type Entry, type Result, type Source, watch } from '../tools/watch'
import { bytes, crop, fixtures, pixels, toPng } from './images'

const human = await Promise.all(fixtures('human').slice(0, 24).map(async f => pixels(await bytes(f))))
const dir = await mkdtemp(`${tmpdir()}/watch-`)
afterAll(() => rm(dir, { recursive: true }))

/** 決まった乱数の列。どの画像にも同じ値を足すと、同じ生成 AI の模様の代わりになる */
function noise(seed: number): Int8Array {
  let s = seed
  return Int8Array.from({ length: 512 * 512 }, () => { s = Math.imul(s ^ s >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return (s >>> 16) % 13 - 6 })
}
const X = noise(1), Y = noise(2)
/** i 番目の絵。mark を渡すと、その模様を足す */
function picture(i: number, mark?: Int8Array): Uint8Array {
  const p: Pixels = crop(human[i % human.length]!, 128 * (i % 5), 128 * (i % 4), 512, 512)
  for (let k = 0; k < p.data.length; k += 4) for (let c = k; c < k + 3; c++) p.data[c] = Math.min(255, Math.max(0, (p.data[k + 3] ? p.data[c]! * .8 + 24 : 230) + (mark ? mark[k >> 2]! : 0)))
  for (let k = 3; k < p.data.length; k += 4) p.data[k] = 255
  return toPng(p)
}

const google: Source = { id: 'g', maker: 'google', model: 'G', template: 'google', repo: 'a/g', files: '^\\d+\\.png$', license: 'MIT' }
const openai: Source = { id: 'o', maker: 'openai', model: 'O', template: 'common', repo: 'a/o', files: '^\\d+\\.png$', license: 'MIT', fixed: true }
const names = Array.from({ length: 200 }, (_, i) => `${i + 1}.png`)
/** データ集の代わり。make は、番号から画像を作る */
const hub = (repos: Record<string, (n: number) => Uint8Array>) => {
  const asked: string[] = []
  const get = async (url: string) => {
    asked.push(url)
    const api = /^https:\/\/huggingface\.co\/api\/datasets\/(.+)$/.exec(url), file = /^https:\/\/huggingface\.co\/datasets\/(\w+\/\w+)\/resolve\/abc\/(\d+)\.png$/.exec(url)
    if (api) return repos[api[1]!] ? Response.json({ sha: 'abc', siblings: ['README.md', ...names].map(rfilename => ({ rfilename })) }) : new Response('', { status: 500 })
    return new Response(repos[file![1]!]!(+file![2]!) as Uint8Array<ArrayBuffer>)
  }
  return { get, asked }
}
const set = { list: TEMPLATES, data: await loadTemplates() }, now = new Date('2027-01-10T00:00:00Z')
const rates = { images: 40, flat: 20, record: 0, pattern: 1, fill: .5, line: .5, any: 1 }
const before = (id: string, over: Partial<Entry> = {}): Entry => ({ id, date: '2027-01-03', newest: '200.png', rates, ...over })
const signed = await Promise.all(fixtures('google').map(bytes))
const gpt = { newest: 'images/GPT/batches/batch-0102/20400.png' }
const small = { look: 4, more: 48, least: 16, human: human.slice(0, 1).map(toPng) }

test('新しい画像がなければ、何も落とさず、何も変えない。60 日続いたら知らせる', async () => {
  const { get, asked } = hub({ 'a/g': n => picture(n) }), run = (date: string) => watch({ get, now, set, sources: [google], previous: [before('g', { date })], ...small })
  expect(await run('2027-01-03')).toEqual({ report: [before('g')], notices: [], changes: [], set: null })
  expect(asked).toHaveLength(1)
  expect((await run('2026-11-01')).notices).toEqual([{ kind: 'stale', id: 'g' }])
})

test('9 割以上見つかれば、割合だけを書き直す', async () => {
  const { get, asked } = hub({ 'a/g': n => signed[n % 2]! }), r = await watch({ get, now, set, sources: [google], previous: [before('g', { newest: '150.png' })], ...small })
  expect(r).toMatchObject({ notices: [], set: null, report: [{ id: 'g', date: '2027-01-10', newest: '200.png', rates: { images: 4, pattern: 1, any: 1 } }] })
  expect(asked).toHaveLength(5)
})

test('見つからなくなったら、新しい画像で型を作り直し、確かめてから渡す', async () => {
  const { get } = hub({ 'a/g': n => picture(n, X), 'a/o': n => picture(n, Y) })
  const r = await watch({ get, now, set, sources: [google, openai], previous: [before('g', { newest: '150.png' }), before('o')], ...small })
  expect(r.notices).toEqual([])
  expect(r.changes).toEqual([{ id: 'g', before: 0, added: false, check: { human: 0, others: 0, kept: [], held: r.report[0]!.rates.pattern } }])
  expect(r.report[0]!.rates).toMatchObject({ images: 16, pattern: expect.any(Number) }) // 型を作るのに使っていない画像で測り直した割合
  expect(r.report[0]!.rates.pattern).toBeGreaterThanOrEqual(.9)
  expect(r.report[0]!.rates.any).toBeGreaterThanOrEqual(r.report[0]!.rates.pattern)
  expect(r.set!.data).toHaveLength(set.data.length)
  expect(r.set!.data.findIndex((v, i) => v !== set.data[i])).toBeLessThan(251 * 501 * 2) // 変わるのは Google の型だけ
  expect(r.set!.data.subarray(251 * 501 * 2)).toEqual(set.data.subarray(251 * 501 * 2))
  expect(r.set!.list[0]!.sizes).toContainEqual([512, 512])
})

test('模様が丸ごと変わったら、新しい画像だけで作った型を足す', async () => {
  // 今の型を、新しい模様のちょうど逆にする。足し合わせると打ち消し合って、見つからなくなる
  const spectra = await Promise.all(Array.from({ length: 12 }, async (_, i) => wholeSpectrum((await decode(picture(i, X))).pixels)))
  const against = Int8Array.from(set.data)
  against.set(rebuild(new Int8Array(PATTERN_LENGTH), spectra, []).map(v => -v))
  const { get } = hub({ 'a/g': n => picture(n, X) })
  const r = await watch({ get, now, set: { ...set, data: against }, sources: [google], previous: [before('g', { newest: '150.png' })], ...small })
  expect(r.notices).toEqual([])
  expect(r.changes).toMatchObject([{ id: 'g', added: true }])
  expect(r.set!.list).toEqual([...TEMPLATES, { maker: 'google', name: 'google-2027-01', sizes: [[512, 512]] }])
  expect(r.set!.data.subarray(0, against.length)).toEqual(against)
  expect(r.set!.data).toHaveLength(against.length + PATTERN_LENGTH)
  expect(latestTemplate(r.set!.list, 'google')).toBe(TEMPLATES.length) // 次に作り直すときは、足した型を直す
  expect(latestTemplate(TEMPLATES, 'google')).toBe(0)
})

test('別の会社の画像が混ざっていたら、型を渡さずに知らせる', async () => {
  const { get } = hub({ 'a/g': n => picture(n, Y), 'a/o': n => picture(n + 7, Y) })
  const r = await watch({ get, now, set, sources: [google, openai], previous: [before('g', { newest: '150.png' }), before('o')], ...small })
  expect(r.set).toBeNull()
  expect(r.report[0]!.rates.pattern).toBe(0)
  expect(r.changes).toEqual([])
  expect(r.notices).toMatchObject([{ kind: 'rebuild', id: 'g', pattern: 0, images: 48, tried: [{ others: 1 }, { others: 1 }] }])
})

test('1 つのデータ集で失敗しても、前の結果を残して、ほかのデータ集を続ける', async () => {
  const { get } = hub({ 'a/g': n => signed[n % 2]! }), quiet = spyOn(console, 'error').mockImplementation(() => {})
  const r = await watch({ get, now, set, sources: [{ ...openai, fixed: false }, google], previous: [before('o')], ...small, wait: 0 })
  quiet.mockRestore()
  expect(r).toMatchObject({ report: [before('o'), { id: 'g', date: '2027-01-10' }], notices: [{ kind: 'failed', id: 'o' }], changes: [], set: null })
})

test('型を作り直すとき、読めないデータ集は飛ばして、読めるもので確かめる。1 つも読めなければ、作り直さない', async () => {
  const quiet = spyOn(console, 'error').mockImplementation(() => {}), gone: Source = { ...openai, id: 'p', repo: 'a/p' }
  const run = (sources: Source[]) => watch({ get: hub({ 'a/g': n => picture(n, X), 'a/o': n => picture(n, Y) }).get, now, set, sources, previous: [before('g', { newest: '150.png' }), before('o'), before('p')], ...small, wait: 0 })
  expect(await run([google, gone, openai])).toMatchObject({ notices: [], changes: [{ id: 'g', check: { others: 0 } }] })
  expect(await run([google, gone])).toMatchObject({ notices: [{ kind: 'failed', id: 'g' }], changes: [], set: null })
  quiet.mockRestore()
})

test('途中で切れた通信はやり直し、壊れた画像とおかしな名前は飛ばす', async () => {
  const { get, asked } = hub({ 'a/g': n => n === 1 ? new Uint8Array(9) : signed[n % 2]! })
  let cut = 0
  const flaky = async (url: string) => {
    if (url.includes('/api/')) return Response.json({ sha: 'abc', siblings: ['1.png', '2.png', '3.png', '4.png', '5 <b>.png'].map(rfilename => ({ rfilename })) })
    if (url.endsWith('/2.png') && !cut++) return new Response(new ReadableStream({ start: c => c.error(new Error('reset')) }))
    return get(url)
  }
  const r = await watch({ get: flaky, now, set, sources: [{ ...google, files: '\\.png$' }], previous: [], ...small, wait: 0 })
  expect(r).toMatchObject({ report: [{ newest: '4.png', rates: { images: 3, pattern: 1 } }], notices: [] })
  expect(asked).toHaveLength(4)
})

test('回数の制限にかかったら、案内された秒数を待ってからやり直す', async () => {
  const { get } = hub({ 'a/g': n => signed[n % 2]! }), asked: number[] = []
  const busy = async (url: string) => {
    asked.push(performance.now())
    return asked.length === 1 ? new Response('', { status: 429, headers: { ratelimit: '"api";r=0;t=1' } }) : get(url)
  }
  expect((await watch({ get: busy, now, set, sources: [google], previous: [], ...small, wait: 0 })).report).toHaveLength(1)
  expect(asked[1]! - asked[0]!).toBeGreaterThan(1000)
})

test('割合は、渡された型で測る', async () => {
  const { get } = hub({ 'a/g': n => signed[n % 2]! }), blank = { list: TEMPLATES, data: new Int8Array(set.data.length) }
  const r = await watch({ get, now, set: blank, sources: [{ ...google, fixed: true }], previous: [], ...small })
  expect(r.report[0]!.rates.pattern).toBe(0)
})

test('もう増えないデータ集は、割合が低くても型を作り直さない', async () => {
  const { get, asked } = hub({ 'a/o': n => picture(n) }), r = await watch({ get, now, set, sources: [openai], previous: [], ...small })
  expect(r).toMatchObject({ notices: [], set: null, report: [{ id: 'o', rates: { pattern: 0 } }] })
  expect(asked).toHaveLength(5)
})

test('合格の条件', () => {
  const good = { human: 0, others: 0, kept: [[10, 10]] as [number, number][], held: .95 }
  expect(reject(good)).toEqual([])
  expect(reject({ ...good, human: 1 })).toHaveLength(1)
  expect(reject({ ...good, others: .05 })).toEqual([]) // データ集のラベルの間違い
  expect(reject({ ...good, others: .2 })).toHaveLength(1)
  expect(reject({ ...good, kept: [[10, 10], [10, 9]] })).toHaveLength(1)
  expect(reject({ ...good, held: .89 })).toHaveLength(1)
})

const plain: Result = { report: [before('gpt', gpt)], notices: [], changes: [], set: null }
const check = { human: 0, others: .05, kept: [[40, 40]] as [number, number][], held: .96 }
const added = { maker: 'google', name: 'google-2027-01', sizes: [[512, 512]] } as const
/** Google の型だけを変えた組と、Google の型を 1 つ足した組 */
const changed = { list: set.list, data: set.data.map((v, i) => i < PATTERN_LENGTH ? -v : v) }, longer = { list: [...set.list, added], data: Int8Array.from({ length: set.data.length + PATTERN_LENGTH }, (_, i) => set.data[i] ?? 1) }
/** 升目の癖の型を 1 つ足した組 */
const tile = { maker: 'xai', name: 'grok-2027-01', sizes: [[512, 512]], threshold: 3.5, weights: Array.from({ length: TILE_LENGTH }, (_, i) => i / 100) } as const
const habit = { set: { ...set, tiles: [...TILES, tile] }, changes: [{ id: 'grok', before: 0, added: true, check: { human: 0, others: 0, kept: [], held: .5 } }] }
const change = { id: 'gemini-3', before: .3, added: false, check }, write = (r: Result, trust: Trust | null | 'failed' = null) => apply(r, { root: dir, trust, now })

test('結果を書き込む。版を上げるのは、型が変わったときだけ', async () => {
  const root = `${import.meta.dir}/..`
  await Promise.all(['package.json', 'README.md', 'data/makers.js', 'data/templates.js', 'data/trust/interim.pem'].map(async f => Bun.write(`${dir}/${f}`, await Bun.file(`${root}/${f}`).bytes())))
  const version = async () => (await Bun.file(`${dir}/package.json`).json()).version as string, was = await version()
  await write(plain)
  expect(await version()).toBe(was)
  expect(await Bun.file(`${dir}/reports/latest.json`).json()).toEqual([before('gpt', gpt)])
  expect(await Bun.file(`${dir}/README.md`).text()).toMatch(/\| GPT（モデル名の記載なし） \|.*\| 2027-01-03 \| 40 \| 100% \|/)

  await write({ ...plain, set: changed, changes: [change] })
  expect(await version()).not.toBe(was)
  const packed = (await import(`${dir}/data/templates.js`)).default as string
  expect(new Int8Array(Bun.gunzipSync(Buffer.from(packed, 'base64')).buffer).slice(0, 5000)).toEqual(changed.data.slice(0, 5000))

  await write({ ...plain, set: longer, changes: [{ ...change, added: true }] })
  expect((await import(`${dir}/data/makers.js`)).default).toEqual([...set.list, added])

  await write({ ...plain, ...habit })
  expect((await import(`${dir}/data/tiles.js`)).default).toEqual([...TILES, tile])
})

test('issue と取り込みの依頼の文は、数だけを受け取って、こちらで書く', async () => {
  const { issues, pr } = await write({ ...plain, set: longer, changes: [{ ...change, added: true }], notices: [
    { kind: 'stale', id: 'gpt' }, { kind: 'drop', id: 'gpt', what: 'line', before: .5, after: .1 }, { kind: 'failed', id: 'gemini-3' },
    { kind: 'rebuild', id: 'gemini-3', pattern: .4, images: 30, tried: [] }, { kind: 'rebuild', id: 'gpt', pattern: .4, images: 240, tried: [check, { ...check, human: 2, held: .5 }] },
    { kind: 'rebuild', id: 'grok', pattern: 0, images: 90, tried: [{ human: 0, others: 0, kept: [], held: .1 }] },
  ] }, 'failed')
  expect(issues.map(i => i.title)).toEqual(['新しい画像が 60 日以上増えていません: gpt', '線の検査で見つかる割合が落ちました: gpt', '点検できませんでした: gemini-3', '模様の型を作り直せませんでした: gemini-3', '模様の型を作り直せませんでした: gpt', '16 画素ごとの癖の型を作り直せませんでした: grok', 'C2PA の発行元のリストを取り直せませんでした'])
  expect(issues[1]!.body).toContain('50% から 10%')
  expect(issues[3]!.body).toContain('30 枚')
  expect(issues[4]!.body).toContain('人の絵 2 枚')
  expect(issues[5]!.body).toContain('新しい画像だけの型: 新しい画像で見つかるのが 10%')
  expect(issues[3]!.body).toContain('大きさがばらばら')
  expect(issues[5]!.body).toContain('16 画素ごとの癖')
  const { pr: grok } = await write({ ...plain, ...habit })
  expect(grok).toContain('癖の見つからないモデルの新しい画像で見つかる割合: 今の型で 0%、足した型で 50%')
  expect(grok).not.toMatch(/使っていない \d+ 枚/)
  for (const text of ['Gemini', '30%', '96%', '型を 1 つ足した', '5%', '40 枚から 40 枚']) expect(pr).toContain(text)
})

test('おかしな結果は書き込まない', async () => {
  const bad = (part: object, message: string) => expect(write({ ...plain, ...part } as Result)).rejects.toThrow(message)
  const row = (over: object) => ({ report: [{ ...before('gpt', gpt), ...over }] })
  await bad({ report: [before('nope', gpt)] }, 'report')
  await bad({ report: [before('gpt', gpt), before('gpt', gpt)] }, 'report')
  await bad(row({ newest: 'a | <b>' }), 'report')
  await bad(row({ date: '9999-01-01' }), 'report')
  await bad(row({ note: '@someone' }), 'report')
  for (const over of [{ pattern: 'x' }, { pattern: NaN }, { images: -1 }, { flat: 41 }, { more: 0 }]) await bad(row({ rates: { ...rates, ...over } }), 'rates')
  await bad({ report: [] }, 'report')
  await bad({ notices: [{ kind: 'stale', id: 'gpt', body: '@someone' }] }, 'notice')
  await bad({ notices: [{ kind: 'other', id: 'gpt' }] }, 'notice')
  await bad({ notices: [{ kind: 'stale', id: '@someone' }] }, 'notice')
  await bad({ notices: [{ kind: 'drop', id: 'gpt', what: '@someone', before: 1, after: 0 }] }, 'notice')
  await bad({ notices: Array(50).fill({ kind: 'stale', id: 'gpt' }) }, 'notice')

  const ok = { set: changed, changes: [change] }
  await bad({ ...ok, changes: [] }, 'changes')
  await bad({ ...ok, set: null }, 'changes')
  await bad({ ...ok, changes: [{ ...change, id: 'nano-banana-pro' }] }, 'changes') // もう増えないデータ集では、作り直さない
  await bad({ ...ok, changes: [{ ...change, check: { ...check, human: 1 } }] }, 'changes') // 条件を満たしていない
  await bad({ ...ok, set: { ...changed, data: changed.data.slice(1) } }, 'templates')
  await bad({ ...ok, set: { ...changed, data: set.data.map(v => -v) } }, 'templates') // ほかの型まで変わっている
  await bad({ ...ok, set: { ...changed, list: set.list.map(t => ({ ...t, name: "'; alert(1)" })) } }, 'templates')
  await bad({ ...ok, set: longer }, 'templates') // 足したと言っていない
  await bad({ ...ok, set: { ...changed, tiles: [...TILES, tile] } }, 'tiles')
  await bad({ ...habit, set: { ...habit.set, data: changed.data } }, 'templates') // 癖を足しただけなのに、模様の型も変わっている
  await bad({ ...habit, set: { ...habit.set, tiles: [...TILES.slice(1), tile, tile] } }, 'tiles')
  await bad({ ...habit, changes: [{ ...habit.changes[0], check: { ...habit.changes[0]!.check, held: .2 } }] }, 'changes')
  for (const over of [{ name: 'a' }, { maker: 'google' }, { threshold: 0 }, { sizes: [[1, -1]] }, { sizes: [[9000, 9000]] }, { sizes: [[40, 40]] }, { weights: [1] }, { weights: tile.weights.map(() => NaN) }, { note: '@someone' }]) await bad({ ...habit, set: { ...habit.set, tiles: [...TILES, { ...tile, ...over }] } }, 'tiles')
  for (const over of [{ name: 'a b' }, { name: 'common-2027-01' }, { maker: 'openai' }, { sizes: [[1, -1]] }]) await bad({ changes: [{ ...change, added: true }], set: { ...longer, list: [...set.list, { ...added, ...over }] } }, 'templates')
})

test('発行元リストは、変わったときだけ渡す。おかしな中身は受け取らない', async () => {
  const old = { c2pa: lists.c2pa, 'c2pa-tsa': lists['c2pa-tsa'] }, serve = (c2pa: string) => loader(async url => new Response(url.endsWith('TSA-TRUST-LIST.pem') ? old['c2pa-tsa'] : c2pa), 0)
  const more = `${old.c2pa}\n${old['c2pa-tsa'].match(/-----BEGIN[\s\S]+?-----END CERTIFICATE-----/)![0]}\n`
  expect(await fetchTrust(serve(old.c2pa))).toBeNull()
  expect(await fetchTrust(serve(more))).toEqual({ ...old, c2pa: more })
  await expect(fetchTrust(serve('<html>'))).rejects.toThrow('c2pa')
  await expect(fetchTrust(serve(old.c2pa.slice(0, 5000)))).rejects.toThrow()
  await expect(fetchTrust(serve(old.c2pa.replace('\n-----BEGIN', '-----BEGIN')))).rejects.toThrow('c2pa') // 証明書の始まりが前の行とつながると、署名を読む部品は、その証明書を読まない
  await expect(fetchTrust(loader(async () => new Response('', { status: 404 }), 0))).rejects.toThrow('404')

  const was = (await Bun.file(`${dir}/package.json`).json()).version
  const { pr } = await write(plain, { ...old, c2pa: more })
  expect((await import(`${dir}/data/trust.js`)).default).toEqual({ ...lists, c2pa: more })
  expect((await Bun.file(`${dir}/package.json`).json()).version).not.toBe(was)
  expect(pr).toMatch(/増えた証明書\n\n```\n.*O=/)
  expect(pr).not.toContain('消えた証明書')
})

test('結果の出し方。割合だけなら main、型なら PR、同じ題の issue は重ねない', async () => {
  const at = await mkdtemp(`${tmpdir()}/submit-`), work = `${at}/work`
  // gh の代わり。呼ばれた引数を残し、開いている issue を 1 つだけ返す。取り込みの依頼は、1 度作ったら開いたままにする
  await Bun.write(`${at}/bin/gh`, `#!/bin/bash\necho "$@" >> ${at}/gh.log\ncase "$1 $2" in\n'issue list') echo 前からある題 ;;\n'pr list') ls ${at} | grep -c made ;;\n'pr create') touch ${at}/made ;;\nesac\n`)
  const env = { ...process.env, PATH: `${at}/bin:${process.env.PATH}`, GIT_CONFIG_GLOBAL: '/dev/null', RUN_URL: 'https://example.com/run/1' }
  const submit = async (issues: { title: string; body: string }[]) => {
    await Bun.write(`${at}/out/submit.json`, JSON.stringify({ issues, pr: '依頼の文' }))
    await Bun.write(`${at}/gh.log`, '')
    await $`bash ${import.meta.dir}/../tools/submit.sh ${at}/out`.cwd(work).env(env).quiet()
    return (await Bun.file(`${at}/gh.log`).text()).split('\n').filter(l => /create|edit|^$|run/.test(l)).join('\n').trim()
  }
  const count = async (branch: string) => +await $`git rev-list --count ${branch}`.cwd(`${at}/origin`).nothrow().quiet().text()
  try {
    await $`chmod +x bin/gh && git init -q --bare -b main origin && git clone -q origin work && cd work && git switch -qc main && mkdir data reports && touch data/templates.js reports/latest.json README.md package.json && git add . && git -c user.name=a -c user.email=a@example.com commit -qm a && git push -q origin main`.cwd(at).env(env).quiet()
    expect(await submit([])).toBe('')
    expect(await count('main')).toBe(1)

    await Bun.write(`${work}/reports/latest.json`, '[]')
    expect(await submit([{ title: '前からある題', body: 'a' }, { title: '新しい題', body: 'b' }])).toBe('issue create --title 新しい題 --body b\n\n点検の記録: https://example.com/run/1')
    expect(await count('main')).toBe(2)

    await Bun.write(`${work}/data/templates.js`, 'new')
    expect(await submit([])).toMatch(/^pr create --head watch .*依頼の文$/)
    expect([await count('main'), await count('watch')]).toEqual([2, 3])

    await $`git switch -q main`.cwd(work).quiet()
    await Bun.write(`${work}/data/templates.js`, 'newer')
    expect(await submit([])).toMatch(/^pr edit watch .*依頼の文$/)
    expect([await count('main'), await count('watch')]).toEqual([2, 3])
  } finally { await rm(at, { recursive: true }) }
})

test('GitHub Actions は、GitHub が作った部品だけを使い、書き込めるジョブでは、ほかのパッケージを動かさない', async () => {
  for (const f of ['test', 'watch', 'release']) {
    const { jobs } = Bun.YAML.parse(await Bun.file(`${import.meta.dir}/../.github/workflows/${f}.yml`).text()) as { jobs: Record<string, { permissions?: Record<string, string>; steps: { uses?: string; run?: string }[] }> }
    for (const { permissions = {}, steps } of Object.values(jobs)) {
      for (const { uses, run = '' } of steps) {
        if (uses) expect(uses).toStartWith('actions/')
        if (Object.values(permissions).includes('write')) expect(run).not.toMatch(/bun install|bun run/)
      }
    }
  }
})
