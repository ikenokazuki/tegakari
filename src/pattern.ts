import type { Pixels } from './fill.js'
import type { Rect } from './resize.js'

/** 調べる画像の幅と高さの上限。元の絵の全体を、この大きさの正方形に引き伸ばして渡す */
export const PATTERN_SIZE = 1024
const N = PATTERN_SIZE
const RADIUS = 250 // 使う波の数の上限（画像 1 枚あたり）
const COLS = RADIUS + 1, ROWS = 2 * RADIUS + 1
/** 型の要素数。[縦の波の数 -250〜250][横の波の数 0〜250][実部, 虚部] の順に並べる */
export const PATTERN_LENGTH = ROWS * COLS * 2
/** 照合での波の重み。細かい波ほど、WebP や JPEG の強い圧縮で先に消えるので軽くする。50 は、AI の画像と人の画像で測って決めた */
const WEIGHT = Float64Array.from({ length: ROWS * COLS }, (_, i) => 1 / (50 + Math.hypot(i % COLS, Math.floor(i / COLS) - RADIUS)))

// e^(-2πi * k / N) の実部と虚部
const COS = Float64Array.from({ length: N }, (_, k) => Math.cos(2 * Math.PI * k / N))
const SIN = Float64Array.from({ length: N }, (_, k) => -Math.sin(2 * Math.PI * k / N))
const REVERSED = Uint16Array.from({ length: N }, (_, i) => {
  let r = 0
  for (let bit = 1; bit < N; bit *= 2) r = r * 2 + (i & bit ? 1 : 0)
  return r
})

/** 長さ N の FFT。その場で書き換える */
function fft(re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < N; i++) {
    const j = REVERSED[i]!
    if (j <= i) continue
    const a = re[i]!, b = im[i]!
    re[i] = re[j]!; im[i] = im[j]!; re[j] = a; im[j] = b
  }
  for (let half = 1; half < N; half *= 2) {
    for (let k = 0; k < half; k++) {
      const c = COS[k * N / (2 * half)]!, s = SIN[k * N / (2 * half)]!
      for (let i = k; i < N; i += 2 * half) {
        const j = i + half, a = re[j]! * c - im[j]! * s, b = re[j]! * s + im[j]! * c
        re[j] = re[i]! - a; im[j] = im[i]! - b
        re[i] = re[i]! + a; im[i] = im[i]! + b
      }
    }
  }
}

/** 1 画素に値が 1 つの並び */
export interface Plane { data: ArrayLike<number>; width: number; height: number }

/** 明るさ。色は使わない。JPEG と WebP は色味を粗く保存するので、色には、弱い模様を隠す乱れや、16 画素ごとの波が出る。透明な部分は白と混ぜる */
export function brightness({ data, width, height }: Pixels, { x, y, width: w, height: h }: Rect = { x: 0, y: 0, width, height }): Plane {
  const out = new Float32Array(w * h)
  for (let row = 0, to = 0; row < h; row++) for (let i = ((y + row) * width + x) * 4, k = 0; k < w; k++, i += 4) {
    const alpha = data[i + 3]! / 255
    out[to++] = (data[i]! * .299 + data[i + 1]! * .587 + data[i + 2]! * .114) * alpha + 255 * (1 - alpha)
  }
  return { data: out, width: w, height: h }
}

/**
 * 画素と、周り 5×5 の平均との差。絵柄やざらつきの強い所ほど模様が埋もれるので、周りのばらつき（分散）で割って軽くする。
 * 画像の外は端の画素を繰り返す。結果は toWidth×toHeight で返し、足りない分は 0
 */
export function residual({ data, width, height }: Plane, toWidth: number, toHeight: number): Float64Array {
  const out = new Float64Array(toWidth * toHeight), rows = new Float64Array(width * height), squares = new Float64Array(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let d = -2; d <= 2; d++) {
    const v = data[y * width + Math.min(width - 1, Math.max(0, x + d))]!
    rows[y * width + x]! += v
    squares[y * width + x]! += v * v
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0, square = 0
    for (let d = -2; d <= 2; d++) {
      const i = Math.min(height - 1, Math.max(0, y + d)) * width + x
      sum += rows[i]!
      square += squares[i]!
    }
    out[y * toWidth + x] = (data[y * width + x]! - sum / 25) / (square / 25 - (sum / 25) ** 2 + 4)
  }
  return out
}

/** 画像に含まれる細かい波を、周りの波との強さの比にして返す。幅か高さが 1024 より小さければ、足りない分は差のない面とみなす */
export const readSpectrum = (p: Pixels): Float32Array => spectrumOf(brightness(p))

