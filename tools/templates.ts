import type { Template, TemplateSet, Tile } from '../src/index'

const root = `${import.meta.dir}/../data`
/** 型と、その並びを data/ に書く。型は gzip と base64 で JavaScript に入れ、どの環境でも同じ方法で読めるようにする */
export async function writeTemplates(list: readonly Template[], data: Int8Array, dir = root): Promise<void> {
  const packed = Buffer.from(Bun.gzipSync(new Uint8Array(data), { level: 9 })).toString('base64')
  await Bun.write(`${dir}/templates.js`, `// tools/templates.ts が書き出したもの。手で直さない\nexport default '${packed}'\n`)
  const lines = list.map(t => `  ${JSON.stringify(t)},`).join('\n')
  await Bun.write(`${dir}/makers.js`, `// 型の並び。sizes は、その会社の生成 AI が出す画像の大きさ。tools/templates.ts が書き出したもの。手で直さない\nexport default [\n${lines}\n]\n`)
}

/** 升目の癖の型を data/ に書く */
export async function writeTiles(tiles: readonly Tile[], dir = root): Promise<void> {
  await Bun.write(`${dir}/tiles.js`, `// 16 画素の升目ごとにくり返す癖の型。sizes は、その癖を持つ生成 AI が出す画像の大きさ。tools/templates.ts が書き出したもの。手で直さない\nexport default [\n${tiles.map(t => `  ${JSON.stringify(t)},\n`).join('')}]\n`)
}

/** 使う側が自分で取りに来る、最新の型を書く。読む側は src/latest.ts */
export async function packLatest({ list, data, tiles }: TemplateSet, dir: string): Promise<void> {
  const raw = new Uint8Array(data), sha256 = new Bun.CryptoHasher('sha256').update(raw).digest('hex')
  await Bun.write(`${dir}/${sha256}.bin`, Bun.gzipSync(raw, { level: 9 }))
  await Bun.write(`${dir}/templates.json`, JSON.stringify({ list, sha256, tiles }))
}
