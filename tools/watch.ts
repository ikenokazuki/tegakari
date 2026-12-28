import { mkdir } from 'node:fs/promises'
import { decode, DecodeError } from '../src/decode'
import { findPattern, findTile, FLAT_THRESHOLD, inspect, loadTemplates, PATTERN_LENGTH, type Size, TEMPLATES, type TemplateSet, type Tile, TILES, wholeSpectrum } from '../src/index'
import { isTile, matchTiles, readTiles } from '../src/tile'
import { FILE_NAME, loader } from './fetch'
import { modelImages } from './parquet'
import { type Check, latestTemplate, rebuild, reject } from './rebuild'
import all from './sources.json'
import { NEW_THRESHOLD, rebuildTile } from './tiles'

/**
 * 公開されているデータ集。fixed は、もう増えないもの。はじめの 1 回と、型を作り直したときの確認だけに使う。
 * models は、いくつものモデルの画像を入れた表（tools/parquet.ts）から取り出すモデルの名前。このデータ集では、全体の模様ではなく、升目の癖を追う。
 * least は、作り直した型で見つからなければならない割合。省けば 0.9。癖では、見つかる割合がこの半分を下回ると、型を足す
 */
export interface Source { id: string; maker: string; model: string; template: string; repo: string; files: string; license: string; fixed?: boolean; models?: string; least?: number }
/** 見つかった割合（0〜1）。fill と line は、平らな絵（flat 枚）の中での割合 */
export interface Rates { images: number; flat: number; record: number; pattern: number; fill: number; line: number; any: number }
/** date は、新しい画像を最後に見た日。newest は、そのときのいちばん新しい画像 */
export interface Entry { id: string; date: string; newest: string; rates: Rates }
/** 人に知らせること。文は apply.ts で書く。ここでは外から取ってきた画像を開くので、文を渡すと、何でも書き込めてしまう */
export type Notice = { id: string } & (
  | { kind: 'stale' } // 新しい画像が増えない
  | { kind: 'failed' } // 点検できなかった
  | { kind: 'drop'; what: 'fill' | 'line'; before: number; after: number }
  | { kind: 'rebuild'; pattern: number; images: number; tried: Check[] } // 型を作り直しても使えない。tried が空なら、画像が足りないか、大きさがそろわない
)
/** 変えた型。before は、変える前の型で見つかった割合。added は、今の型を直さずに 1 つ足したか */
export interface Change { id: string; before: number; added: boolean; check: Check }
export interface Result { report: Entry[]; notices: Notice[]; changes: Change[]; set: TemplateSet | null }
export interface Setup {
  get: (url: string, init?: RequestInit) => Promise<Response>
  /** 表から画像を取り出す関数 */
  table?: typeof modelImages
  now: Date
  set: TemplateSet
  sources: readonly Source[]
  previous: readonly Entry[]
  /** 人が作った画像 */
  human: readonly Uint8Array[]
  /** 1 回に調べる枚数、作り直すときに見る枚数、作り直すのに要る枚数、失敗したときに待つ長さ */
  look?: number; more?: number; least?: number; wait?: number
}
interface File { name: string; url: string; models?: string }
interface Picture { bytes: Uint8Array; model: string }
const PER_TABLE = 4 // 表 1 つから取れる画像の数の目安

const DAY = 86_400_000
/** 並びから n 個を、間をあけて取り出す */
const spread = <T>(list: readonly T[], n: number) => list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor(i * list.length / n)]!)
/** 数字の部分を数として比べ、古い順に並べる */
const order = new Intl.Collator('en', { numeric: true }).compare
/** 並びのうち、1 割以上を占める大きさ */
const common = (list: readonly Size[]) => [...new Map(list.map(v => [v.join('x'), v])).values()].filter(([w, h]) => list.filter(([a, b]) => a === w && b === h).length >= list.length / 10)

