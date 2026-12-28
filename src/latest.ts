import type { TemplateSet } from './match.js'
import { PATTERN_LENGTH } from './pattern.js'
import { loadTemplates, type Template, TEMPLATES } from './templates.js'
import { isTile, type Tile, TILES } from './tile.js'

/** 最新の型の置き場所。v1 は形の版 */
export const LATEST_URL = 'https://ikenokazuki.github.io/tegakari/data/v1/templates.json'

export interface LatestOptions {
  /** 型の一覧の場所。自分のサーバーに写しを置くときに変える */
  url?: string
  /** 確かめ直すまでの時間（ミリ秒）。何もしなければ 1 日 */
  maxAge?: number
  /** 待つ時間の上限（ミリ秒） */
  timeout?: number
  /** 取ってこられなかったときに呼ぶ。そのときも、直前の型か内蔵の型を返す */
  onError?: (error: unknown) => void
}
interface Known { set: TemplateSet; sha256: string; next: number }

const HOUR = 3_600_000, MAX_LIST = 64 * 1024, MAX_TEMPLATES = 64, MAX_TILES = 16
const known = new Map<string, Known>(), asking = new Map<string, Promise<TemplateSet>>()

/** limit バイトを超えたらやめる */
async function read(body: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for (let reader = body.getReader(), r = await reader.read(); !r.done; r = await reader.read()) {
    if ((size += r.value.length) > limit) { reader.cancel().catch(() => {}); throw new RangeError('templates are too long') }
    parts.push(new Uint8Array(r.value))
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer())
}
const digest = async (data: Int8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new Int8Array(data)))].map(v => v.toString(16).padStart(2, '0')).join('')

/** tiles は後から足したので、ないこともある。0.1.0 は、知らない項目を読み飛ばす */
function check(value: unknown): { list: Template[]; sha256: string; tiles: readonly Tile[] } {
  const { list, sha256, tiles = TILES } = value as { list: Template[]; sha256: string; tiles?: Tile[] }
  const isSize = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every(n => Number.isInteger(n) && n > 0)
  const fine = Array.isArray(list) && list.length > 0 && list.length <= MAX_TEMPLATES && /^[0-9a-f]{64}$/.test(sha256)
    && list.every(t => (t.maker === 'google' || t.maker === 'openai') && typeof t.name === 'string' && Array.isArray(t.sizes) && t.sizes.every(isSize))
    && Array.isArray(tiles) && tiles.length <= MAX_TILES && tiles.every(isTile)
  if (!fine) throw new TypeError('unknown form of templates')
  return { list, sha256, tiles }
}

async function ask(url: string, maxAge: number, timeout: number, onError?: (error: unknown) => void): Promise<TemplateSet> {
  const last = known.get(url)
  if (last && Date.now() < last.next) return last.set
  const now = last ?? { set: { list: TEMPLATES, data: await loadTemplates(), tiles: TILES }, sha256: '' }
  try {
    const have = now.sha256 || await digest(now.set.data) // 内蔵の型と同じなら、中身は取りに行かない
    const signal = AbortSignal.timeout(timeout)
    const get = async (from: string | URL) => {
      const response = await fetch(from, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
      if (!response.ok || !response.body) throw new Error(`templates: HTTP ${response.status}`)
      return { body: response.body, from: response.url }
    }
    const found = await get(url), { list, sha256, tiles } = check(JSON.parse(new TextDecoder().decode(await read(found.body, MAX_LIST))))
    let { data } = now.set
    if (sha256 !== have) {
      const { body } = await get(new URL(`${sha256}.bin`, found.from))
      data = new Int8Array((await read(body.pipeThrough(new DecompressionStream('gzip')), list.length * PATTERN_LENGTH)).buffer)
      if (await digest(data) !== sha256) throw new Error('templates are broken')
    }
    if (data.length !== list.length * PATTERN_LENGTH) throw new RangeError('templates do not match the list')
    const set = { list, data, tiles }
    known.set(url, { set, sha256, next: Date.now() + maxAge })
    return set
  } catch (error) {
    onError?.(error)
    known.set(url, { ...now, next: Date.now() + Math.min(maxAge, HOUR) })
    return now.set
  }
}

/**
 * パッケージを更新せずに、最新の型を使う。返り値は、inspect や findPattern の templates に渡す。
 * 呼ぶたびに取りに行くのではなく、maxAge を過ぎたときだけ、変わったかを確かめる。取りに行くだけで、画像も使い方も送らない。
 * 取ってこられないか、中身が壊れていれば、直前の型か内蔵の型を返す。1 時間後にまた確かめる。例外は投げない
 */
export function latestTemplates({ url = LATEST_URL, maxAge = 24 * HOUR, timeout = 10_000, onError }: LatestOptions = {}): Promise<TemplateSet> {
  let answer = asking.get(url)
  if (!answer) asking.set(url, answer = ask(url, maxAge, timeout, onError).finally(() => asking.delete(url)))
  return answer
}
