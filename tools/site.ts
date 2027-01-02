import lists from '../data/trust.js'
import { loadTemplates, TEMPLATES, TILES } from '../src/index'
import { packLatest } from './templates'

const root = `${import.meta.dir}/..`
/** 試用ページを組み立てる。できたフォルダは、どこに置いても動く */
export async function buildSite(dir = `${root}/site/dist`): Promise<void> {
  const out = await Bun.build({ entrypoints: ['main', 'worker'].map(f => `${root}/site/${f}.ts`), outdir: dir, target: 'browser', splitting: true, minify: true })
  if (!out.success) throw new AggregateError(out.logs)
  await Bun.write(`${dir}/index.html`, Bun.file(`${root}/site/index.html`))
  await Bun.write(`${dir}/c2pa.wasm`, Bun.file(new URL(import.meta.resolve('@contentauth/c2pa-wasm/c2pa.wasm'))))
  // latestTemplates と latestTrust が取りに来る場所。使われている版が読めない形に変えるときは、v1 を残して v2 を足す
  await packLatest({ list: TEMPLATES, data: await loadTemplates(), tiles: TILES }, `${dir}/data/v1`)
  await Bun.write(`${dir}/data/v1/trust.json`, JSON.stringify(lists))
}
if (import.meta.main) await buildSite()
