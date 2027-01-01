import type { Signature } from './c2pa.js'
import { CORE_THRESHOLD, FILL_THRESHOLD, type FillResult, FLAT_THRESHOLD, measureFill, type Pixels, type RGB, RIPPLE_THRESHOLD } from './fill.js'
import { LINE_THRESHOLD, type LineResult, measureLines, MIN_CELLS } from './lines.js'
import { findPattern, type PatternHit, type TemplateSet } from './match.js'
import { findParts } from './parts.js'
import { type Rect, resize } from './resize.js'
import { findTile, type TileHit } from './tile.js'
import { readName, readTraces, type Trace } from './traces.js'
import { readWatermark, type Watermark } from './watermark.js'

/** 強い順に、証拠、強い疑い、要確認、手がかりなし、判定不能。none は「AI ではない」という意味ではない */
export type Verdict = 'evidence' | 'strong' | 'check' | 'none' | 'unknown'
/** 見つかった手がかり。kind は増えたり減ったりするので、知らない値でも strength と text で扱えるようにしておく */
export interface Clue {
  kind: 'record' | 'name' | 'signature' | 'watermark' | 'pattern' | 'tile' | 'fill' | 'line' | 'part' | 'palette' | 'official'
  strength: 'evidence' | 'strong' | 'check'
  text: string
  /** 画像の一部だけで見つかったときの、その範囲。塗りと線の細かい場所は、fill.map と line.map にある */
  where: Rect | null
}
export interface Options {
  /** 元のファイル名。生成 AI が付ける名前の形かどうかだけを見て、結果には入れない */
  name?: string
  /** 平らな塗りの絵だと分かっているなら true。塗りと線の検査を、必ず、強めに使う */
  flat?: boolean
  /** 平らな塗りの色が決まっている絵で、その色に近い面だけの割合が threshold を下回ると疑う */
  palette?: { colors: readonly RGB[]; threshold: number }
  /** 渡す前に縮めたときの、元の画像の大きさ */
  original?: { width: number; height: number }
  /** tegakari/c2pa で確かめた署名 */
  signature?: Pick<Signature, 'state' | 'ai'> | null
  /** 模様と升目の癖の照合に、組み込みの型の代わりに使う型 */
  templates?: TemplateSet
}
export interface Report {
  verdict: Verdict
  clues: Clue[]
  traces: Trace[]
  watermark: Watermark | null | 'skipped'
  fill: FillResult
  line: LineResult | null
  /** 塗りと線の細かいばらつきが集まっている範囲 */
  parts: Rect[]
  pattern: PatternHit
  /** 升目の癖。縦横比の合う型がないか、pattern が見つかっていれば null */
  tile: TileHit | null
}
/** known は、平らな絵だと分かっているか */
export type Found = Omit<Report, 'verdict' | 'clues'> & Pick<Options, 'signature'> & { known: boolean }

const MAX_SIDE = 2048 // 塗りと線の境目は、長い辺をここまでに縮めて決めた
const MAX_PARTS = 3
const MAKERS = { google: 'Google の生成 AI', openai: 'OpenAI の生成 AI', xai: 'xAI の Grok' }
/** 署名を確かめられた範囲。ここにない状態の署名は、画像と合わないか読めないので、手がかりにしない（記録にある表示は、record で拾う） */
const SIGNED: Partial<Record<Signature['state'], string>> = {
  trusted: '発行元も確かめました', interim: '発行元は、更新の止まった古いリストで確かめました',
  unknown: '署名の後に変わっていませんが、発行元は確かめられません', expired: '証明書の期限が切れたか、取り消されています',
}
const percent = (v: number) => `${(v * 100).toFixed(1)}%`

