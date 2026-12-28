import { PATTERN_LENGTH, type Size, type Template } from '../src/index'

const RADIUS = 250, COLS = RADIUS + 1

/** 8 画素と 16 画素の升目に当たる波。人の JPEG や、画像を分けて作る処理にも出るので、型に入れない */
function grid(sizes: readonly Size[]): Uint8Array {
  const out = new Uint8Array(PATTERN_LENGTH / 2)
  for (const [w, h] of sizes) for (const cell of [8, 16]) for (let a = 0; a < cell; a++) for (let b = -cell; b <= cell; b++) {
    const cx = w * a / cell, cy = h * b / cell
    for (let y = Math.max(-RADIUS, Math.ceil(cy - 2)); y <= Math.min(RADIUS, cy + 2); y++) for (let x = Math.max(0, Math.ceil(cx - 2)); x <= Math.min(RADIUS, cx + 2); x++) out[(y + RADIUS) * COLS + x] = 1
  }
  return out
}
/** 0 でない所の大きさの平均を 1 にそろえる */
function level(t: Float64Array): Float64Array {
  let sum = 0, count = 0
  for (let i = 0; i < t.length; i += 2) if (t[i] || t[i + 1]) { sum += t[i]! ** 2 + t[i + 1]! ** 2; count++ }
  const k = 1 / Math.sqrt(sum / count || 1)
  return t.map(v => v * k)
}

/** 同じ生成 AI の型のうち、いちばん後に足したものの番号。足した型の名前は、元の名前の後に年と月を付けたもの */
export const latestTemplate = (list: readonly Template[], name: string) => list.reduce((last, t, i) => t.name === name || t.name.startsWith(`${name}-`) ? i : last, -1)

/** 今の型と、新しい画像の波の平均を、強さをそろえて足す。今の型が 0 なら、新しい画像だけで作る。sizes は、元になる画像の大きさ */
export function rebuild(old: Int8Array, spectra: readonly Float32Array[], sizes: readonly Size[]): Int8Array {
  const mean = new Float64Array(PATTERN_LENGTH), skip = grid(sizes)
  for (const s of spectra) for (let i = 0; i < PATTERN_LENGTH; i++) mean[i]! += (i % 2 ? -s[i]! : s[i]!) / spectra.length // 虚部は符号を逆にして持つ
  for (let y = -RADIUS, i = 0; y <= RADIUS; y++) for (let x = 0; x < COLS; x++, i++) {
    if (skip[i] || Math.abs(y) <= 4 || x <= 4 || Math.hypot(x, y) > RADIUS) mean[i * 2] = mean[i * 2 + 1] = 0
  }
  const a = level(Float64Array.from(old)), b = level(mean), sum = level(a.map((v, i) => skip[i >> 1] ? 0 : v + b[i]!))
  return Int8Array.from(sum, v => Math.max(-127, Math.min(127, Math.round(v * 16))))
}

export interface Check {
  /** 人の絵で「あり」になった数 */
  human: number
  /** ほかの会社の画像を、この会社のものとした割合 */
  others: number
  /** これまでの画像の組ごとの、作り直す前と後に見つかった数 */
  kept: readonly (readonly [before: number, after: number])[]
  /** 型を作るのに使っていない新しい画像で、見つかった割合 */
  held: number
}
/** 作り直した型を使えない理由。空なら合格。least は、新しい画像で見つかる割合の下限 */
export function reject({ human, others, kept, held }: Check, least = .9): string[] {
  return [
    ...human ? [`人の絵 ${human} 枚で「あり」になる`] : [],
    // データ集には、ラベルを間違えた画像が数 % ある
    ...others > .1 ? [`ほかの会社の画像の ${(others * 100).toFixed(0)}% を、この会社のものとする`] : [],
    ...kept.filter(([before, after]) => after < before).map(([before, after]) => `これまでの画像で見つかる数が ${before} 枚から ${after} 枚に減る`),
    ...held < least ? [`新しい画像で見つかるのが ${(held * 100).toFixed(0)}% にとどまる`] : [],
  ]
}
