import type { Pixels } from '../src/index'

/** 画素ごとの色を関数で決めて画像を作る。不透明度は省けば 255 */
export function paint(width: number, height: number, color: (x: number, y: number) => readonly number[]): Pixels {
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, b, a = 255] = color(x, y)
    data.set([r!, g!, b!, a], (y * width + x) * 4)
  }
  return { data, width, height }
}

/** 人がソフトで描いたような絵。1 色の面と、濃さの変わらない黒い線だけでできている */
export function drawing(width = 1024, height = 1024): Pixels {
  const discs = [[.3, .35, .2, [247, 200, 120]], [.68, .4, .22, [150, 205, 240]], [.45, .75, .19, [190, 225, 150]], [.82, .8, .12, [235, 150, 160]]] as const
  const size = Math.min(width, height), line = Math.max(4, size / 128)
  return paint(width, height, (x, y) => {
    for (const [cx, cy, r, color] of discs) {
      const d = Math.hypot(x - cx * width, y - cy * height) - r * size
      if (Math.abs(d) < line) return [32, 28, 30]
      if (d < 0) return color
    }
    return [252, 244, 214]
  })
}

/** 塗りが 12 画素ごとに 1〜3 段ずれ、線の濃さが細かく変わる絵 */
export function wobbly(width = 1024, height = 1024): Pixels {
  const p = drawing(width, height)
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
    const line = p.data[i]! < 40, shift = line ? 14 + Math.round(14 * Math.sin(x / 6 + y / 9)) : (Math.floor(x / 12) * 7 + Math.floor(y / 12) * 5) % 4
    for (let c = i; c < i + 3; c++) p.data[c] = Math.max(0, p.data[c]! + (line ? shift : -shift))
  }
  return p
}

/** 人が描いたような大きな紙面の、決まった場所に別の絵を置く */
export function placed(art: Pixels, x: number, y: number, page = drawing(1800, 1500)): Pixels {
  for (let row = 0; row < art.height; row++) page.data.set(art.data.subarray(row * art.width * 4, (row + 1) * art.width * 4), ((y + row) * page.width + x) * 4)
  return page
}
