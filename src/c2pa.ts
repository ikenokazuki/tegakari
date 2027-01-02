import init, { WasmReader } from '@contentauth/c2pa-wasm'
import lists from '../data/trust.js'
import { clean } from './traces.js'
import type { Trust } from './trust.js'
export { LATEST_TRUST_URL, latestTrust, type Trust } from './trust.js'

/**
 * C2PA の署名を確かめた結果。
 * trusted: 公式の発行元リストにある会社の署名。interim: 更新の止まった暫定リストにある会社の署名。
 * unknown: 発行元がリストにない。ここまでは、署名の後に画像も記録も変わっていない。
 * expired: 証明書の期限切れか失効で、署名を確かめられない。broken: 画像か記録が、署名したときと合わない。
 * unreadable: 記録を読めないか外部にあり、確かめられない。
 */
export interface Signature {
  state: 'trusted' | 'interim' | 'unknown' | 'expired' | 'broken' | 'unreadable'
  /** AI で作った、または AI の絵を合わせたという表示。self は署名された本体の記録、ingredient は素材の記録だけにある */
  ai: 'self' | 'ingredient' | null
  issuer: string | null
  /** 署名した日時（ISO 8601）。公式の時刻認証局が証明したものだけ */
  time: string | null
}

interface Status { code: string; explanation?: string }
interface Store {
  active_manifest?: string
  manifests: Record<string, { signature_info?: { issuer?: string; time?: string } } | undefined>
  validation_results?: {
    activeManifest?: { success?: Status[]; failure?: Status[] }
    ingredientDeltas?: { validationDeltas?: { failure?: Status[] } }[]
  }
}

const settings = (trust: Trust) => JSON.stringify({
  version: 1,
  trust: {
    anchors: [
      { trust_uri: 'c2pa', trust_kind: 'manifest', trust_anchors: trust.c2pa },
      { trust_uri: 'c2pa-tsa', trust_kind: 'tsa', trust_anchors: trust['c2pa-tsa'] },
      { trust_uri: 'interim', trust_kind: 'manifest', trust_anchors: trust.interim },
    ],
  },
  // 記録には、外の URL や身元の確認先を書ける。どれも読みに行かない
  verify: { verify_trust: true, verify_timestamp_trust: true, ocsp_fetch: false, remote_manifest_fetch: false },
  core: { decode_identity_assertions: false, allowed_network_hosts: [], max_decompressed_manifest_size_in_mb: 2 },
})

export function classify(store: Store): Signature {
  const active = store.manifests[store.active_manifest ?? ''], { issuer, time } = active?.signature_info ?? {}
  const { success = [], failure = [] } = store.validation_results?.activeManifest ?? {}
  const parts = store.validation_results?.ingredientDeltas?.flatMap(d => d.validationDeltas?.failure ?? []) ?? []
  const trust = success.find(s => s.code === 'signingCredential.trusted')?.explanation ?? ''
  const late = /expired|revoked|outsideValidity/
  const state = [...failure, ...parts].some(f => /\.(mismatch|unknownBox)$/.test(f.code)) ? 'broken'
    : failure.some(f => late.test(f.code)) ? 'expired'
    : failure.some(f => f.code !== 'signingCredential.untrusted') || !success.some(s => s.code === 'claimSignature.validated') ? 'unreadable'
    : failure.length ? 'unknown'
    : trust.includes('[c2pa]') ? 'trusted' : trust.includes('[interim]') ? 'interim' : 'unknown'
  const labeled = (value: unknown) => /trainedAlgorithmicMedia/i.test(JSON.stringify(value) ?? '')
  return {
    state,
    ai: labeled(active) ? 'self' : labeled(store.manifests) ? 'ingredient' : null,
    issuer: issuer === undefined ? null : clean(issuer).replace(/\s+/g, ' ').slice(0, 60), // 誰でも好きな名前を書けるので、画面の文に見せかけられないようにする
    time: success.some(s => s.code === 'timeStamp.trusted') && time || null,
  }
}

/**
 * 署名を確かめる関数を用意する。wasm には、@contentauth/c2pa-wasm の c2pa.wasm の中身を渡す。
 * trust は、発行元のリストを返す関数。latestTrust を渡すと、公開中の最新のリストで確かめる。渡さなければ内蔵のリストを使い、外部とは通信しない。
 * 返した関数は、C2PA の記録がなければ null を返す。
 * 異常終了したときは例外を投げる。そのあとは、どの画像も読めなくなるので、Worker やプロセスごと作り直す
 */
export async function createReader(wasm: ArrayBuffer | Uint8Array<ArrayBuffer>, trust: () => Trust | Promise<Trust> = () => lists): Promise<(bytes: Uint8Array) => Promise<Signature | null>> {
  await init({ module_or_path: wasm })
  return bytes => readSignature(bytes, trust)
}

async function readSignature(bytes: Uint8Array, trust: () => Trust | Promise<Trust>): Promise<Signature | null> {
  if (!new TextDecoder('latin1').decode(bytes).includes('c2pa')) return null
  try {
    const reader = await WasmReader.fromBytes(bytes[0] === 0xff ? 'image/jpeg' : bytes[0] === 0x89 ? 'image/png' : 'image/webp', bytes, settings(await trust()))
    try { return classify(JSON.parse(reader.json())) } finally { reader.free() }
  } catch (e) {
    if (typeof e !== 'string') throw e // WebAssembly の異常終了
    return e === 'C2pa(JumbfNotFound)' ? null : { state: 'unreadable', ai: null, issuer: null, time: null }
  }
}
