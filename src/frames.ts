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

const PANELS = 4 // 実物の制作物に貼った 88 枚で、正しい範囲の 8 割が 4 位までに入った
const LINES = 16 // 縦と横のそれぞれで、組み合わせに使う境目の数
const EDGE = 10, EDGE_MAX = 32, LONG = 1500 // 境目とみなす隣との差、数えるときの上限、境目の合計の下限
const TRACED = .5 // 四角の辺のうち、境目のある割合の下限
const PAGE_EDGE = .8 // 紙面の端は、いつも境目とみなせるので、少し低く数える
const BEYOND = .15, BEYOND_COST = .3 // 四角の角より先まで続く境目は、紙面の飾りかもしれないので下げる

/**
 * デザインの中に四角く貼られた絵の範囲を探す。余白が 1 色でなくてもよい。
 * まっすぐ長く続く色の境目を縦と横に集め、四辺がそろう組を、境目のはっきりした順に返す
 */
export function findPanels({ data, width, height }: Pixels): Rect[] {
  const lines = (columns: boolean) => {
    const across = columns ? width : height, along = columns ? height : width, near = columns ? 4 : width * 4
    /** line 番目の列（または行）の k 番目の画素と、その手前の画素との差 */
    const step = (line: number, k: number) => {
      const i = columns ? (k * width + line) * 4 : (line * width + k) * 4
      return Math.max(Math.abs(data[i]! - data[i - near]!), Math.abs(data[i + 1]! - data[i + 1 - near]!), Math.abs(data[i + 2]! - data[i + 2 - near]!))
    }
    const run = new Float64Array(across), longest = new Float64Array(across)
    const visit = (line: number, k: number) => {
      run[line] = Math.max(0, run[line]! + Math.min(EDGE_MAX, step(line, k)) - EDGE)
      longest[line] = Math.max(longest[line]!, run[line]!)
    }
    if (columns) for (let k = 0; k < along; k++) for (let line = 1; line < across; line++) visit(line, k) // メモリの並びの順に読む
    else for (let line = 1; line < across; line++) for (let k = 0; k < along; k++) visit(line, k)
    /** JPEG でにじんだ境目は隣の列にも出るので、いちばん強い列だけを残す */
    const peak = (line: number) => [-2, -1, 1, 2].every(d => longest[line]! > (longest[line + d] ?? 0) || d > 0 && longest[line] === longest[line + d])
    const kept = [...longest.keys()].filter(line => longest[line]! >= LONG && peak(line)).sort((a, b) => longest[b]! - longest[a]!).slice(0, LINES)
    return [0, across, ...kept].sort((a, b) => a - b).map(at => {
      if (at === 0 || at === across) return { at, traced: () => PAGE_EDGE }
      const sum = new Uint32Array(along + 1)
      for (let k = 0; k < along; k++) sum[k + 1] = sum[k]! + +(step(at, k) > EDGE)
      return { at, traced: (from: number, to: number) => {
        const more = Math.round((to - from) * BEYOND), a = Math.max(0, from - more), b = Math.min(along, to + more), inside = sum[to]! - sum[from]!
        return inside / (to - from) - BEYOND_COST * (sum[b]! - sum[a]! - inside) / Math.max(1, b - a - to + from)
      } }
    })
  }
  const xs = lines(true), ys = lines(false), found: (Rect & { traced: number })[] = []
  for (const [i, left] of xs.entries()) for (const right of xs.slice(i + 1)) for (const [j, top] of ys.entries()) for (const bottom of ys.slice(j + 1)) {
    const w = right.at - left.at, h = bottom.at - top.at
    if (Math.min(w, h) < MIN_SIDE || w === width && h === height) continue
    const sides = [left.traced(top.at, bottom.at), right.traced(top.at, bottom.at), top.traced(left.at, right.at), bottom.traced(left.at, right.at)]
    if (Math.min(...sides) >= TRACED) found.push({ x: left.at, y: top.at, width: w, height: h, traced: sides.reduce((a, b) => a + b) })
  }
  return found.sort((a, b) => b.traced - a.traced).slice(0, PANELS).map(({ traced, ...r }) => r)
}
