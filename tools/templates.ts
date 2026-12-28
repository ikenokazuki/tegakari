import type { Template } from '../src/index'

const root = `${import.meta.dir}/../data`
/** 型と、その並びを data/ に書く。型は gzip と base64 で JavaScript に入れ、どの環境でも同じ方法で読めるようにする */
export async function writeTemplates(list: readonly Template[], data: Int8Array, dir = root): Promise<void> {
  const packed = Buffer.from(Bun.gzipSync(new Uint8Array(data), { level: 9 })).toString('base64')
  await Bun.write(`${dir}/templates.js`, `// tools/templates.ts が書き出したもの。手で直さない\nexport default '${packed}'\n`)
  const lines = list.map(t => `  ${JSON.stringify(t)},`).join('\n')
  await Bun.write(`${dir}/makers.js`, `// 型の並び。sizes は、その会社の生成 AI が出す画像の大きさ。tools/templates.ts が書き出したもの。手で直さない\nexport default [\n${lines}\n]\n`)
}
