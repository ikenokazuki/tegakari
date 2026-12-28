import { loadTemplates, PATTERN_LENGTH, type Template, TEMPLATES, type TemplateSet, TILES } from '../src/index'
import { isTile } from '../src/tile'
import { FILE_NAME, loader } from './fetch'
import { type Check, latestTemplate, reject } from './rebuild'
import all from './sources.json'
import { writeTemplates, writeTiles } from './templates'
import { NEW_THRESHOLD } from './tiles'
import { compareTrust, fetchTrust, type Trust, writeTrust } from './trust'
import type { Change, Entry, Notice, Result, Source } from './watch'

const sources: readonly Source[] = all
const need = (ok: unknown, what: string) => { if (!ok) throw new Error(`invalid result: ${what}`) }
/** 決まった項目だけを持つか */
const exact = (o: object, ...keys: string[]) => typeof o === 'object' && !!o && Object.keys(o).sort().join() === keys.sort().join()
const isShare = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 1
const isCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000
const isCheck = (c: Check) => exact(c, 'human', 'others', 'kept', 'held') && isCount(c.human) && isShare(c.others) && isShare(c.held) && Array.isArray(c.kept) && c.kept.length <= 10 && c.kept.every(k => k.length === 2 && k.every(isCount))
const isSize = (v: readonly number[]) => v.length === 2 && v.every(n => isCount(n) && n)
const percent = (v: number) => `${Math.round(v * 100)}%`
const named = (id: string) => sources.find(s => s.id === id)!

function checkReport(report: readonly Entry[], now: Date): void {
  need(Array.isArray(report) && report.length && new Set(report.map(r => r.id)).size === report.length, 'report')
  for (const r of report) {
    const s = named(r.id)
    need(s && exact(r, 'id', 'date', 'newest', 'rates') && /^\d{4}-\d\d-\d\d$/.test(r.date) && Date.parse(r.date) <= now.getTime() && new RegExp(s.files).test(r.newest) && FILE_NAME.test(r.newest), `report ${s?.id}`)
    const { images, flat, ...shares } = r.rates
    need(exact(shares, 'record', 'pattern', 'fill', 'line', 'any') && Object.values(shares).every(isShare) && isCount(images) && images && isCount(flat) && flat <= images, `rates ${s.id}`)
  }
}
function checkNotice(n: Notice): boolean {
  if (!named(n.id)) return false
  switch (n.kind) {
    case 'stale': case 'failed': return exact(n, 'id', 'kind')
    case 'drop': return exact(n, 'id', 'kind', 'what', 'before', 'after') && ['fill', 'line'].includes(n.what) && isShare(n.before) && isShare(n.after)
    case 'rebuild': return exact(n, 'id', 'kind', 'pattern', 'images', 'tried') && isShare(n.pattern) && isCount(n.images) && Array.isArray(n.tried) && n.tried.length <= 2 && n.tried.every(isCheck)
    default: return false
  }
}
/** 変えたと言っている型だけが変わっていて、どれも合格の条件を満たしているか */
async function checkTemplates(set: TemplateSet | null, changes: readonly Change[]): Promise<void> {
  need(Array.isArray(changes) && !!set === !!changes.length && new Set(changes.map(c => c.id)).size === changes.length, 'changes')
  need(changes.every(c => named(c.id) && !named(c.id).fixed && exact(c, 'id', 'before', 'added', 'check') && isShare(c.before) && typeof c.added === 'boolean' && isCheck(c.check) && !reject(c.check, named(c.id).least).length), 'changes')
  if (!set) return
  const { list, data, tiles = TILES } = set, now = await loadTemplates(), part = (d: Int8Array, i: number) => Buffer.from(d.buffer, d.byteOffset + i * PATTERN_LENGTH, PATTERN_LENGTH)
  // 升目の癖は、足すだけで、前からある型は変えない
  const habits = changes.filter(c => named(c.id).models), patterns = changes.filter(c => !named(c.id).models)
  need(habits.every(c => c.added) && tiles.length === TILES.length + habits.length && TILES.every((t, i) => JSON.stringify(t) === JSON.stringify(tiles[i])), 'tiles')
  need(tiles.slice(TILES.length).every((t, i) => {
    const s = named(habits[i]!.id)
    return exact(t, 'maker', 'name', 'sizes', 'threshold', 'weights') && t.maker === s.maker && t.name.startsWith(`${s.template}-`) && /^-\d{4}-\d\d$/.test(t.name.slice(s.template.length))
      && isTile(t) && t.threshold === NEW_THRESHOLD && t.weights.every(v => Math.abs(v) < 100)
  }), 'tiles')
  const added = patterns.filter(c => c.added).map(c => named(c.id)), mended = patterns.filter(c => !c.added).map(c => latestTemplate(TEMPLATES, named(c.id).template))
  need(data.length === list.length * PATTERN_LENGTH && list.length === TEMPLATES.length + added.length, 'templates')
  need(list.every((t, i) => {
    const old = TEMPLATES[i], s = added[i - TEMPLATES.length]
    return exact(t, 'maker', 'name', 'sizes') && t.sizes.every(isSize)
      && (old ? t.name === old.name && t.maker === old.maker : t.maker === s!.maker && t.name.startsWith(`${s!.template}-`) && /^-\d{4}-\d\d$/.test(t.name.slice(s!.template.length)))
      && (!old || mended.includes(i) || JSON.stringify(t.sizes) === JSON.stringify(old.sizes) && part(data, i).equals(part(now, i)))
  }), 'templates')
}

