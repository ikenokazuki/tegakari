import { expect, test } from 'bun:test'
import { decode } from '../src/decode'
import { findPattern, loadTemplates, PATTERN_LENGTH, type Pixels, resize, TEMPLATES } from '../src/index'
import { bytes, crop, fixtures, mirror, pasted, pixels, png, toPng } from './images'
import { drawing } from './paint'

const templates = await loadTemplates()

const N = 1024, ROWS = 501, COLS = 251
const COS = Float64Array.from({ length: N }, (_, k) => Math.cos(2 * Math.PI * k / N))

/** 型を逆向きに変換した 1024×1024 の模様。ばらつきは 1 */
function wave(name: string): Float64Array {
  const at = TEMPLATES.findIndex(t => t.name === name) * PATTERN_LENGTH, t = templates.subarray(at, at + PATTERN_LENGTH)
  const out = new Float64Array(N * N), re = new Float64Array(COLS), im = new Float64Array(COLS)
  for (let y = 0; y < N; y++) {
    re.fill(0); im.fill(0)
    for (let r = 0; r < ROWS; r++) {
      const k = (r - 250) * y, c = COS[k & 1023]!, s = COS[k - 256 & 1023]!
      for (let x = 0; x < COLS; x++) { // 型は、画像の波と掛けて実部になる向きで持つので、虚部の符号を戻す
        const a = t[(r * COLS + x) * 2]!, b = -t[(r * COLS + x) * 2 + 1]!
        re[x]! += a * c - b * s; im[x]! += a * s + b * c
      }
    }
    for (let x = 0; x < N; x++) {
      let v = 0
      for (let k = 0; k < COLS; k++) v += re[k]! * COS[k * x & 1023]! - im[k]! * COS[k * x - 256 & 1023]!
      out[y * N + x] = v
    }
  }
  const spread = Math.sqrt(out.reduce((s, v) => s + v * v, 0) / out.length)
  return out.map(v => v / spread)
}

const base = drawing(N, N)
/** 人の絵に型の模様を薄く足し、その型の画像の大きさに引き伸ばして JPEG で保存する */
const marked = async (name: string, width: number, height: number) => {
  const w = wave(name), data = Uint8ClampedArray.from(base.data, (v, i) => i % 4 === 3 ? 255 : v + .5 * w[i >> 2]!)
  return new Bun.Image(png(N, N, new Uint8Array(data.buffer))).resize(width, height, { fit: 'fill' }).jpeg({ quality: 85 }).bytes()
}
/** 紙に置き、上に文字に見立てた点を並べた、スクリーンショットのような画像 */
const screenshot = async (b: Uint8Array, left: number, top: number) => {
  const p = await pixels(b), width = p.width + left * 2, height = p.height + top * 2, data = new Uint8Array(width * height * 4).fill(255)
  for (let y = 0; y < p.height; y++) data.set(p.data.subarray(y * p.width * 4, (y + 1) * p.width * 4), ((y + top) * width + left) * 4)
  for (let i = 0; i < 600; i++) data.set([50, 50, 50, 255], ((20 + i % 11) * width + 30 + i % 400) * 4)
  return png(width, height, data)
}
const find = async (b: Uint8Array) => { const { pixels, original } = await decode(b); return findPattern(pixels, original) }
const findIn = (p: Pixels) => find(toPng(p))

