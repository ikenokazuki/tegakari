#!/usr/bin/env node
/// <reference types="node" />
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import type { Signature } from './c2pa.js'
import { decode, DecodeError } from './decode.js'
import { type Clue, inspect, type Verdict } from './inspect.js'
import { askOpenAI } from './openai.js'
import { rescale } from './resize.js'
import { clean } from './traces.js'

const USAGE = `使い方: tegakari [--flat] [--json] [--openai] 画像...

  --flat    平らな塗りの絵だと分かっているとき。塗りと線の検査を強めに使う
  --json    結果を JSON で出す
  --openai  証拠のない画像を OpenAI に送り、公式の検証でも調べる。環境変数 OPENAI_API_KEY に API 鍵が要る

終了コード: 0 手がかりなしか判定不能、1 手がかりあり、2 読めない画像、OpenAI に聞けなかった画像、使い方の誤り`
const TITLES: Record<Verdict, string> = {
  evidence: '証拠あり', strong: '強い疑い', check: '要確認',
  none: '手がかりなし（AI を使っていない証明にはなりません）', unknown: '判定不能（調べられる所が少ない画像です）',
}
const REASONS: Record<DecodeError['code'], string> = {
  unsupported: 'JPEG、PNG、WebP ではありません', truncated: '画像が途中で切れています', 'too-large': '画像が大きすぎます', unreadable: '画像を読めません', altered: '画素を正しく読めません',
}
/** signature は、確かめる部品がなくて調べていなければ 'skipped'。openai は、OpenAI に聞いたときだけ入る */
type Result = { file: string } & ({ verdict: Verdict; clues: Clue[]; signature: Signature | null | 'skipped'; openai?: 'detected' | 'not_detected' | { error: string } } | { error: string })
const SKIPPED = '  （C2PA の署名は確かめていません。npm install @contentauth/c2pa-wasm で確かめられます）'
const NOT_DETECTED = '  （OpenAI の公式の検証では、OpenAI の印は見つかりませんでした。ほかの会社の AI は調べられません）'

function options() {
  try {
    return parseArgs({ allowPositionals: true, options: { flat: { type: 'boolean' }, json: { type: 'boolean' }, openai: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } })
  } catch { return null }
}
/** @contentauth/c2pa-wasm が入っていれば、署名も確かめる */
async function signatures(): Promise<((bytes: Uint8Array) => Promise<Signature | null>) | null> {
  try {
    const wasm = await readFile(new URL(import.meta.resolve('@contentauth/c2pa-wasm/c2pa.wasm')))
    return await (await import('./c2pa.js')).createReader(wasm)
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_MODULE_NOT_FOUND') return null
    throw e
  }
}
async function check(file: string, flat: boolean, read: Awaited<ReturnType<typeof signatures>>, apiKey?: string): Promise<Result> {
  try {
    const bytes = await readFile(file), { pixels, original } = await decode(bytes), signature = await read?.(bytes) ?? null
    const { verdict, clues, traces } = await inspect(bytes, pixels, { name: basename(file), flat, original, signature })
    /** 範囲を、縮める前の画像での場所に直す */
    const placed = clues.map(c => ({ ...c, where: c.where && rescale(c.where, pixels, original) }))
    const result = { file, verdict, clues: placed, signature: !read && traces.some(t => t.kind === 'c2pa') ? 'skipped' as const : signature }
    if (!apiKey || verdict === 'evidence') return result
    try {
      const clue = await askOpenAI(bytes, { apiKey })
      return clue ? { ...result, verdict: 'evidence', clues: [clue, ...placed], openai: 'detected' } : { ...result, openai: 'not_detected' }
    } catch (e) { return { ...result, openai: { error: (e as Error).message } } }
  } catch (e) {
    const code = (e as { code?: string }).code
    if (code === 'ERR_MODULE_NOT_FOUND') throw new Error('Node.js では sharp が必要です: npm install sharp')
    return { file, error: e instanceof DecodeError ? REASONS[e.code] : code === 'ENOENT' ? 'ファイルが見つかりません' : `調べられません（${code ?? (e as Error).name}）` }
  }
}

const args = options(), apiKey = args?.values.openai ? process.env.OPENAI_API_KEY : undefined
if (args?.values.help) console.log(USAGE)
else if (!args?.positionals.length) {
  console.error(USAGE)
  process.exitCode = 2
} else if (args.values.openai && !apiKey) {
  console.error('--openai には、環境変数 OPENAI_API_KEY に OpenAI の API 鍵が要ります')
  process.exitCode = 2
} else try {
  const { flat = false, json = false } = args.values, read = await signatures(), results: Result[] = []
  for (const file of args.positionals) {
    const r = await check(file, flat, read, apiKey)
    results.push(r)
    if (!json) console.log('error' in r ? `${clean(file)}: ${r.error}` : [`${clean(file)}: ${TITLES[r.verdict]}`, ...r.clues.map(c => `  - ${c.text}${c.where ? `（左から ${c.where.x}、上から ${c.where.y} 画素の所の、${c.where.width}×${c.where.height} 画素）` : ''}`), ...r.signature === 'skipped' ? [SKIPPED] : [], ...r.openai === 'not_detected' ? [NOT_DETECTED] : [], ...typeof r.openai === 'object' ? [`  （OpenAI に聞けませんでした: ${r.openai.error}）`] : []].join('\n'))
  }
  if (json) console.log(JSON.stringify(results, null, 2))
  process.exitCode = results.some(r => 'error' in r || typeof r.openai === 'object') ? 2 : results.some(r => 'clues' in r && r.clues.length) ? 1 : 0
} catch (e) {
  console.error((e as Error).message)
  process.exitCode = 2
}