export async function watch({ get, table = modelImages, now, set, sources, previous, human, look = 40, more = 360, least = 120, wait = 5000 }: Setup): Promise<Result> {
  const load = loader(get, wait), today = now.toISOString().slice(0, 10)
  const lists = new Map<string, { sha: string; lastModified: string; siblings: { rfilename: string }[] }>()
  /** データ集にある画像を、古い順に返す */
  const files = async ({ repo, files, models }: Source): Promise<File[]> => {
    if (!lists.has(repo)) lists.set(repo, JSON.parse(new TextDecoder().decode(await load(`https://huggingface.co/api/datasets/${repo}`))))
    const { sha, siblings } = lists.get(repo)!, match = new RegExp(files)
    return siblings.map(s => s.rfilename).filter(f => match.test(f) && FILE_NAME.test(f)).sort(order).map(name => ({ name, models, url: `https://huggingface.co/datasets/${repo}/resolve/${sha}/${name}` }))
  }
  /** 新しいほうから、およそ n 枚になる分を、間をあけて選ぶ */
  const pick = (list: readonly File[], n: number) => { const k = Math.ceil(n / (list[0]?.models ? PER_TABLE : 1)); return spread(list.slice(-k * 5), k) }
  /** 画像を順に開く。壊れた画像は、1 割まで飛ばす */
  async function* images(list: readonly File[]) {
    let broken = 0
    for (const file of list) for (const { bytes, model } of file.models ? await table(file.url, new RegExp(file.models, 'i'), load) : [{ bytes: await load(file.url), model: '' } satisfies Picture]) {
      try { yield { file, bytes, model, ...await decode(bytes) } } catch (e) {
        if (!(e instanceof DecodeError) || ++broken > Math.ceil(list.length * (file.models ? PER_TABLE : 1) / 10)) throw e
      }
    }
  }
  /** 手がかりごとに、見つかる割合を測る */
  const measure = async (list: readonly File[], maker: string, templates: TemplateSet) => {
    const count = { flat: 0, record: 0, pattern: 0, fill: 0, line: 0, any: 0 }, sizes: Size[] = [], models = new Map<string, { images: number; found: number }>()
    for await (const { bytes, model, pixels, original } of images(list)) {
      const r = await inspect(bytes, pixels, { original, templates }), has = (kind: string) => +r.clues.some(c => c.kind === kind)
      sizes.push([original.width, original.height])
      count.record += has('record'); count.fill += has('fill'); count.line += has('line')
      const hit = [r.pattern, r.tile].some(h => h?.found && h.maker === maker), m = models.get(model) ?? { images: 0, found: 0 }
      models.set(model, { images: m.images + 1, found: m.found + +hit })
      count.pattern += +hit
      count.flat += +(r.fill.flat >= FLAT_THRESHOLD)
      count.any += +!!r.clues.length
    }
    const share = (v: number, of = sizes.length) => of ? Math.round(v / of * 1000) / 1000 : 0
    const rates: Rates = { images: sizes.length, flat: count.flat, record: share(count.record), pattern: share(count.pattern), fill: share(count.fill, count.flat), line: share(count.line, count.flat), any: share(count.any) }
    return { rates, sizes, models }
  }
  /** 画像ごとに、模様から分かった会社 */
  const makers = async (list: readonly File[], set: TemplateSet) => {
    const out: (string | null)[] = []
    for await (const { pixels, original } of images(list)) { const h = await findPattern(pixels, original, set); out.push(h.found ? h.maker : null) }
    return out
  }

  /** 升目の癖を追う。癖の見つからないモデルがあれば、その画像だけで型を 1 つ足す。前からある型は変えない */
  const followTile = async (s: Source, all: readonly File[], current: TemplateSet, rates: Rates, models: ReadonlyMap<string, { images: number; found: number }>, notices: Notice[], done: (rates: Rates, changes?: Change[], set?: TemplateSet | null) => Result): Promise<Result> => {
    const { tiles = TILES } = current, floor = s.least! / 2
    if (rates.pattern >= floor && ![...models.values()].some(m => m.images >= 8 && !m.found)) return done(rates)

    // 型を作る画像と、確かめる画像は、表ごとに分ける
    const sample = pick(all, more), later = sample.filter((_, i) => i % 3 === 0)
    interface Sample { file: File; size: Size; waves: Map<string, Float32Array> }
    const samples = new Map<string, Sample[]>(), share = (list: readonly Sample[], tiles: readonly Tile[]) => list.length && list.filter(v => matchTiles(v.waves, tiles)?.found).length / list.length
    for await (const { file, model, pixels, original } of images(sample)) {
      const size: Size = [original.width, original.height]
      samples.set(model, [...samples.get(model) ?? [], { file, size, waves: readTiles(pixels, [...tiles.flatMap(t => t.sizes), size]) }])
    }
    // 新しいモデルは、同じ癖を持つ兄弟と一緒に出ることが多いので、見つからないモデルをまとめて使う
    const list = [...samples.values()].filter(v => share(v, tiles) < floor).flat()
    if (!list.length) return done(rates) // 多く調べたら、見つかっていた
    const train = list.filter(v => !later.includes(v.file)), held = list.filter(v => later.includes(v.file)), was = Math.round(share(list, tiles) * 1000) / 1000, tried: Check[] = []
    const fail = () => { notices.push({ kind: 'rebuild', id: s.id, pattern: was, images: list.length, tried }); return done(rates) }
    if (list.length < least / PER_TABLE) return fail()

    // 縮めて配られている画像もあるので、画像の大きさと、今の型の大きさのどれでも作ってみて、いちばん見つかるものを使う
    const made = [common(list.map(v => v.size)), ...tiles.map(t => t.sizes)].flatMap(sizes => {
      const waves = train.flatMap(v => sizes.flatMap(size => v.waves.get(size.join('x')) ?? []))
      return waves.length < train.length / 2 ? [] : [{ maker: 'xai', name: `${s.template}-${today.slice(0, 7)}`, sizes, threshold: NEW_THRESHOLD, weights: rebuildTile(waves) } satisfies Tile]
    }).filter(isTile)
    const [tile] = made.map(t => ({ t, share: share(held, [t]) })).sort((a, b) => b.share - a.share).map(v => v.t)
    if (!tile) return fail()
    const next = { ...current, tiles: [...tiles, tile] }, check: Check = { human: 0, others: 0, kept: [], held: Math.round(share(held, next.tiles) * 1000) / 1000 }
    // 癖は JPEG の升目と間違えやすいので、人の絵を同じ大きさの JPEG にしたものでも確かめる
    for (const b of human) check.human += +(await Promise.all(tile.sizes.map(async ([w, h]) => {
      const same = new Bun.Image(b).resize(w, h, { fit: 'fill' })
      return (await Promise.all([same.png().bytes(), same.jpeg({ quality: 85 }).bytes()].map(async v => findTile((await decode(await v)).pixels, [tile])?.found))).includes(true)
    }))).includes(true)
    let others = 0, total = 0
    for (const o of sources) if (o.maker !== s.maker) try {
      for await (const { pixels } of images(pick(await files(o), look))) { total++; others += +!!findTile(pixels, [tile])?.found }
    } catch (e) { console.error(o.id, e) }
    if (!total && sources.some(o => o.maker !== s.maker)) throw new Error('no images of other makers')
    check.others = total && Math.round(others / total * 1000) / 1000
    if (!reject(check, s.least).length) return done((await measure(spread(later, Math.ceil(look / PER_TABLE)), s.maker, next)).rates, [{ id: s.id, before: was, added: true, check }], next)
    tried.push(check)
    return fail()
  }

  /** データ集を 1 つ点検する */
  const inspectSource = async (s: Source, last: Entry | undefined, current: TemplateSet): Promise<Result> => {
    const all = await files(s), newest = all.at(-1)?.name, notices: Notice[] = []
    if (!newest) throw new Error(`no image: ${s.id}`)
    // 表のデータ集は、モデルが増えると、同じ名前のまま中身が入れ替わる
    if (last && (s.models ? lists.get(s.repo)!.lastModified.slice(0, 10) < last.date : last.newest === newest)) return { report: [last], notices: now.getTime() - Date.parse(last.date) >= 60 * DAY ? [{ kind: 'stale', id: s.id }] : [], changes: [], set: null }

    // 新しいほうから、間をあけて調べる
    const { rates, sizes, models } = await measure(pick(all, look), s.maker, current)
    const done = (rates: Rates, changes: Change[] = [], set: TemplateSet | null = null): Result => ({ report: [{ id: s.id, date: today, newest, rates }], notices, changes, set })
    if (last) for (const what of ['fill', 'line'] as const) {
      // 枚数が少ないと偶然でも動くので、10 ポイント以上で、ばらつきの 2 倍も超えたときだけ知らせる
      const before = last.rates[what], after = rates[what], noise = Math.sqrt(before * (1 - before) / last.rates.flat + after * (1 - after) / rates.flat)
      if (before - after >= Math.max(.1, 2 * noise)) notices.push({ kind: 'drop', id: s.id, what, before, after })
    }

    if (s.models) return followTile(s, all, current, rates, models, notices, done)

    // 模様が見つからなくなったか、知らない大きさの画像が増えたら、型を作り直す
    const at = latestTemplate(current.list, s.template), template = current.list[at]!
    const known = ([w, h]: Size) => !template.sizes.length || template.sizes.some(([a, b]) => a === w && b === h), fresh = common(sizes).filter(v => !known(v))
    if (s.fixed || rates.pattern >= .9 && !fresh.length) return done(rates)
    const sample = pick(all, more), train = sample.filter((_, i) => i % 3), held = sample.filter((_, i) => i % 3 === 0), tried: Check[] = []
    const fail = () => { notices.push({ kind: 'rebuild', id: s.id, pattern: rates.pattern, images: sample.length, tried }); return done(rates) }
    if (sample.length < least) return fail()

    const spectra: Float32Array[] = [], seen: Size[] = []
    for await (const { pixels, original } of images(train)) {
      spectra.push(wholeSpectrum(pixels))
      seen.push([original.width, original.height])
    }
    // まず、今の型に新しい画像の分を足す。模様が丸ごと変わっていて足りなければ、新しい画像だけで作った型を、別の型として足す
    const mixed = Int8Array.from(current.data), added = new Int8Array(current.data.length + PATTERN_LENGTH), old = mixed.subarray(at * PATTERN_LENGTH, (at + 1) * PATTERN_LENGTH)
    old.set(rebuild(old, spectra, [...template.sizes, ...seen]))
    added.set(current.data)
    added.set(rebuild(new Int8Array(PATTERN_LENGTH), spectra, seen), current.data.length)
    const candidates: TemplateSet[] = [
      { ...current, list: current.list.map((t, i) => i === at ? { ...t, sizes: [...t.sizes, ...fresh] } : t), data: mixed },
      { ...current, list: [...current.list, { maker: template.maker, name: `${s.template}-${today.slice(0, 7)}`, sizes: template.sizes.length ? common(seen) : [] }], data: added },
    ]

    const own = (found: (string | null)[]) => found.filter(m => m === s.maker).length
    const older = all.slice(0, -more * 5), groups: { same: boolean; list: readonly File[]; before: number }[] = []
    for (const o of older.length ? sources : sources.filter(o => o !== s)) try { // 読めないデータ集は飛ばし、読めるものだけで確かめる
      const list = pick(o === s ? older : await files(o), look)
      groups.push({ same: o.maker === s.maker, list, before: own(await makers(list, current)) })
    } catch (e) {
      if (o === s) throw e
      console.error(o.id, e)
    }
    if (groups.every(g => g.same) && sources.some(o => o.maker !== s.maker)) throw new Error('no images of other makers')
    for (const [n, set] of candidates.entries()) {
      const kept: [number, number][] = [], check: Check = { human: 0, others: 0, kept, held: 0 }
      let others = 0, total = 0
      for (const b of human) for (const v of [b, await new Bun.Image(b).jpeg({ quality: 85 }).bytes()]) {
        const { pixels, original } = await decode(v)
        check.human += +(await findPattern(pixels, original, set)).found
      }
      for (const { same, list, before } of groups) {
        const found = await makers(list, set)
        if (same) kept.push([before, own(found)])
        else { others += own(found); total += found.length }
      }
      const tested = (await measure(held, s.maker, set)).rates
      check.others = total && Math.round(others / total * 1000) / 1000
      check.held = tested.pattern
      if (!reject(check).length) return done(tested, [{ id: s.id, before: rates.pattern, added: n === 1, check }], set)
      tried.push(check)
    }
    return fail()
  }

  const out: Result = { report: [], notices: [], changes: [], set: null }
  for (const s of sources) {
    const last = previous.find(e => e.id === s.id)
    if (s.fixed && last) { out.report.push(last); continue }
    try {
      const r = await inspectSource(s, last, out.set ?? set)
      out.report.push(...r.report)
      out.notices.push(...r.notices)
      out.changes.push(...r.changes)
      out.set = r.set ?? out.set
    } catch (e) { // 1 つが読めなくても、前の結果を残して、ほかの点検を続ける
      console.error(s.id, e)
      if (last) out.report.push(last)
      out.notices.push({ kind: 'failed', id: s.id })
    }
  }
  return out
}

if (import.meta.main) {
  const root = `${import.meta.dir}/..`, out = process.argv[2] ?? `${root}/watch-out`, latest = Bun.file(`${root}/reports/latest.json`)
  const human = await Promise.all([...new Bun.Glob('*.webp').scanSync({ cwd: `${root}/test/fixtures/human`, absolute: true })].sort().map(f => Bun.file(f).bytes()))
  const get = (url: string, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(60_000) })
  const { set, ...rest } = await watch({ get, now: new Date(), sources: all, human, set: { list: TEMPLATES, data: await loadTemplates(), tiles: TILES }, previous: await latest.exists() ? await latest.json() : [] })
  await mkdir(out, { recursive: true })
  await Bun.write(`${out}/result.json`, JSON.stringify({ ...rest, list: set?.list ?? null, tiles: set?.tiles ?? null }, null, 2))
  if (set) await Bun.write(`${out}/templates.bin`, set.data)
  console.log(JSON.stringify(rest, null, 2))
}
