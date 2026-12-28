import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { $, Glob } from 'bun'

test('配る中身がそろっていて、Node でも動く', async () => {
  const dir = await mkdtemp(`${tmpdir()}/pack-`)
  try {
    await $`bun pm pack --destination ${dir}`.cwd(`${import.meta.dir}/..`).quiet()
    await $`tar xzf ${[...new Glob('*.tgz').scanSync(dir)][0]!}`.cwd(dir)
    const files = [...new Glob('package/**').scanSync({ cwd: dir, dot: true })].map(f => f.slice('package/'.length))
    expect([...new Set(files.map(f => f.split('/')[0]))].sort()).toEqual(['LICENSE', 'NOTICE', 'README.md', 'data', 'dist', 'package.json', 'src'])

    const code = `
      const { findPattern } = await import('${dir}/package/dist/index.js')
      const data = new Uint8Array(240 * 240 * 4).map((_, i) => [247, 200, 100, 255][i % 4])
      console.log((await findPattern({ data, width: 240, height: 240 })).found)`
    expect(await $`node --input-type=module -e ${code}`.text()).toBe('false\n')

    // 任意の部品がなくても動く。コマンドは、Node と Bun で同じ結果になる
    const image = `${import.meta.dir}/fixtures/c2pa/google.png`
    const bare = await $`node ${dir}/package/dist/cli.js ${image}`.nothrow().quiet()
    expect([bare.exitCode, bare.stderr.toString()]).toEqual([2, 'Node.js では sharp が必要です: npm install sharp\n'])
    await $`mkdir ${dir}/node_modules` // これがないと、Bun は足りない部品を自動で取りに行く
    const alone = await $`bun ${dir}/package/dist/cli.js ${image}`.nothrow().quiet()
    expect(alone.exitCode).toBe(1)
    expect(alone.stdout.toString()).toContain('署名は確かめていません')
    // Bun では、sharp を入れなくても 1 つのファイルにまとめられる
    await Bun.write(`${dir}/app.ts`, `import { decode } from './package/${(await Bun.file(`${dir}/package/package.json`).json()).exports['./decode'].bun}'\nconsole.log((await decode(await Bun.file(process.argv[2]!).bytes())).pixels.width)`)
    await $`bun build --target=bun --outfile=${dir}/app.js ${dir}/app.ts`.cwd(dir).quiet()
    expect(await $`bun ${dir}/app.js ${image}`.text()).toBe('1024\n')
    await $`rmdir ${dir}/node_modules && ln -s ${import.meta.dir}/../node_modules ${dir}/node_modules`
    // require() でも、import と同じものを読み込める。サーバーの雛形には、CommonJS のものが多い
    const both = `
      const same = async p => { const a = require(p), b = await import(p); return Object.keys(b).length > 0 && Object.keys(b).every(k => a[k] === b[k]) }
      Promise.all(['tegakari', 'tegakari/decode', 'tegakari/c2pa'].map(same)).then(v => console.log(v.join()))`
    expect(await $`node --input-type=commonjs -e ${both}`.cwd(`${dir}/package`).text()).toBe('true,true,true\n')
    const [node, bun] = await Promise.all(['node', 'bun'].map(async command => {
      const r = await $`${command} ${dir}/package/dist/cli.js --json ${image} ${import.meta.dir}/fixtures/google/nb3.jpg ${import.meta.dir}/fixtures/openai/1008x1792.jpg`.nothrow().quiet()
      expect(r.exitCode).toBe(1)
      return (JSON.parse(r.stdout.toString()) as { verdict: string; clues: { kind: string }[] }[]).map(v => [v.verdict, v.clues.map(c => c.kind)])
    }))
    expect(node).toMatchObject([['evidence', expect.arrayContaining(['signature', 'pattern'])], ['strong', expect.arrayContaining(['pattern'])], ['strong', expect.arrayContaining(['pattern'])]])
    expect(bun).toEqual(node)
  } finally {
    await rm(dir, { recursive: true })
  }
})
