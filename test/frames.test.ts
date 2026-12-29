import { expect, test } from 'bun:test'
import { findFrames, findPanels, type Rect } from '../src/index'
import { pasted, pixels, png, toPng } from './images'
import { paint } from './paint'

/** 端まで模様のある絵 */
const art = paint(880, 720, (x, y) => [150 + 60 * Math.sin(x / 40), 110 + 50 * Math.sin((x + y) / 30), 90 + 40 * Math.sin(y / 25)].map(Math.round))
type Color = [number, number, number]
/** 1 色の紙に、絵と、文字に見立てた細かい点を置く */
function page(width: number, height: number, paper: Color, at: { x: number; y: number }, extra?: (put: (r: Rect, c: Color) => void) => void) {
  const data = new Uint8Array(width * height * 4)
  const put = (r: Rect, c: Color) => { for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) data.set([...c, 255], (y * width + x) * 4) }
  put({ x: 0, y: 0, width, height }, paper)
  extra?.(put)
  for (let y = 0; y < art.height; y++) data.set(art.data.subarray(y * art.width * 4, (y + 1) * art.width * 4), ((y + at.y) * width + at.x) * 4)
  return { data, width, height }
}
const words = (x: number, y: number) => (put: (r: Rect, c: Color) => void) => { for (let i = 0; i < 40; i++) put({ x: x + i * 9, y: y + i % 5, width: 5, height: 14 }, [60, 60, 60]) }
const { width: w, height: h } = art
/** 四辺のずれが、どれも 2 画素まで */
const near = (r: Rect, x: number, y: number) => Math.max(...[r.x - x, r.y - y, r.x + r.width - x - w, r.y + r.height - y - h].map(Math.abs)) <= 2

test('余白と文字に囲まれた絵', () => {
  const p = page(w + 200, h + 300, [255, 255, 255], { x: 90, y: 120 }, put => { words(90, 40)(put); words(90, h + 200)(put) })
  expect(findFrames(p)).toContainEqual({ x: 90, y: 120, width: w, height: h })
})
test('左右に余白のない、電話の画面', () => {
  const p = page(w, h + 500, [0, 0, 0], { x: 0, y: 200 }, put => { words(20, 60)(put); words(20, h + 300)(put) })
  expect(findFrames(p)).toContainEqual({ x: 0, y: 200, width: w, height: h })
})
test('色の違う紙の中の、別の色の枠に入った絵', () => {
  const p = page(w + 400, h + 400, [230, 230, 235], { x: 150, y: 200 }, put => { put({ x: 100, y: 80, width: w + 100, height: h + 250 }, [255, 255, 255]); words(150, 120)(put) })
  expect(findFrames(p)).toContainEqual({ x: 150, y: 200, width: w, height: h })
})
test('横に並んだ欄と、上の帯', () => {
  const p = page(w + 700, h + 260, [255, 255, 255], { x: 400, y: 180 }, put => {
    put({ x: 0, y: 0, width: w + 700, height: 60 }, [40, 44, 52])
    for (let y = 100; y < h; y += 40) words(20, y)(put)
    put({ x: 390, y: 60, width: 1, height: h + 200 }, [220, 220, 220])
  })
  expect(findFrames(p)).toContainEqual({ x: 400, y: 180, width: w, height: h })
})
test('JPEG で紙の色が少し揺れても見つかる', async () => {
  const p = page(w + 200, h + 300, [255, 255, 255], { x: 90, y: 120 }, words(90, 40))
  const q = await pixels(await new Bun.Image(png(p.width, p.height, p.data)).jpeg({ quality: 80 }).bytes())
  expect(findFrames(q).some(r => near(r, 90, 120))).toBe(true)
})
test('細い枠線で囲んだ紙が並ぶ、JPEG のパソコンの画面', async () => {
  const p = page(w + 700, h + 260, [244, 245, 247], { x: 385, y: 134 }, put => {
    put({ x: 0, y: 0, width: 260, height: h + 160 }, [255, 255, 255])
    put({ x: 260, y: 0, width: 1, height: h + 160 }, [204, 204, 204])
    put({ x: 360, y: 60, width: w + 50, height: h + 150 }, [221, 221, 221])
    put({ x: 361, y: 61, width: w + 48, height: h + 148 }, [255, 255, 255])
    words(20, 30)(put); words(385, 90)(put); words(385, h + 160)(put)
  })
  const q = await pixels(await new Bun.Image(png(p.width, p.height, p.data)).jpeg({ quality: 85 }).bytes()), frames = findFrames(q)
  expect(frames.findIndex(r => near(r, 385, 134))).toBe(0) // 狭い順なので、最初に照合する
})
test('余白のない絵、紙だけ、小さな絵では何も返さない', () => {
  const noise = { width: 600, height: 600, data: Uint8Array.from({ length: 600 * 600 * 4 }, (_, i) => i % 4 === 3 ? 255 : i * 7919 % 251) }
  expect(findFrames(noise)).toEqual([])
  expect(findFrames({ width: 600, height: 600, data: new Uint8Array(600 * 600 * 4).fill(255) })).toEqual([])
  const icon = { width: 600, height: 600, data: new Uint8Array(600 * 600 * 4).fill(255) }
  for (let y = 100; y < 250; y++) for (let x = 100; x < 250; x++) icon.data.set([x, y, 9, 255], (y * 600 + x) * 4)
  expect(findFrames(icon)).toEqual([])
})
test('縁から少しずつ色が変わる大きな画像でも、すぐ終わる', () => {
  const size = 2048, data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const edges = [x, y, size - 1 - x, size - 1 - y], depth = Math.min(...edges), i = (y * size + x) * 4
    data.set([100, 100, 100, 255], i)
    data[i + edges.indexOf(depth) % 3]! += depth >> 4
  }
  const started = performance.now()
  findFrames({ width: size, height: size, data })
  expect(performance.now() - started).toBeLessThan(3000)
})

