import type { Pixels } from './fill.js'
import { findFrames, findPanels } from './frames.js'
import { brightness, flipSpectrum, matchPattern, PATTERN_LENGTH, PATTERN_SIZE, type Plane, spectrumOf } from './pattern.js'
import { type Rect, resample } from './resize.js'
import { loadTemplates, type Template, TEMPLATES } from './templates.js'
import type { Tile } from './tile.js'

/**
 * found は、score が threshold 以上のときに true。cropped は、切り抜かれた画像とみて照合したときに true。
 * flipped は、左右を反転した向きで見つかったときに true。frame は、画像の一部だけで見つかったときの、その範囲
 */
export interface PatternHit { maker: Template['maker']; score: number; threshold: number; cropped: boolean; flipped: boolean; frame: Rect | null; found: boolean }

export const WHOLE_THRESHOLD = 5
export const CROPPED_THRESHOLD = 6 // 位置を変えて何度も比べるので、偶然の一致に備えて高くする
export const TRIMMED_THRESHOLD = 7 // 縦と横の両方で位置を変えるので、さらに高くする
export const SMALL_THRESHOLD = 9 // 元の絵の半分より小さな切り抜き。人の絵の切り抜き 580 枚で、偶然の一致は 7.8 点まであった
const X_LONG_SIDES = [1200, 2048] // X は、長い辺をこのどちらかに縮めて配る

/** 型と、その中身。data には、list の順に PATTERN_LENGTH 個ずつ並べる。tiles は、升目の癖の型。なければ組み込みの型を使う */
export interface TemplateSet { list: readonly Template[]; data: Int8Array; tiles?: readonly Tile[] }

const spectrumAt = (p: Plane, width: number, height: number) => spectrumOf({ data: resample(p.data, 1, p.width, p.height, width, height), width, height })
/** 絵の全体を、照合に使う大きさに引き伸ばして波を読む。型を作るときも、これを使う */
export const wholeSpectrum = (pixels: Pixels): Float32Array => spectrumAt(brightness(pixels), PATTERN_SIZE, PATTERN_SIZE)
const best = (hits: PatternHit[]) => hits.reduce((a, b) => b.score > a.score ? b : a)

/**
 * Google と OpenAI の画像に共通する模様を探す。original は、渡す前に縮めたときの、元の画像の大きさ。
 * set を渡すと、組み込みの型の代わりに使う。
 * 見つからない画像では、切り抜かれた場合をすべて試すので数秒かかる。ブラウザでは Worker の中で呼ぶとよい
 */
export async function findPattern(pixels: Pixels, original: { width: number; height: number } = pixels, set?: TemplateSet): Promise<PatternHit> {
  const { list, data } = set ?? { list: TEMPLATES, data: await loadTemplates() }, template = (i: number) => data.subarray(i * PATTERN_LENGTH, (i + 1) * PATTERN_LENGTH)
  const compare = (p: Plane, frame: Rect | null) => {
    const spectrum = spectrumAt(p, PATTERN_SIZE, PATTERN_SIZE)
    return best([spectrum, flipSpectrum(spectrum)].flatMap((s, side) => list.map(({ maker }, i) => {
      const score = matchPattern(s, template(i))
      return { maker, score, threshold: WHOLE_THRESHOLD, cropped: false, flipped: side === 1, frame, found: score >= WHOLE_THRESHOLD }
    })))
  }
  const plane = brightness(pixels), whole = compare(plane, null)
  if (whole.found) return whole

  // デザインに四角く貼られた絵と、スクリーンショットのように余白や文字と一緒に写った絵
  for (const frame of [...findPanels(pixels), ...findFrames(pixels)]) {
    const hit = compare(brightness(pixels, frame), frame)
    if (hit.found) return hit
  }

  // 大きさを問わない型（sizes が空）は、同じ会社のどの大きさにも置いてみる
  const sizesOf = ({ maker, sizes }: Template) => sizes.length ? sizes : list.filter(t => t.maker === maker).flatMap(t => t.sizes)

  // 上下だけ、または左右だけを切り取った画像。元の形の中に置いたときの大きさに引き伸ばす。縮小や拡大の後でもよい
  const aspect = pixels.width / pixels.height, spectra = new Map<string, Float32Array>(), hits: PatternHit[] = []
  const place = (i: number, width: number, height: number, threshold: number) => {
    const key = `${width}x${height}`, cut = spectra.get(key) ?? spectrumAt(plane, width, height) // 同じ大きさの波は使い回す
    spectra.set(key, cut)
    const score = matchPattern(cut, template(i), { x: PATTERN_SIZE - width, y: PATTERN_SIZE - height })
    hits.push({ maker: list[i]!.maker, score, threshold, cropped: true, flipped: false, frame: null, found: score >= threshold })
  }
  for (const [i, t] of list.entries()) for (const [w, h] of sizesOf(t)) {
    const width = Math.round(PATTERN_SIZE * Math.min(1, aspect * h / w)), height = Math.round(PATTERN_SIZE * Math.min(1, w / h / aspect))
    const short = Math.min(width, height)
    if (short >= 400 && short <= 1014) place(i, width, height, CROPPED_THRESHOLD)
  }
  // 四辺を切り取った画像。元の大きさが分からないと置けないので、切り取った後に縮小や拡大をしていないものだけを調べる
  if (!hits.some(h => h.found)) for (const [i, t] of list.entries()) for (const [w, h] of sizesOf(t)) {
    for (const k of new Set([1, ...X_LONG_SIDES.map(side => Math.min(1, side / Math.max(w, h)))])) {
      const width = Math.round(PATTERN_SIZE * original.width / Math.round(w * k)), height = Math.round(PATTERN_SIZE * original.height / Math.round(h * k))
      const short = Math.min(width, height)
      if (short >= PATTERN_SIZE / 4 && Math.max(width, height) < PATTERN_SIZE) place(i, width, height, short < PATTERN_SIZE / 2 ? SMALL_THRESHOLD : TRIMMED_THRESHOLD)
    }
  }
  const found = hits.filter(h => h.found)
  return found.length ? best(found) : whole
}
