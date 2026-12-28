import { mkdir } from 'node:fs/promises'
import { decode, DecodeError } from '../src/decode'
import { findPattern, FLAT_THRESHOLD, inspect, loadTemplates, PATTERN_LENGTH, type Size, TEMPLATES, type TemplateSet, wholeSpectrum } from '../src/index'
import { FILE_NAME, loader } from './fetch'
import { type Check, latestTemplate, rebuild, reject } from './rebuild'
import sources from './sources.json'

/** 公開されているデータ集。fixed は、もう増えないもの。はじめの 1 回と、型を作り直したときの確認だけに使う */
export interface Source { id: string; maker: string; model: string; template: string; repo: string; files: string; license: string; fixed?: boolean }
/** 見つかった割合（0〜1）。fill と line は、平らな絵（flat 枚）の中での割合 */
export interface Rates { images: number; flat: number; record: number; pattern: number; fill: number; line: number; any: number }
/** date は、新しい画像を最後に見た日。newest は、そのときのいちばん新しい画像 */
export interface Entry { id: string; date: string; newest: string; rates: Rates }
/** 人に知らせること。文は apply.ts で書く。ここでは外から取ってきた画像を開くので、文を渡すと、何でも書き込めてしまう */
export type Notice = { id: string } & (
  | { kind: 'stale' } // 新しい画像が増えない
  | { kind: 'failed' } // 点検できなかった
  | { kind: 'drop'; what: 'fill' | 'line'; before: number; after: number }
  | { kind: 'rebuild'; pattern: number; images: number; tried: Check[] } // 型を作り直しても使えない。tried が空なら、画像が足りない
)
/** 変えた型。before は、変える前の型で見つかった割合。added は、今の型を直さずに 1 つ足したか */
export interface Change { id: string; before: number; added: boolean; check: Check }
export interface Result { report: Entry[]; notices: Notice[]; changes: Change[]; set: TemplateSet | null }
export interface Setup {
  get: (url: string) => Promise<Response>
  now: Date
  set: TemplateSet
  sources: readonly Source[]
  previous: readonly Entry[]
  /** 人が作った画像 */
  human: readonly Uint8Array[]
  /** 1 回に調べる枚数、作り直すときに見る枚数、作り直すのに要る枚数、失敗したときに待つ長さ */
  look?: number; more?: number; least?: number; wait?: number
}
interface File { name: string; url: string }

const DAY = 86_400_000
/** 並びから n 個を、間をあけて取り出す */
const spread = <T>(list: readonly T[], n: number) => list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor(i * list.length / n)]!)
/** 数字の部分を数として比べ、古い順に並べる */
const order = new Intl.Collator('en', { numeric: true }).compare
/** 並びのうち、1 割以上を占める大きさ */
const common = (list: readonly Size[]) => [...new Map(list.map(v => [v.join('x'), v])).values()].filter(([w, h]) => list.filter(([a, b]) => a === w && b === h).length >= list.length / 10)