/** 調べた結果を手がかりに直す。手がかりを足すときと外すときは、ここだけを直す */
export function judge({ traces, signature, watermark, pattern, tile, fill, line, parts, known }: Found, paletteThreshold = 0): Pick<Report, 'verdict' | 'clues'> {
  const clues: Clue[] = [], add = (kind: Clue['kind'], strength: Clue['strength'], text: string, where: Rect | null = null) => clues.push({ kind, strength, text, where })
  const records = traces.filter(t => t.ai && t.kind !== 'name'), name = traces.find(t => t.kind === 'name')
  if (records.length) add('record', 'evidence', `画像の記録に AI の表示があります: ${records.map(t => t.text).join(' / ')}`)
  const signed = signature?.ai && SIGNED[signature.state]
  if (signed) add('signature', 'evidence', `署名つきの記録に AI の表示があります（${signed}）`)
  if (watermark && watermark !== 'skipped') add('watermark', 'evidence', `${watermark.name} の公開の透かしと ${percent(watermark.match)} 一致します`)
  if (pattern.found) add('pattern', 'strong', `${MAKERS[pattern.maker]} の画像に共通する模様があります（${pattern.score.toFixed(1)} 点、境目 ${pattern.threshold} 点${pattern.flipped ? '。左右を反転した向き' : ''}）`, pattern.frame)
  if (tile?.found) add('tile', 'check', `${MAKERS[tile.maker]} の画像に多い、16 画素ごとの細かいくり返しがあります（${tile.score.toFixed(1)} 点、境目 ${tile.threshold} 点）`)
  if (name) add('name', 'strong', `ファイル名が、${name.text} の付ける名前の形です`)

  // 塗りと線は、平らな絵でだけ意味を持つ
  const usable = known || fill.flat >= FLAT_THRESHOLD
  const uneven = fill.whole && fill.whole.ratio < FILL_THRESHOLD && (!fill.ripple || fill.ripple.ratio > RIPPLE_THRESHOLD) ? fill.whole : null
  const shaky = line && line.jitter > LINE_THRESHOLD ? line : null
  // 平らな面が少ない画像では、片方だけのばらつきは、人が作った商品の画像にも多い
  const strength = known && fill.whole && fill.core < CORE_THRESHOLD && (fill.flat >= FLAT_THRESHOLD || uneven && shaky) ? 'strong' : 'check'
  if (usable && uneven) add('fill', strength, `同じ色に見える面の色が、細かくばらついています（一致 ${percent(uneven.ratio)}、境目 ${percent(FILL_THRESHOLD)}）`)
  if (usable && shaky) add('line', strength, `黒い線の濃さが、細かくぶれています（${shaky.jitter.toFixed(1)}、境目 ${LINE_THRESHOLD}）`)
  if (usable && !clues.some(c => c.kind === 'fill' || c.kind === 'line')) for (const where of parts.slice(0, MAX_PARTS)) add('part', 'check', '画像の一部に、塗りと線の細かいばらつきが集まっています', where)
  if (fill.palette && fill.palette.ratio < paletteThreshold) add('palette', 'check', `決まった色の面が、細かくばらついています（一致 ${percent(fill.palette.ratio)}、境目 ${percent(paletteThreshold)}）`)

  const verdict = (['evidence', 'strong', 'check'] as const).find(s => clues.some(c => c.strength === s))
  return { verdict: verdict ?? ((usable && (fill.whole || line)) || fill.palette ? 'none' : 'unknown'), clues }
}

/**
 * 画像を 1 枚調べて、AI を使った手がかりをまとめて返す。bytes は画像ファイルのバイト列、pixels は同じ画像の画素。
 * 手がかりのない画像では数秒かかる。ブラウザでは Worker の中で呼ぶとよい
 */
export async function inspect(bytes: Uint8Array, pixels: Pixels, { name = '', flat = false, palette, original = pixels, signature = null, templates }: Options = {}): Promise<Report> {
  const { width, height, data } = pixels
  if (data.length !== width * height * 4 || !data.length) throw new RangeError(`pixels must hold ${width}x${height} RGBA values`)
  const k = MAX_SIDE / Math.max(width, height), small = k < 1 ? resize(pixels, Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))) : pixels
  const file = readName(name), pattern = await findPattern(small, original, templates)
  const measured = measureFill(small, palette?.colors), { turns, ...fill } = measured, lines = measureLines(small)
  const found = {
    traces: [...readTraces(bytes), ...file ? [file] : []],
    watermark: original.width === width && original.height === height ? readWatermark(pixels) : 'skipped' as const,
    fill, line: lines.cells < MIN_CELLS ? null : lines, parts: findParts(measured, lines, small),
    pattern,
    tile: pattern.found ? null : findTile(small, templates?.tiles),
  }
  return { ...judge({ ...found, signature, known: flat }, palette?.threshold), ...found }
}
