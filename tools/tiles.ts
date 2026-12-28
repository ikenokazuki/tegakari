/** 癖のない絵（人の絵と、ほかの生成 AI の絵）で測った波の、共分散の逆行列。対称なので、右上の半分だけを行の順に並べる */
const inverse = new Float32Array(await Bun.file(`${import.meta.dir}/noise.bin`).arrayBuffer())

/** 新しい型の境目。癖のない絵での点は、平均 0、ばらつき 1 ほどになる */
export const NEW_THRESHOLD = 3.5

/** 同じ癖を持つ画像の波（readTiles の値）から、型の重みを作る。癖のない絵でもよく動く波は軽くする */
export function rebuildTile(waves: readonly Float32Array[]): number[] {
  const mean = Float64Array.from(waves[0]!, (_, i) => waves.reduce((sum, w) => sum + w[i]!, 0) / waves.length), out = new Float64Array(mean.length)
  for (let a = 0, at = 0; a < mean.length; a++) for (let b = a; b < mean.length; b++, at++) {
    out[a]! += inverse[at]! * mean[b]!
    if (a !== b) out[b]! += inverse[at]! * mean[a]!
  }
  const scale = Math.sqrt(out.reduce((sum, v, i) => sum + v * mean[i]!, 0)) || 1
  return Array.from(out, v => Math.round(v / scale * 1000) / 1000)
}
