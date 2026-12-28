import makers from '../data/makers.js'

export type Size = readonly [width: number, height: number]
export type Template = (typeof makers)[number]
/** 型の並び */
export const TEMPLATES: readonly Template[] = makers

let loading: Promise<Int8Array> | undefined
/** 型の中身。TEMPLATES の順に、PATTERN_LENGTH 個ずつ並ぶ。大きいので、初めて使うときに読み込む */
export function loadTemplates(): Promise<Int8Array> {
  return loading ??= import('../data/templates.js').then(async ({ default: packed }) => {
    const bytes = Uint8Array.from(atob(packed), c => c.charCodeAt(0))
    return new Int8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
  })
}
