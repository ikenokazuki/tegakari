import type { Signature } from '../src/c2pa'
import { decode, DecodeError } from '../src/decode.browser'
import { inspect, type Report } from '../src/index'

export interface Ask { id: number; bytes: Uint8Array<ArrayBuffer>; name: string; flat: boolean }
export type Answer = { id: number } & ({ report: Report; signature: Signature | null; width: number; height: number } | { error: DecodeError['code'] | 'crashed' })

/** 署名を確かめる部品は 9MB あるので、C2PA の記録がある画像でだけ読み込む */
let reader: Promise<(bytes: Uint8Array) => Promise<Signature | null>> | undefined
const read = async (bytes: Uint8Array) => {
  if (!new TextDecoder('latin1').decode(bytes).includes('c2pa')) return null
  reader ??= (async () => (await import('../src/c2pa')).createReader(await (await fetch(new URL('c2pa.wasm', import.meta.url))).arrayBuffer()))()
  return (await reader)(bytes)
}

self.onmessage = async ({ data: { id, bytes, name, flat } }: MessageEvent<Ask>) => {
  const answer = (v: Answer) => self.postMessage(v)
  try {
    const { pixels, original } = await decode(bytes), signature = await read(bytes)
    answer({ id, report: await inspect(bytes, pixels, { name, flat, original, signature }), signature, width: pixels.width, height: pixels.height })
  } catch (e) {
    if (e instanceof DecodeError) return answer({ id, error: e.code })
    console.error(e)
    answer({ id, error: 'crashed' })
  }
}
