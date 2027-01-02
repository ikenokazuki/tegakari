import lists from '../data/trust.js'
import { keep, read } from './keep.js'

/** 署名の発行元のリスト（PEM）。c2pa は公式の発行元、c2pa-tsa は公式の時刻認証局、interim は更新の止まった暫定リスト */
export type Trust = typeof lists

/** 最新の発行元のリストの置き場所。v1 は形の版 */
export const LATEST_TRUST_URL = 'https://ikenokazuki.github.io/tegakari/data/v1/trust.json'

const MAX_TRUST = 1024 * 1024

/**
 * リストから、証明書を 1 枚ずつ取り出す。1 枚でも壊れていれば、例外を投げる。
 * 署名を読む部品は、壊れた証明書があると、例外を出さずにリストを丸ごと無視するか、その証明書から後ろを読まない
 */
export function certificates(pem: string, name: string): string[] {
  const found = pem.match(/^-----BEGIN CERTIFICATE-----[ \t\r]*\n(?:[A-Za-z0-9+/=]+[ \t\r]*\n)+-----END CERTIFICATE-----/gm) ?? []
  const whole = (block: string) => {
    const text = block.split('-----')[2]!.replace(/\s/g, ''), der = atob(text)
    return btoa(der) === text && der.startsWith('0\x82') && der.charCodeAt(2) * 256 + der.charCodeAt(3) + 4 === der.length // 先頭の 4 バイトに、全体の長さが書いてある
  }
  if (!found.length || pem.split('CERTIFICATE-----').length !== found.length * 2 + 1 || !found.every(whole)) throw new TypeError(`not a certificate list: ${name}`)
  return found
}

/**
 * パッケージを更新せずに、最新の発行元のリストを使う。createReader の trust に渡す。
 * いつ確かめるかと、取ってこられなかったときのことは、tegakari の latestTemplates と同じ
 */
export const latestTrust = keep<Trust>(LATEST_TRUST_URL, () => lists, async (get, url) => {
  const next = JSON.parse(new TextDecoder().decode(await read((await get(url)).body, MAX_TRUST))) as Trust
  for (const name of ['c2pa', 'c2pa-tsa', 'interim'] as const) certificates(next[name], name)
  return next
})