test('色と形でうまった紙面に、四角く貼られた絵', async () => {
  const p = pasted(art, 210, 330, 1500, 1300)
  expect(findPanels(p)).toContainEqual({ x: 210, y: 330, width: w, height: h })
  expect(findPanels(await pixels(await new Bun.Image(toPng(p)).jpeg({ quality: 82 }).bytes())).some(r => near(r, 210, 330))).toBe(true)
})
test('紙面の角に寄せて貼られた絵は、紙面の端も境目とみる', () => expect(findPanels(pasted(art, 0, 580, 1500, 1300))).toContainEqual({ x: 0, y: 580, width: w, height: h }))
test('紙面を横切る帯より、四隅で終わる四角を先に返す', () => {
  const p = pasted(art, 610, 430, 1700, 1500), bands = [100, 420, 1290, 1460]
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
    if (x >= 610 && x < 610 + w && y >= 430 && y < 430 + h) continue
    p.data.set([bands, bands].reduce((n, b, k) => n + b.filter(v => v <= (k ? y : x)).length, 0) % 2 ? [250, 190, 200, 255] : [255, 255, 255, 255], (y * p.width + x) * 4)
  }
  expect(findPanels(p)[0]).toEqual({ x: 610, y: 430, width: w, height: h })
})
test('貼られた絵の候補は 4 つまで。境目のない絵、小さな絵では何も返さない', () => {
  const grid = { width: 1500, height: 1500, data: Uint8Array.from({ length: 1500 * 1500 * 4 }, (_, i) => { const x = (i >> 2) % 1500, y = Math.floor((i >> 2) / 1500); return i % 4 === 3 ? 255 : (Math.floor(x / 150) + Math.floor(y / 150)) % 2 * 200 }) }
  expect(findPanels(grid).length).toBe(4)
  expect(findPanels(art)).toEqual([])
  expect(findPanels({ width: 5, height: 5, data: new Uint8Array(100) })).toEqual([])
})
