import type { Pixels } from './fill.js'

/** 線を調べる区画の、1 辺の画素数 */
export const LINE_CELL = 48
/** これより大きければ疑う。人の絵 260 枚と AI の絵で測って決めた */
export const LINE_THRESHOLD = 4.5

/** jitter は、線の芯の明るさのぶれ。map は区画ごとの結果で、0: 線なし、1: 濃さがそろっている、2: ぶれている */
export interface LineResult { jitter: number; cells: number; cols: number; rows: number; map: Uint8Array }

const REACH = 12 // 線を拾う窓は 25×25。これより太い黒は、線ではなく面とみる
const DARK = 60 // 周りよりこれだけ暗ければ線
const CORE = 2.5 // 芯は、線の端からこれだけ離れた画素。縁のにじみを含めないため
const MIN_CORES = 8 // 1 区画に要る芯の画素の数
export const MIN_CELLS = 40 // 小さな絵や、暗い背景に置いた絵で、数か所だけの乱れに引きずられないため

/** 縦か横の窓の中の最大（sign が 1）か最小（-1）。窓の大きさによらず、1 画素あたり 3 回ほどの比較で済む方法（van Herk） */
function sweep(from: Uint8Array, count: number, length: number, step: number, next: number, sign: 1 | -1): Uint8Array {
  const out = new Uint8Array(from.length), size = 2 * REACH + 1, padded = length + 2 * REACH, edge = sign > 0 ? 0 : 255
  const line = new Uint8Array(padded).fill(edge), ahead = new Uint8Array(padded), behind = new Uint8Array(padded)
  const pick = sign > 0 ? Math.max : Math.min
  for (let i = 0; i < count; i++) {
    const at = i * next
    for (let k = 0; k < length; k++) line[k + REACH] = from[at + k * step]!
    for (let k = 0; k < padded; k++) ahead[k] = k % size ? pick(ahead[k - 1]!, line[k]!) : line[k]!
    for (let k = padded - 1; k >= 0; k--) behind[k] = k === padded - 1 || k % size === size - 1 ? line[k]! : pick(behind[k + 1]!, line[k]!)
    for (let k = 0; k < length; k++) out[at + k * step] = pick(behind[k]!, ahead[k + size - 1]!)
  }
  return out
}
const median = (sorted: ArrayLike<number>) => (sorted[sorted.length >> 1]! + sorted[sorted.length - 1 >> 1]!) / 2

/**
 * 黒い線の濃さが、短い間隔で変わっていないかを調べる。人がソフトで引いた線は芯の色がそろい、生成 AI の線は細かくぶれる。
 * 筆や鉛筆の質感をつけた線も、ぶれているとみなす。線が少なければ null
 */
export function checkLines(pixels: Pixels): LineResult | null {
  const result = measureLines(pixels)
  return result.cells < MIN_CELLS ? null : result
}

/** checkLines と同じ。線が少なくても、区画ごとの地図を返す */
export function measureLines({ data, width, height }: Pixels): LineResult {
  const size = width * height, gray = new Uint8Array(size)
  for (let i = 0, at = 0; i < size; i++, at += 4) {
    const alpha = data[at + 3]! / 255 // 透明な部分は白と混ぜる
    gray[i] = Math.round((.299 * data[at]! + .587 * data[at + 1]! + .114 * data[at + 2]!) * alpha + 255 * (1 - alpha))
  }
  // 最大、最小の順に窓をかけると、窓より細い暗い線だけが周りの明るさで埋まる
  const wide = sweep(sweep(gray, height, width, 1, width, 1), width, height, width, 1, 1)
  const closed = sweep(sweep(wide, height, width, 1, width, -1), width, height, width, 1, -1)

  // 線の端からの距離。行きと帰りの 2 回で、縦横を .955、斜めを 1.3693 として近似する
  const far = new Float32Array(size), get = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height ? Infinity : far[y * width + x]!
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x
    far[i] = closed[i]! - gray[i]! <= DARK ? 0 : Math.min(get(x - 1, y) + .955, get(x, y - 1) + .955, get(x - 1, y - 1) + 1.3693, get(x + 1, y - 1) + 1.3693, 1e6)
  }
  const cols = Math.ceil(width / LINE_CELL), rows = Math.ceil(height / LINE_CELL), cells: number[][] = Array.from({ length: cols * rows }, () => [])
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x
    if (far[i]) far[i] = Math.min(far[i]!, get(x + 1, y) + .955, get(x, y + 1) + .955, get(x + 1, y + 1) + 1.3693, get(x - 1, y + 1) + 1.3693)
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const d = far[y * width + x]!
    if (d < CORE) continue
    let top = true
    for (let v = Math.max(0, y - 1); top && v <= Math.min(height - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u++) if (far[v * width + u]! > d) top = false
    if (!top) continue
    cells[Math.floor(y / LINE_CELL) * cols + Math.floor(x / LINE_CELL)]!.push(gray[y * width + x]!)
  }
  const map = new Uint8Array(cols * rows), found: number[] = []
  for (const [i, values] of cells.entries()) {
    if (values.length < MIN_CORES) continue
    const middle = median(values.sort((a, b) => a - b)), off = values.reduce((sum, v) => sum + Math.abs(v - middle), 0) / values.length
    map[i] = off > LINE_THRESHOLD ? 2 : 1
    found.push(off)
  }
  return { jitter: found.length ? median(found.sort((a, b) => a - b)) : 0, cells: found.length, cols, rows, map }
}