test('型の並び', () => expect(templates.length).toBe(PATTERN_LENGTH * TEMPLATES.length))
test.each([['p23', 1024, 1536], ['l43', 1448, 1086], ['sq1254', 1254, 1254]] as const)('OpenAI の模様 %s', async (name, w, h) => {
  const b = await marked(name, w, h)
  const small = await new Bun.Image(b).resize(Math.round(w * .7), Math.round(h * .7), { fit: 'fill' }).jpeg({ quality: 85 }).bytes()
  for (const image of [b, small]) expect(await find(image)).toMatchObject({ maker: 'openai', cropped: false, found: true })
})
test('切り抜いても見つかる', async () => {
  expect(await findIn(crop(await pixels(await marked('p23', N, 1536)), 0, 256, N, N))).toMatchObject({ maker: 'openai', cropped: true, found: true })
})
// winrisef/gpt-generated-image-collection（MIT）の 1 枚を JPEG にしたもの。2026 年 12 月に出たモデルで、前のモデルより模様が弱い
const recent = await bytes(fixtures('google')[1]!)
test('模様が弱くなった、新しい Google の画像', async () => {
  expect(await find(recent)).toMatchObject({ maker: 'google', cropped: false, found: true })
})
test('新しい Google の画像の、上下を切り取ったもの', async () => {
  const p = await pixels(recent)
  expect(await findIn(crop(p, 0, 50, p.width, 650))).toMatchObject({ maker: 'google', cropped: true, found: true })
})
test('大きさごとの型がない OpenAI の画像も、共通の型で見つかる', async () => {
  // Goku-OpenLab/gpt-image-2-prompts-datasets（CC BY 4.0）の 1 枚を JPEG にしたもの
  expect(await find(await bytes(fixtures('openai')[0]!))).toMatchObject({ maker: 'openai', cropped: false, found: true })
})
test('WebP で強く圧縮され、細かい波の弱まった OpenAI の画像', async () => {
  // winrisef/gpt-generated-image-collection（MIT）の 1 枚を、品質 75 の WebP にしたもの
  expect(await find(await bytes(fixtures('openai')[1]!))).toMatchObject({ maker: 'openai', cropped: false, found: true })
})
test('WebP にした後、さらに JPEG にした、平らな塗りの OpenAI の画像', async () => {
  // winrisef/gpt-generated-image-collection（MIT）の 1 枚を、品質 75 の WebP、品質 85 の JPEG の順に保存し直したもの
  expect(await find(await bytes(fixtures('openai')[2]!))).toMatchObject({ maker: 'openai', cropped: false, found: true })
})
test.each([[60, 90], [0, 150]])('スクリーンショットの中の絵 左右 %i、上下 %i', async (left, top) => {
  const b = await bytes(fixtures('google')[0]!), { width, height } = await pixels(b), shot = await screenshot(b, left, top)
  const r = await find(shot)
  expect(r).toMatchObject({ maker: 'google', found: true, cropped: false })
  for (const [k, v] of Object.entries({ x: left, y: top, width, height })) expect(Math.abs(r.frame![k as 'x'] - v)).toBeLessThanOrEqual(2)
  expect((await find(b)).frame).toBeNull()
})
test('左右を反転した画像', async () => {
  const p = await pixels(recent)
  expect(await findIn(p)).toMatchObject({ found: true, flipped: false })
  expect(await find(await new Bun.Image(toPng(mirror(p))).jpeg({ quality: 85 }).bytes())).toMatchObject({ maker: 'google', cropped: false, found: true, flipped: true })
})
test.each([false, true])('色と形でうまった紙面に、縮めて四角く貼られた絵（反転 %p）', async flipped => {
  const p = await pixels(await bytes(fixtures('google')[0]!)), w = Math.round(p.width * .7), h = Math.round(p.height * .7), small = resize(p, w, h)
  const r = await find(await new Bun.Image(toPng(pasted(flipped ? mirror(small) : small, 230, 170, w + 600, h + 420))).jpeg({ quality: 88 }).bytes())
  expect(r).toMatchObject({ maker: 'google', found: true, flipped, cropped: false })
  for (const [k, v] of Object.entries({ x: 230, y: 170, width: w, height: h })) expect(Math.abs(r.frame![k as 'x'] - v)).toBeLessThanOrEqual(2)
})
test('四辺を切り取り、JPEG で保存し直した画像', async () => {
  const cut = crop(await pixels(await bytes(`${import.meta.dir}/fixtures/c2pa/google.png`)), 90, 40, 850, 900)
  expect(await find(await new Bun.Image(toPng(cut)).jpeg({ quality: 85 }).bytes())).toMatchObject({ maker: 'google', found: true, cropped: true, threshold: 7, frame: null })
})
test.each([[2720, 1530], [2048, 1152]])('大きな画像（%i×%i）の四辺を切り取ったもの', async (w, h) => { // 元の大きさと、X が縮めた大きさ
  const full = resize(await pixels(await marked('google', w, h)), w, h) // 読み込みは長い辺を 2048 画素に縮める
  expect(await findIn(crop(full, 90, 60, w - 220, h - 130))).toMatchObject({ maker: 'google', found: true, cropped: true, threshold: 7 })
})
test.each([[90, 40, 700, 480], [620, 300, 500, 480]])('大きさを問わない共通の型しか合わない画像の、小さな切り抜き（%i, %i から %i×%i）', async (x, y, w, h) => {
  const cut = crop(await pixels(await marked('common', 1536, 1024)), x, y, w, h)
  expect(await find(await new Bun.Image(toPng(cut)).jpeg({ quality: 85 }).bytes())).toMatchObject({ maker: 'openai', found: true, cropped: true, threshold: 9, frame: null })
})
test('模様がなければ、点数だけを返す', async () => {
  const r = await findIn(base)
  expect(r.found).toBe(false)
  expect(r.score).toBeLessThan(5)
})
