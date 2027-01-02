import { keep, read } from './keep.js'
import type { TemplateSet } from './match.js'
import { PATTERN_LENGTH } from './pattern.js'
import { loadTemplates, type Template, TEMPLATES } from './templates.js'
import { isTile, type Tile, TILES } from './tile.js'

/** 最新の型の置き場所。v1 は形の版 */
export const LATEST_URL = 'https://ikenokazuki.github.io/tegakari/data/v1/templates.json'

export interface LatestOptions {
  /** 置き場所。自分のサーバーに写しを置くときに変える */
  url?: string
  /** 確かめ直すまでの時間（ミリ秒）。何もしなければ 1 日 */
  maxAge?: number
  /** 待つ時間の上限（ミリ秒） */
  timeout?: number
  /** 取ってこられなかったときに呼ぶ。そのときも、直前のものか内蔵のものを返す */
  onError?: (error: unknown) => void
}

const MAX_LIST = 64 * 1024, MAX_TEMPLATES = 64, MAX_TILES = 16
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

/**
 * パッケージを更新せずに、最新の型を使う。返り値は、inspect や findPattern の templates に渡す。
 * 呼ぶたびに取りに行くのではなく、maxAge を過ぎたときだけ、変わったかを確かめる。取りに行くだけで、画像も使い方も送らない。
 * 取ってこられないか、中身が壊れていれば、直前の型か内蔵の型を返す。1 時間後にまた確かめる。例外は投げない
 */
export const latestTemplates = keep<TemplateSet>(LATEST_URL, async () => ({ list: TEMPLATES, data: await loadTemplates(), tiles: TILES }), async (get, url, now) => {
  const found = await get(url), { list, sha256, tiles } = check(JSON.parse(new TextDecoder().decode(await read(found.body, MAX_LIST))))
  let { data } = now
  if (sha256 !== await digest(data)) { // 今の型と同じなら、中身は取りに行かない
    const { body } = await get(new URL(`${sha256}.bin`, found.from))
    data = new Int8Array((await read(body.pipeThrough(new DecompressionStream('gzip')), list.length * PATTERN_LENGTH)).buffer)
    if (await digest(data) !== sha256) throw new Error('templates are broken')
  }
  if (data.length !== list.length * PATTERN_LENGTH) throw new RangeError('templates do not match the list')
  return { list, data, tiles }
})
