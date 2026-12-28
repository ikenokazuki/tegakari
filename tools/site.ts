const root = `${import.meta.dir}/..`
/** 試用ページを組み立てる。できたフォルダは、どこに置いても動く */
export async function buildSite(dir = `${root}/site/dist`): Promise<void> {
  const out = await Bun.build({ entrypoints: ['main', 'worker'].map(f => `${root}/site/${f}.ts`), outdir: dir, target: 'browser', splitting: true, minify: true })
  if (!out.success) throw new AggregateError(out.logs)
  await Bun.write(`${dir}/index.html`, Bun.file(`${root}/site/index.html`))
  await Bun.write(`${dir}/c2pa.wasm`, Bun.file(new URL(import.meta.resolve('@contentauth/c2pa-wasm/c2pa.wasm'))))
}
if (import.meta.main) await buildSite()
