import { FILL_BLOCK, type FillMeasure, RIPPLE_THRESHOLD } from './fill.js'
import { LINE_CELL, type LineResult } from './lines.js'
import type { Rect } from './resize.js'

const SIDE = 7 // 窓の 1 辺。線を調べる区画（48 画素）の数
const LINES = 15, LINES_BAD = .9 // 線だけで疑うときの、線のある区画の数と、そのうちのぶれている割合
const FEW_LINES = 8, FEW_LINES_BAD = .6, TURNS = 80, TURNS_BAD = 2 * RIPPLE_THRESHOLD // 塗りと線の両方で疑うとき

/**
 * 塗りと線の細かいばらつきが集まっている範囲を、広い順に返す。デザインの一部にだけ、生成 AI の絵が使われた画像のため。
 * 画像全体の割合では、まわりのそろった面に薄められて分からない。
 * 塗りだけでは商品の写真と区別できないので、必ず線も見る
 */
export function findParts(fill: FillMeasure, line: LineResult | null, { width, height }: { width: number; height: number }): Rect[] {
  if (!line) return []
  const { cols, rows } = line, step = LINE_CELL / FILL_BLOCK
  const pairs = new Uint16Array(cols * rows), back = new Uint16Array(cols * rows)
  for (let i = 0; i < fill.cols * fill.rows; i++) {
    const cell = Math.floor(Math.floor(i / fill.cols) / step) * cols + Math.floor(i % fill.cols / step)
    pairs[cell]! += fill.turns[i * 2]!
    back[cell]! += fill.turns[i * 2 + 1]!
  }
  let found: [left: number, top: number, right: number, bottom: number][] = []
  for (let y = 0; y <= Math.max(0, rows - SIDE); y++) for (let x = 0; x <= Math.max(0, cols - SIDE); x++) {
    let lines = 0, bad = 0, turns = 0, turned = 0
    let area: typeof found[number] = [cols, rows, 0, 0]
    for (let v = y; v < Math.min(rows, y + SIDE); v++) for (let u = x; u < Math.min(cols, x + SIDE); u++) {
      const i = v * cols + u
      turns += pairs[i]!
      turned += back[i]!
      if (line.map[i]) lines++
      if (line.map[i] !== 2) continue
      bad++
      area = [Math.min(area[0], u), Math.min(area[1], v), Math.max(area[2], u + 1), Math.max(area[3], v + 1)]
    }
    if (!(lines >= LINES && bad >= LINES_BAD * lines) && !(lines >= FEW_LINES && bad >= FEW_LINES_BAD * lines && turns >= TURNS && turned > TURNS_BAD * turns)) continue
    // 重なる範囲は、1 つにまとめる
    for (let near; (near = found.find(f => f[0] <= area[2] && area[0] <= f[2] && f[1] <= area[3] && area[1] <= f[3]));) {
      found = found.filter(f => f !== near)
      area = [Math.min(area[0], near[0]), Math.min(area[1], near[1]), Math.max(area[2], near[2]), Math.max(area[3], near[3])]
    }
    found.push(area)
  }
  return found.map(([left, top, right, bottom]) => ({ x: left * LINE_CELL, y: top * LINE_CELL, width: Math.min(width, right * LINE_CELL) - left * LINE_CELL, height: Math.min(height, bottom * LINE_CELL) - top * LINE_CELL }))
    .sort((a, b) => b.width * b.height - a.width * a.height)
}
