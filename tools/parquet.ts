import { parquetMetadataAsync, parquetReadObjects } from 'hyparquet'
import type { loader } from './fetch'

/**
 * 2 つの画像を比べた表（image1、image2、model1、model2）から、名前が match に合うモデルの画像を、モデルごとに 1 枚取り出す。
 * 表は 1 つ 200 MB ほどあるので、要る所だけを読む
 */
export async function modelImages(url: string, match: RegExp, load: ReturnType<typeof loader>): Promise<{ model: string; bytes: Uint8Array }[]> {
  const part = (from: string, a: number, b: number) => load(from, { headers: { range: `bytes=${a}-${b - 1}` } }, async r => {
    if (r.status !== 206) { r.body?.cancel().catch(() => {}); throw new Error(`no range: ${new URL(from).pathname}`) }
    return { url: r.url, size: Number(r.headers.get('content-range')?.split('/')[1]), bytes: await r.arrayBuffer() }
  })
  const head = await part(url, 0, 4) // 送られた先を覚えておき、続きはそこから読む
  if (!(head.size > 0)) throw new Error('unknown range size')
  const file = { byteLength: head.size, slice: async (a: number, b = head.size) => (await part(head.url, a, b)).bytes }
  const metadata = await parquetMetadataAsync(file), found = new Map<string, { row: number; side: 1 | 2 }>()
  const names = await parquetReadObjects({ file, metadata, columns: ['model1', 'model2'] })
  for (const [row, r] of names.entries()) for (const side of [1, 2] as const) {
    const model = r[`model${side}`]
    if (typeof model === 'string' && match.test(model) && !found.has(model)) found.set(model, { row, side })
  }
  const out: { model: string; bytes: Uint8Array }[] = []
  for (const [model, { row, side }] of found) {
    const [r] = await parquetReadObjects({ file, metadata, columns: [`image${side}`], rowStart: row, rowEnd: row + 1, useOffsetIndex: true, utf8: false })
    out.push({ model, bytes: (r![`image${side}`] as { bytes: Uint8Array }).bytes })
  }
  return out
}