/** issue の題と文。点検からは種類と数だけを受け取り、文はここで書く */
function describe(n: Notice): { title: string; body: string } {
  const s = named(n.id), sign = s.models ? '16 画素ごとの癖' : '模様'
  switch (n.kind) {
    case 'stale': return { title: `新しい画像が 60 日以上増えていません: ${s.id}`, body: `${s.repo} の画像が増えていません。ほかのデータ集を探して、tools/sources.json に足すかを決めてください。` }
    case 'failed': return { title: `点検できませんでした: ${s.id}`, body: `${s.repo} の画像を調べられませんでした。表には、前の結果を残しています。データ集が消えたか、通信に失敗したかを、記録で確かめてください。` }
    case 'drop': return { title: `${{ fill: '塗り', line: '線' }[n.what]}の検査で見つかる割合が落ちました: ${s.id}`, body: `平らな絵で見つかる割合が、${percent(n.before)} から ${percent(n.after)} に落ちました。生成 AI の描き方が変わったかもしれません。` }
    case 'rebuild': return {
      title: `${sign}の型を作り直せませんでした: ${s.id}`,
      body: [`新しい画像で${sign}が見つかる割合は ${percent(n.pattern)} です。作り直した型は、次の理由で使えません。`, '',
        ...n.tried.length ? n.tried.flatMap((c, i) => reject(c, s.least).map(r => `- ${i || s.models ? '新しい画像だけの型' : '今の型に足した型'}: ${r}`)) : [`- 画像が ${n.images} 枚しかないか、大きさがばらばらで、型を作れない`]].join('\n'),
    }
  }
}
function describeChanges(changes: readonly Change[], report: readonly Entry[], trust: Trust | null): string {
  const out = ['毎週の点検が作りました。確かめ方と条件は CONTRIBUTING.md にあります。この中身での試験は、点検の中で通っています。', '**取り込むと、新しい版が npm に出ます。**']
  for (const { id, before, added, check } of changes) out.push(`## ${named(id).model}の${named(id).models ? '16 画素ごとの癖' : '模様'}の型`, [
    named(id).models ? `- 癖の見つからないモデルの新しい画像で見つかる割合: 今の型で ${percent(before)}、足した型で ${percent(check.held)}（型を作るのに使っていない画像で測定）`
      : `- 新しい画像で見つかる割合: 今の型で ${percent(before)}、作り直した型で ${percent(check.held)}（型を作るのに使っていない ${report.find(r => r.id === id)?.rates.images ?? 0} 枚）`,
    `- 作り方: ${added ? '新しい画像だけで作った型を 1 つ足した。前からある型は変えていない' : '今の型に、新しい画像の分を足した'}`,
    `- 人の絵での誤り: ${check.human} 枚`, `- ほかの会社の画像の取り違え: ${percent(check.others)}`,
    ...check.kept.map(([a, b]) => `- 前からある画像で見つかる数: ${a} 枚から ${b} 枚`),
  ].join('\n'), `取り込む前に、[データ集](https://huggingface.co/datasets/${named(id).repo})に、人の絵やほかの会社の画像が混ざり始めていないかを見てください。混ざった画像に共通の模様があると、それを型にしてしまいます。`)
  if (trust) {
    const { added, removed } = compareTrust(trust)
    out.push('## C2PA の発行元のリスト', '[公式のリスト](https://github.com/c2pa-org/conformance-public)を取り直しました。')
    for (const [title, names] of [['増えた証明書', added], ['消えた証明書', removed]] as const) if (names.length) out.push(title, ['```', ...names, '```'].join('\n'))
  }
  return out.join('\n\n')
}

