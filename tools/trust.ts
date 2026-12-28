import { X509Certificate } from 'node:crypto'
import lists from '../data/trust.js'

const root = `${import.meta.dir}/../data`
const SOURCES = { c2pa: 'C2PA-TRUST-LIST.pem', 'c2pa-tsa': 'C2PA-TSA-TRUST-LIST.pem' }, NAMES = ['c2pa', 'c2pa-tsa'] as const
/** 毎週取り直す、公式の 2 つのリスト */
export type Trust = Record<keyof typeof SOURCES, string>

/** 全部が証明書として読めるかを確かめて、名前を返す */
function read(name: string, pem: string): string[] {
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? []
  if (!blocks.length || blocks.length !== pem.split('-----BEGIN ').length - 1) throw new Error(`not a certificate list: ${name}`)
  return blocks.map(b => { const c = new X509Certificate(b); return `${name}: ${c.subject.replace(/[^\p{L}\p{N} =.,&()-]+/gu, ' ')} (${c.fingerprint256.replaceAll(':', '').slice(0, 16)})` })
}
/** 公式のリストを取り直す。変わっていなければ null。load は tools/fetch.ts の loader が返すもの */
export async function fetchTrust(load: (url: string) => Promise<Uint8Array>): Promise<Trust | null> {
  const out = { c2pa: '', 'c2pa-tsa': '' }
  for (const name of NAMES) {
    out[name] = new TextDecoder().decode(await load(`https://raw.githubusercontent.com/c2pa-org/conformance-public/main/trust-list/${SOURCES[name]}`))
    if (read(name, out[name]).length < read(name, lists[name]).length / 2) throw new Error(`too few certificates: ${name}`) // 途中で切れたものを受け取らない
  }
  return NAMES.every(n => out[n] === lists[n]) ? null : out
}
/** 今のリストと比べて、増えた証明書と消えた証明書 */
export function compareTrust(next: Trust): { added: string[]; removed: string[] } {
  const [a, b] = [lists, next].map(l => NAMES.flatMap(n => read(n, l[n])))
  return { added: b!.filter(v => !a!.includes(v)), removed: a!.filter(v => !b!.includes(v)) }
}

/** 渡されたリストを data/trust/ に書き、全部のリストを、どの環境でも import で読める JavaScript にまとめる */
export async function writeTrust(dir = root, next?: Trust): Promise<void> {
  if (next) for (const name of NAMES) await Bun.write(`${dir}/trust/${name}.pem`, next[name])
  const list = await Promise.all(([...NAMES, 'interim'] as const).map(async name => [name, await Bun.file(`${dir}/trust/${name}.pem`).text()] as const))
  await Bun.write(`${dir}/trust.js`, `// data/trust/ から tools/trust.ts が書き出したもの。手で直さない\nexport default ${JSON.stringify(Object.fromEntries(list), null, 2)}\n`)
}
if (import.meta.main) await writeTrust()
