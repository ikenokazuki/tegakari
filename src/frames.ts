import type { Pixels } from './fill.js'
import type { Rect } from './resize.js'

const MIN_SIDE = 300 // これより小さい絵では、模様が残らない
const TOLERANCE = 7 // JPEG の揺れ
const BLEED = 16 // 色を半分の細かさで持つ JPEG が、一度に扱う幅
const MAX_FOUND = 32 // 縁から少しずつ色が変わる絵では、範囲が際限なく増える
const MAX_FRAMES = 12

/**
 * スクリーンショットのように、余白や文字と一緒に写った絵の範囲を探す。
 * 四隅の色を紙の色とみて、紙の色だけの行と列で切り分けることを、切れなくなるまで繰り返す。
 * 途中の範囲も候補に残し、狭い順に返す。多ければ、広いものを残す。
 * 紙と同じ色の地を持つ絵は、端が分からないので狭くなる。
 */
export function findFrames({ data, width, height }: Pixels): Rect[] {
  const found = new Map<string, Rect>()

  /** 範囲の中で、紙の色だけではない行（または列）が続く区間 */
  const runs = (r: Rect, paper: number, rows: boolean): [number, number][] => {
    const lines = rows ? r.height : r.width, length = rows ? r.width : r.height, step = (rows ? 1 : width) * 4
    /** 紙と違う色の画素の数。limit を超えたら数えるのをやめる */
    const inked = (line: number, limit = length) => {
      let n = 0, i = ((r.y + (rows ? line : 0)) * width + r.x + (rows ? 0 : line)) * 4
      for (let k = 0; k < length && n <= limit; k++, i += step) {
        for (let c = 0; c < 4; c++) if (Math.abs(data[i + c]! - data[paper + c]!) > TOLERANCE) { n++; break }
      }
      return n
    }
    /** JPEG は絵の端の外側にも色をにじませる。端の近くで、色のある画素が急に増える行まで詰める */
    const tighten = (from: number, inward: 1 | -1) => {
      const near = Array.from({ length: BLEED }, (_, i) => inked(from + i * inward)), half = Math.max(...near) / 2
      return from + near.findIndex(n => n >= half) * inward
    }
    const out: [number, number][] = [], few = Math.floor(length / 200)
    let start = -1
    for (let line = 0; line <= lines; line++) {
      const blank = line === lines || inked(line, few) <= few
      if (!blank && start < 0) start = line
      if (blank && start >= 0) {
        if (line - start >= MIN_SIDE) out.push([start && tighten(start, 1), line === lines ? line : tighten(line - 1, -1) + 1])
        start = -1
      }
    }
    return out
  }
  const waiting: Rect[] = [{ x: 0, y: 0, width, height }]
  for (const r of waiting) { // 途中で増える
    if (found.size >= MAX_FOUND) break
    const right = r.x + r.width - 1, bottom = (r.y + r.height - 1) * width, top = r.y * width
    const papers = new Map([top + r.x, top + right, bottom + r.x, bottom + right].map(p => [data.subarray(p * 4, p * 4 + 4).join(), p * 4]))
    for (const paper of papers.values()) for (const rows of [true, false]) {
      for (const [from, to] of runs(r, paper, rows)) {
        const part = rows ? { ...r, y: r.y + from, height: to - from } : { ...r, x: r.x + from, width: to - from }
        const key = Object.values(part).join()
        if (Math.min(part.width, part.height) < MIN_SIDE || found.has(key) || (part.width === width && part.height === height)) continue
        found.set(key, part)
        waiting.push(part)
      }
    }
  }
  const kept: Rect[] = []
  for (const r of [...found.values()].sort((a, b) => a.width * a.height - b.width * b.height)) {
    // JPEG でにじんだ線は、1 画素ずつ違う範囲をいくつも作る。いちばん内側だけを残す
    if (!kept.some(k => Math.max(k.x - r.x, k.y - r.y, r.x + r.width - k.x - k.width, r.y + r.height - k.y - k.height) <= 2)) kept.push(r)
  }
  return kept.slice(-MAX_FRAMES)
}