/** README の表。測った日と枚数をつける */
export function table(report: readonly Entry[]): string {
  const rows = report.map(({ id, date, rates: r }) => {
    const s = named(id), flat = (v: number) => r.flat ? percent(v) : '-'
    return `| ${s.model} | [${s.repo.split('/')[1]}](https://huggingface.co/datasets/${s.repo}) | ${date} | ${r.images} | ${percent(r.pattern)} | ${flat(r.fill)}（${r.flat} 枚） | ${flat(r.line)} | ${percent(r.any)} |`
  })
  return ['| モデル | データ集 | 測った日 | 枚数 | 模様 | 塗り（平らな絵の枚数） | 線（同じ） | どれか 1 つ以上 |', '|---|---|---|---:|---:|---:|---:|---:|', ...rows].join('\n')
}

/** 1 つ上のパッチの版にする */
export async function bump(root: string): Promise<void> {
  const file = Bun.file(`${root}/package.json`), text = await file.text()
  await Bun.write(file, text.replace(/("version": "\d+\.\d+\.)(\d+)"/, (_, head: string, patch: string) => `${head}${+patch + 1}"`))
}

/**
 * 点検の結果をファイルに書き込み、issue と取り込みの依頼の文を返す。
 * 点検では、外から取ってきた画像を開くので、結果をそのまま信じず、決まった形の数だけを受け取る。
 * trust は、取り直した発行元のリスト。変わっていなければ null
 */
export async function apply({ report, notices, changes, set }: Result, { root = `${import.meta.dir}/..`, trust = null, now = new Date() }: { root?: string; trust?: Trust | null | 'failed'; now?: Date } = {}): Promise<{ issues: { title: string; body: string }[]; pr: string }> {
  checkReport(report, now)
  need(Array.isArray(notices) && notices.length <= sources.length * 4 && notices.every(checkNotice), 'notice')
  await checkTemplates(set, changes)

  await Bun.write(`${root}/reports/latest.json`, JSON.stringify(report, null, 2) + '\n')
  const readme = Bun.file(`${root}/README.md`), marks = /(<!-- rates -->\n)[\s\S]*?(<!-- \/rates -->)/, text = await readme.text()
  need(marks.test(text), 'README')
  await Bun.write(readme, text.replace(marks, (_, a: string, b: string) => `${a}${table(report)}\n${b}`))
  if (set) await writeTemplates(set.list as Template[], set.data, `${root}/data`)
  if (set?.tiles) await writeTiles(set.tiles, `${root}/data`)
  const fresh = trust === 'failed' ? null : trust
  if (fresh) await writeTrust(`${root}/data`, fresh)
  if (set || fresh) await bump(root) // 取り込まれたら、新しい版として出す

  const issues = notices.map(describe)
  if (trust === 'failed') issues.push({ title: 'C2PA の発行元のリストを取り直せませんでした', body: '公式の置き場所か書き方が変わったかもしれません。記録と tools/trust.ts を確かめてください。前のリストは、そのまま使っています。' })
  return { issues, pr: describeChanges(changes, report, fresh) }
}

if (import.meta.main) {
  const from = process.argv[2] ?? `${import.meta.dir}/../watch-out`, { list, tiles, ...rest } = await Bun.file(`${from}/result.json`).json()
  const trust = await fetchTrust(loader(url => fetch(url, { signal: AbortSignal.timeout(60_000) }), 5000)).catch((e: unknown) => { console.error(e); return 'failed' as const })
  const out = await apply({ ...rest, set: list && { list, tiles, data: new Int8Array(await Bun.file(`${from}/templates.bin`).arrayBuffer()) } }, { trust })
  await Bun.write(`${from}/submit.json`, JSON.stringify(out, null, 2))
}
