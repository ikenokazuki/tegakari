export type RGB = readonly [number, number, number]

/** 1 画素 4 バイト（赤、緑、青、不透明度）の並び */
export interface Pixels { data: Uint8Array | Uint8ClampedArray; width: number; height: number }

/** ratio は、隣り合う単色の区画のうち、代表色が完全に一致した割合。pairs は比べた組の数 */
export interface Score { ratio: number; pairs: number }

export interface FillResult {
  /** 画像全体。比べる組が少なければ null */
  whole: Score | null
  /** 同じ塗りで続く 3 区画のうち、色が上がって下がるか、下がって上がる割合。なだらかに変わる面では小さい。比べる組が少なければ null */
  ripple: Score | null
  /** 色見本に近い面だけ。色見本がないか、比べる組が少なければ null */
  palette: Score | null
  /** 透明でない区画のうち、単色の区画の割合（白い紙も含む）。写真や質感のある絵では小さい */
  flat: number
  /** 周り 8 区画とも同じ色の区画 ÷ 単色の区画。単色の区画がなければ 0 */
  core: number
  cols: number
  rows: number
  /** 区画ごとに 0=調べていない 1=そろっている 2=濁っている */
  map: Uint8Array
}
/** turns は、区画ごとに、その区画を真ん中にした 3 区画の組の数と、そのうち色が行って戻る数 */
export type FillMeasure = FillResult & { turns: Uint8Array }

/** 区画の 1 辺（画素） */
export const FILL_BLOCK = 12
/** whole の境目の目安。下回ると、塗りの色がばらついている */
export const FILL_THRESHOLD = 0.61
/** ripple の境目の目安。これ以下なら、色のずれはなだらかな変化（グラデーション）によるもの */
export const RIPPLE_THRESHOLD = 0.1
/** core の境目の目安。下回ると、同じ色でそろった面がほとんどない */
export const CORE_THRESHOLD = 0.05
/** flat の境目の目安。下回ると平らな塗りの絵ではないので、塗りと線の検査は当てにならない。人の写真でも疑わしい値が出る */
export const FLAT_THRESHOLD = 0.35

const FLAT_RANGE = 8 // 区画の中の色の幅がこれ以下なら単色とみなす
const SAME_FILL = 6 // 隣の区画との差がこれ以下なら同じ塗りとみなす
const NEXT_FILL = 3 // 続く 3 区画を比べるときの、隣との差の上限
const PALETTE_RANGE = 16
const WHOLE_PAIRS = 20
const RIPPLE_PAIRS = 40
const PALETTE_PAIRS = 40

/** 人がソフトで塗った面は隣り合う区画の色が完全に一致し、生成 AI の面は少しずつずれる。その割合を測る */
export function checkFill(pixels: Pixels, colors?: readonly RGB[]): FillResult {
  const { turns, ...result } = measureFill(pixels, colors)
  return result
}

