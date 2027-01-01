import { check } from './format.js'
import type { Clue } from './inspect.js'
import { clean } from './traces.js'

export interface AskOptions {
  /** OpenAI の API 鍵。見た人が使えてしまうので、ブラウザに渡すコードには入れない */
  apiKey: string
  /** 待つ時間の上限（ミリ秒） */
  timeout?: number
}
const NAMES: Record<string, string> = { synthid: 'SynthID の透かし', c2pa: 'C2PA の記録' }

/**
 * 画像ファイルを OpenAI に送り、公式の検証で調べてもらう。OpenAI の印が見つかれば、証拠の手がかりを返す。
 * 見つからなければ null。ほかの会社の AI は調べられず、印が消えていることもあるので、AI を使っていない証明にはならない。
 * 聞けなかったときは例外を投げる。画像を外へ送るのはこの関数だけで、inspect からは呼ばない
 */
export async function askOpenAI(bytes: Uint8Array, { apiKey, timeout = 60_000 }: AskOptions): Promise<Clue | null> {
  const key = apiKey.trim(), type = check(bytes), body = new FormData()
  if (!/^[\x21-\x7e]+$/.test(key)) throw new TypeError('OpenAI: the API key is empty or broken') // 送る前に止める。fetch に任せると、例外の文に鍵が出る
  body.append('file', new Blob([new Uint8Array(bytes)], { type }), `image.${type.slice(6)}`) // 元のファイル名は送らない
  const response = await fetch('https://api.openai.com/v1/content_provenance_checks', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body, signal: AbortSignal.timeout(timeout) })
  const answer = await response.json().catch(() => null)
  if (!response.ok) throw new Error(`OpenAI: HTTP ${response.status} ${clean(String(answer?.error?.code ?? ''))}`.trim())
  const results = answer?.results as { type: string; outcome: string; model: string | null; generated_at: string | null }[]
  if (!Array.isArray(results) || !results.length) throw new TypeError('OpenAI: unknown form of the answer')
  const found = results.filter(r => r.outcome === 'detected').map(r => [NAMES[r.type] ?? r.type, r.model, r.generated_at].filter(Boolean).map(v => clean(String(v)).slice(0, 60)).join('、'))
  return found.length ? { kind: 'official', strength: 'evidence', text: `OpenAI の公式の検証で、OpenAI の印が見つかりました: ${found.join(' / ')}`, where: null } : null
}