export function spectrumOf(p: Plane): Float32Array {
  if (p.width > N || p.height > N) throw new RangeError(`image must be at most ${N}x${N}`)
  const input = residual(p, N, N)
  const reach = RADIUS + 5, stride = reach + 1 // 周り 11×11 を見る分だけ広く求める
  const re = new Float64Array(N * stride), im = new Float64Array(N * stride)
  const a = new Float64Array(N), b = new Float64Array(N)
  for (let y = 0; y < N; y += 2) { // 実数の行は、2 本を実部と虚部に入れて一度に変換できる
    for (let x = 0; x < N; x++) { a[x] = input[y * N + x]!; b[x] = input[(y + 1) * N + x]! }
    fft(a, b)
    for (let x = 0; x <= reach; x++) {
      const m = (N - x) % N, i = y * stride + x, j = i + stride
      re[i] = (a[x]! + a[m]!) / 2; im[i] = (b[x]! - b[m]!) / 2
      re[j] = (b[x]! + b[m]!) / 2; im[j] = (a[m]! - a[x]!) / 2
    }
  }
  for (let x = 0; x <= reach; x++) {
    for (let y = 0; y < N; y++) { a[y] = re[y * stride + x]!; b[y] = im[y * stride + x]! }
    fft(a, b)
    for (let y = 0; y < N; y++) { re[y * stride + x] = a[y]!; im[y * stride + x] = b[y]! }
  }

  // 強さの積算表。横の波の数が負の側は、点対称の位置から取る
  const index = (y: number, x: number) => x < 0 ? (-y & N - 1) * stride - x : (y & N - 1) * stride + x
  const sumCols = COLS + 11, sumRows = ROWS + 11, sums = new Float64Array(sumCols * sumRows)
  for (let y = 1; y < sumRows; y++) {
    let line = 0
    for (let x = 1; x < sumCols; x++) {
      const i = index(y - 1 - RADIUS - 5, x - 1 - 5)
      line += re[i]! ** 2 + im[i]! ** 2
      sums[y * sumCols + x] = sums[(y - 1) * sumCols + x]! + line
    }
  }
  /** (y, x) を中心にした、1 辺 2k + 1 の正方形の和。y と x は出力の行と列 */
  const box = (y: number, x: number, k: number) => {
    const top = (y + 5 - k) * sumCols, bottom = (y + 6 + k) * sumCols, left = x + 5 - k, right = x + 6 + k
    return sums[bottom + right]! - sums[top + right]! - sums[bottom + left]! + sums[top + left]!
  }
  const out = new Float32Array(PATTERN_LENGTH)
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const i = index(y - RADIUS, x)
    const around = Math.sqrt((box(y, x, 5) - box(y, x, 1)) / 112 + .001)
    const scale = Math.max(around, Math.hypot(re[i]!, im[i]!) / 4) // 比は 4 で頭打ち
    out[(y * COLS + x) * 2] = re[i]! / scale
    out[(y * COLS + x) * 2 + 1] = im[i]! / scale
  }
  return out
}

/** 1024×1024 の画像を左右に反転したときの波。反転した画像を読み直さなくても、元の画像の波から決まる */
export function flipSpectrum(spectrum: Float32Array): Float32Array {
  const out = new Float32Array(PATTERN_LENGTH)
  for (let y = 0, i = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++, i += 2) {
    const from = ((ROWS - 1 - y) * COLS + x) * 2, a = spectrum[from]!, b = -spectrum[from + 1]!, c = COS[x]!, s = -SIN[x]!
    out[i] = a * c - b * s
    out[i + 1] = a * s + b * c
  }
  return out
}

/**
 * 型との一致の強さ。模様がなければ平均 0、ばらつき 1。
 * shift を渡すと、画像が元の絵の途中から始まるとみて、横に 0〜x 画素、縦に 0〜y 画素ずらした中の最大を返す。
 */
export function matchPattern(spectrum: Float32Array, template: Int8Array, { x: maxX = 0, y: maxY = 0 }: { x?: number; y?: number } = {}): number {
  if (spectrum.length !== PATTERN_LENGTH || template.length !== PATTERN_LENGTH) throw new RangeError(`length must be ${PATTERN_LENGTH}`)
  // 横の波の数ごとに、縦の波の数の順に並べる。負の数は後ろに置く
  const re = new Float64Array(COLS * N), im = new Float64Array(COLS * N)
  let power = 0, best = 0
  for (let y = 0, i = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++, i += 2) {
    const w = WEIGHT[i >> 1]!, c = template[i]! * w, d = template[i + 1]! * w
    if (!c && !d) continue
    const a = spectrum[i]!, b = spectrum[i + 1]!, j = x * N + (y - RADIUS & N - 1)
    best += re[j] = a * c - b * d
    im[j] = a * d + b * c
    power += c * c + d * d
  }
  if (!power) return 0
  // 画素をずらすと、波は数に比例して回る。すべてのずらし方の和は、FFT で一度に求められる
  if (maxX || maxY) {
    for (let x = 0; x < COLS; x++) fft(re.subarray(x * N, (x + 1) * N), im.subarray(x * N, (x + 1) * N))
    const a = new Float64Array(N), b = new Float64Array(N)
    for (let dy = 0; dy <= maxY; dy++) {
      a.fill(0); b.fill(0)
      for (let x = 0; x < COLS; x++) { a[x] = re[x * N + dy]!; b[x] = im[x * N + dy]! }
      if (maxX) fft(a, b)
      else a[0] = a.reduce((s, v) => s + v, 0)
      for (let dx = 0; dx <= maxX; dx++) best = Math.max(best, a[dx]!)
    }
  }
  return best / Math.sqrt(power / 2)
}
