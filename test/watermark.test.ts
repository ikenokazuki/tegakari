import { expect, test } from 'bun:test'
import { type Pixels, readWatermark } from '../src/index'
import { paint } from './paint'

// sdxl.rgb.gz は、下の pattern に invisible-watermark 0.1.5（MIT）の EmbedMaxDct で SDXL の 48 ビットを入れた 256×256 の RGB
const pattern = (x: number, y: number) => [100 + (x * 7 + y * 3) % 61, 110 + ((x * 5) ^ (y * 3)) % 32, 120 + (x + y * 2) % 53]
const rgb = Bun.gunzipSync(await Bun.file(new URL('./sdxl.rgb.gz', import.meta.url)).bytes())
const sdxl: Pixels = paint(256, 256, (x, y) => [...rgb.subarray((y * 256 + x) * 3, (y * 256 + x) * 3 + 3)])

test('本家が埋め込んだ透かしを読む', () => {
  expect(readWatermark(sdxl)).toEqual({ name: 'Stable Diffusion XL', match: 1 })
})
test('幅が 8 の倍数でなくても読む', () => {
  // 右に 5 画素足しても、区画の数は変わらない
  const wide = paint(261, 256, (x, y) => x < 256 ? [...sdxl.data.subarray((y * 256 + x) * 4, (y * 256 + x) * 4 + 4)] : [0, 0, 0])
  expect(readWatermark(wide)?.name).toBe('Stable Diffusion XL')
})
test('透かしのない画像、単色、小さい画像では見つからない', () => {
  expect(readWatermark(paint(256, 256, pattern))).toBeNull()
  expect(readWatermark(paint(256, 256, () => [200, 100, 50]))).toBeNull()
  expect(readWatermark(paint(8, 8, () => [200, 100, 50]))).toBeNull()
})