export async function watch({ get, now, set, sources, previous, human, look = 40, more = 360, least = 120, wait = 5000 }: Setup): Promise<Result> {
  const load = loader(get, wait), today = now.toISOString().slice(0, 10)
  const lists = new Map<string, { sha: string; siblings: { rfilename: string }[] }>()
  /** データ集にある画像を、古い順に返す */
  const files = async ({ repo, files }: Source): Promise<File[]> => {
    if (!lists.has(repo)) lists.set(repo, JSON.parse(new TextDecoder().decode(await load(`https://huggingface.co/api/datasets/${repo}`))))
    const { sha, siblings } = lists.get(repo)!, match = new RegExp(files)
    return siblings.map(s => s.rfilename).filter(f => match.test(f) && FILE_NAME.test(f)).sort(order).map(name => ({ name, url: `https://huggingface.co/datasets/${repo}/resolve/${sha}/${name}` }))
  }
  /** 画像を順に開く。壊れた画像は、1 割まで飛ばす */
  async function* images(list: readonly File[]) {
    let broken = 0
    for (const { url } of list) {
      const bytes = await load(url)
      try { yield { bytes, ...await decode(bytes) } } catch (e) {
        if (!(e instanceof DecodeError) || ++broken > Math.ceil(list.length / 10)) throw e
      }
    }
  }
  /** 手がかりごとに、見つかる割合を測る */
  const measure = async (list: readonly File[], maker: string, templates: TemplateSet) => {
    const count = { flat: 0, record: 0, pattern: 0, fill: 0, line: 0, any: 0 }, sizes: Size[] = []
    for await (const { bytes, pixels, original } of images(list)) {
      const r = await inspect(bytes, pixels, { original, templates }), has = (kind: string) => +r.clues.some(c => c.kind === kind)
      sizes.push([original.width, original.height])
      count.record += has('record'); count.fill += has('fill'); count.line += has('line')
      count.pattern += +(r.pattern.found && r.pattern.maker === maker)
      count.flat += +(r.fill.flat >= FLAT_THRESHOLD)
      count.any += +!!r.clues.length
    }
    const share = (v: number, of = sizes.length) => of ? Math.round(v / of * 1000) / 1000 : 0
    const rates: Rates = { images: sizes.length, flat: count.flat, record: share(count.record), pattern: share(count.pattern), fill: share(count.fill, count.flat), line: share(count.line, count.flat), any: share(count.any) }
    return { rates, sizes }
  }
  /** 画像ごとに、模様から分かった会社 */
  const makers = async (list: readonly File[], set: TemplateSet) => {
    const out: (string | null)[] = []
    for await (const { pixels, original } of images(list)) { const h = await findPattern(pixels, original, set); out.push(h.found ? h.maker : null) }
    return out
  }

  /** データ集を 1 つ点検する */
  const inspectSource = async (s: Source, last: Entry | undefined, current: TemplateSet): Promise<Result> => {
    const all = await files(s), newest = all.at(-1)?.name, notices: Notice[] = []
    if (!newest) throw new Error(`no image: ${s.id}`)
    if (last?.newest === newest) return { report: [last], notices: now.getTime() - Date.parse(last.date) >= 60 * DAY ? [{ kind: 'stale', id: s.id }] : [], changes: [], set: null }

    // 新しいほうから、間をあけて調べる
    const { rates, sizes } = await measure(spread(all.slice(-look * 5), look), s.maker, current)
    const done = (rates: Rates, changes: Change[] = [], set: TemplateSet | null = null): Result => ({ report: [{ id: s.id, date: today, newest, rates }], notices, changes, set })
    if (last) for (const what of ['fill', 'line'] as const) {
      // 枚数が少ないと偶然でも動くので、10 ポイント以上で、ばらつきの 2 倍も超えたときだけ知らせる
      const before = last.rates[what], after = rates[what], noise = Math.sqrt(before * (1 - before) / last.rates.flat + after * (1 - after) / rates.flat)
      if (before - after >= Math.max(.1, 2 * noise)) notices.push({ kind: 'drop', id: s.id, what, before, after })
    }

    // 模様が見つからなくなったか、知らない大きさの画像が増えたら、型を作り直す
    const at = latestTemplate(current.list, s.template), template = current.list[at]!
    const known = ([w, h]: Size) => !template.sizes.length || template.sizes.some(([a, b]) => a === w && b === h), fresh = common(sizes).filter(v => !known(v))
    if (s.fixed || rates.pattern >= .9 && !fresh.length) return done(rates)
    const sample = spread(all.slice(-more * 5), more), train = sample.filter((_, i) => i % 3), held = sample.filter((_, i) => i % 3 === 0), tried: Check[] = []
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
      { list: current.list.map((t, i) => i === at ? { ...t, sizes: [...t.sizes, ...fresh] } : t), data: mixed },
      { list: [...current.list, { maker: template.maker, name: `${s.template}-${today.slice(0, 7)}`, sizes: template.sizes.length ? common(seen) : [] }], data: added },
    ]

    const own = (found: (string | null)[]) => found.filter(m => m === s.maker).length
    const older = all.slice(0, -more * 5), rivals = await Promise.all(sources.filter(o => o !== s).map(async o => [o, await files(o)] as const))
    const groups = [...older.length ? [[s, older]] as const : [], ...rivals].map(([o, list]) => ({ same: o.maker === s.maker, list: spread(list.slice(-look * 5), look) }))
    const before = await Promise.all(groups.map(async g => g.same ? own(await makers(g.list, current)) : 0))
    for (const [n, set] of candidates.entries()) {
      const kept: [number, number][] = [], check: Check = { human: 0, others: 0, kept, held: 0 }
      let others = 0, total = 0
      for (const b of human) for (const v of [b, await new Bun.Image(b).jpeg({ quality: 85 }).bytes()]) {
        const { pixels, original } = await decode(v)
        check.human += +(await findPattern(pixels, original, set)).found
      }
      for (const [i, { same, list }] of groups.entries()) {
        const found = await makers(list, set)
        if (same) kept.push([before[i]!, own(found)])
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
  const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(60_000) })
  const { set, ...rest } = await watch({ get, now: new Date(), sources, human, set: { list: TEMPLATES, data: await loadTemplates() }, previous: await latest.exists() ? await latest.json() : [] })
  await mkdir(out, { recursive: true })
  await Bun.write(`${out}/result.json`, JSON.stringify({ ...rest, list: set?.list ?? null }, null, 2))
  if (set) await Bun.write(`${out}/templates.bin`, set.data)
  console.log(JSON.stringify(rest, null, 2))
}