/** checkFill の結果に、findParts が使う途中の値を足したもの */
export function measureFill({ data, width, height }: Pixels, colors: readonly RGB[] = []): FillMeasure {
  const cols = Math.floor(width / FILL_BLOCK), rows = Math.floor(height / FILL_BLOCK), n = cols * rows
  const color = new Uint8Array(n * 3), flat = new Uint8Array(n)
  const hist = new Uint16Array(256), area = FILL_BLOCK * FILL_BLOCK

  let opaque = 0
  const readBlock = (i: number) => {
    const start = (Math.floor(i / cols) * width + i % cols) * FILL_BLOCK
    for (let y = 0; y < FILL_BLOCK; y++) for (let x = 0; x < FILL_BLOCK; x++) {
      if (data[(start + y * width + x) * 4 + 3] !== 255) return false
    }
    opaque++
    for (let c = 0; c < 3; c++) {
      hist.fill(0)
      for (let y = 0; y < FILL_BLOCK; y++) for (let x = 0; x < FILL_BLOCK; x++) hist[data[(start + y * width + x) * 4 + c]!]!++
      let low = -1, middle = -1, high = 0
      for (let v = 0, sum = 0; v < 256; v++) {
        sum += hist[v]!
        if (low < 0 && sum > area * .1) low = v
        if (middle < 0 && sum > area * .5) middle = v
        if (sum > area * .9) { high = v; break }
      }
      if (high - low > FLAT_RANGE) return false
      color[i * 3 + c] = middle
    }
    return true
  }
  for (let i = 0; i < n; i++) flat[i] = readBlock(i) ? 1 : 0

  const difference = (i: number, j: number) => Math.max(
    Math.abs(color[i * 3]! - color[j * 3]!),
    Math.abs(color[i * 3 + 1]! - color[j * 3 + 1]!),
    Math.abs(color[i * 3 + 2]! - color[j * 3 + 2]!),
  )
  /** use の区画どうしで、右と下の隣を比べる */
  const compare = (use: Uint8Array, limit: number, each?: (i: number, j: number, same: boolean) => void): Score => {
    let pairs = 0, equal = 0
    for (let i = 0; i < n; i++) {
      if (!use[i]) continue
      for (const j of [i % cols < cols - 1 ? i + 1 : n, i + cols]) {
        if (j >= n || !use[j]) continue
        const d = difference(i, j)
        if (d > limit) continue
        pairs++
        if (d === 0) equal++
        each?.(i, j, d === 0)
      }
    }
    return { ratio: pairs ? equal / pairs : 0, pairs }
  }

  // 白と黒は、紙や切り抜きの背景、線のことが多く、どんな絵でもそろうので外す
  const used = flat.map((f, i) => {
    const c = [color[i * 3]!, color[i * 3 + 1]!, color[i * 3 + 2]!]
    return f && Math.min(...c) < 250 && Math.max(...c) > 5 ? 1 : 0
  })
  const balance = new Int8Array(n), seen = new Uint8Array(n)
  const whole = compare(used, SAME_FILL, (i, j, same) => {
    for (const k of [i, j]) { balance[k]! += same ? 1 : -1; seen[k] = 1 }
  })

  const turns = new Uint8Array(n * 2), ripple = { ratio: 0, pairs: 0 }
  for (let i = 0; i < n; i++) for (const d of [1, cols]) {
    const a = i - d, b = i + d
    if (d === 1 ? i % cols === 0 || i % cols === cols - 1 : a < 0 || b >= n) continue
    if (!used[a] || !used[i] || !used[b] || difference(a, i) > NEXT_FILL || difference(i, b) > NEXT_FILL) continue
    const back = [0, 1, 2].some(c => (color[i * 3 + c]! - color[a * 3 + c]!) * (color[b * 3 + c]! - color[i * 3 + c]!) < 0)
    turns[i * 2]!++
    ripple.pairs++
    if (back) { turns[i * 2 + 1]!++; ripple.ratio++ }
  }
  ripple.ratio /= ripple.pairs || 1

  let usedCount = 0, coreCount = 0
  for (let i = 0; i < n; i++) {
    if (!used[i]) continue
    usedCount++
    const x = i % cols, y = Math.floor(i / cols)
    if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) continue
    if ([-cols - 1, -cols, -cols + 1, -1, 1, cols - 1, cols, cols + 1].every(d => used[i + d] && difference(i, i + d) === 0)) coreCount++
  }

  let palette: Score | null = null
  for (const p of colors) {
    const near = used.map((u, i) => u && p.every((v, c) => Math.abs(color[i * 3 + c]! - v) <= PALETTE_RANGE) ? 1 : 0)
    const s = compare(near, Infinity)
    if (s.pairs >= PALETTE_PAIRS && s.pairs > (palette?.pairs ?? 0)) palette = s
  }

  return {
    whole: whole.pairs >= WHOLE_PAIRS ? whole : null,
    ripple: ripple.pairs >= RIPPLE_PAIRS ? ripple : null,
    palette,
    flat: opaque ? flat.reduce((sum, v) => sum + v, 0) / opaque : 0,
    core: usedCount ? coreCount / usedCount : 0,
    cols, rows,
    map: seen.map((s, i) => !s ? 0 : balance[i]! >= 0 ? 1 : 2),
    turns,
  }
}
