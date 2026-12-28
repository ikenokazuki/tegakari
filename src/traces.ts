/** ai が true なら、AI を使ったと記録そのものが示している。C2PA だけでは示さない。name はファイル名 */
export interface Trace { kind: 'ai-label' | 'generator' | 'c2pa' | 'name'; ai: boolean; text: string }

const MAX_TEXT = 300
/** 制御文字と、文字の向きを変える文字を空白にする。画像の記録や名前には何でも書けるので、端末や画面の表示を乱されないようにする */
export const clean = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, ' ')
/** IPTC 2025.1 の、使った AI を書く項目。名前、値の順に取り出す */
const IPTC = /(?<!<\/[\w-]{1,30}:)(AISystemUsed|AISystemVersionUsed|AIPromptInformation|AIPromptWriterName)(?:["']?\s*[=:]\s*["']|>(?:\s*<rdf:[^<>]{0,200}>)*)([^"'<]+)/g
/** AI を使っていないという意味の値 */
const NOTHING = /^(?:|-|none|no|not used|n\/?a|なし|無し|不使用)$/i

/** 1 バイトを 1 文字にする。TextDecoder の latin1 は windows-1252 になり、0x80 台の値が変わるので使わない */
function latin1(bytes: Uint8Array): string {
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)))
  return parts.join('')
}

/** latin1 で読んだ文字列を、UTF-8 として読み直す。UTF-8 でなければ元のまま */
function utf8(text: string): string {
  try { return decodeURIComponent(escape(text)) } catch { return text }
}

/** C2PA の記録を書いた製品の名前。CBOR の長さは、頭の 1 バイトか、x の次の 1 バイトにある */
function claimGenerator(raw: string): string {
  const m = /claim_generator_info[\s\S]{0,200}?dname(?:x([\s\S])|([\x60-\x77]))/.exec(raw)
  if (!m) return 'C2PA'
  const start = m.index + m[0].length
  return utf8(raw.slice(start, start + (m[1] ? m[1].charCodeAt(0) : m[2]!.charCodeAt(0) - 0x60))) || 'C2PA'
}

/**
 * 画像ファイルのバイト列から、AI の表示、生成ツールの設定値、C2PA を探す。
 * ponytail: 形式ごとに解析せず、文字列として探す。圧縮された PNG の文字列（zTXt、圧縮した iTXt）は読まない。
 * 実例が出てきたら、PNG の区画を展開して同じ探し方にかける。
 */
export function readTraces(bytes: Uint8Array): Trace[] {
  const raw = latin1(bytes), s = raw.replaceAll('\0', '') // 0 を除くと UTF-16 の文字列も同じ形で探せる
  const traces: Trace[] = []
  const add = (kind: Trace['kind'], text: string) => traces.push({ kind, ai: kind !== 'c2pa', text: clean(text).slice(0, MAX_TEXT) })

  for (const word of ['compositeWithTrainedAlgorithmicMedia', 'trainedAlgorithmicMedia']) if (s.includes(word)) add('ai-label', word)
  const google = /(?:Made|Edited) with Google AI/.exec(s)
  if (google) add('ai-label', google[0])
  // 中国の規格 GB 45438-2025
  const aigc = [...s.matchAll(/(?:TC260:AIGC[^{}]{0,20}|AIGC)(\{[^{}]{0,8000}\})/g)].find(m => /Label|ContentProducer|ServiceProvider/.test(m[1]!))
  if (aigc) add('ai-label', utf8(aigc[1]!))
  const iptc = [...s.matchAll(IPTC)].map(m => ({ name: m[1]!, value: utf8(m[2]!).trim() })).filter(f => !NOTHING.test(f.value))
  const system = iptc.find(f => f.name === 'AISystemUsed')
  if (system) add('ai-label', system.value)
  else if (iptc[0]) add('ai-label', `${iptc[0].name}: ${iptc[0].value}`)
  if (/ContainsAiGeneratedContent\W{1,6}(?:Yes|True)/i.test(s)) add('ai-label', 'Canva: ContainsAiGeneratedContent')
  if (s.includes('PhotoEditor_Re_Edit_Data') && /genAIType\W{1,6}[1-9]/.test(s)) add('ai-label', 'Samsung: genAIType')

  const settings = /Steps: \d+, Sampler: [\x20-\x7e]*/.exec(s)
  if (settings) add('generator', settings[0])
  if (/"class_type":\s*"[^"]{0,100}Sampler/.test(s)) add('generator', 'ComfyUI')
  if (s.includes('SoftwareNovelAI')) add('generator', 'NovelAI')
  if (/invokeai_metadata|sd-metadata/.test(s)) add('generator', 'InvokeAI')
  if (/Signature: [A-Za-z0-9+/]{64}/.test(s) && /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.test(s)) add('generator', 'Grok')

  if (s.includes('c2pa.claim')) add('c2pa', claimGenerator(raw))
  return traces
}

/** 生成 AI が保存するときに付けるファイル名。後ろの日付や番号まで見て、人が付けた名前と分ける */
const NAMES: readonly (readonly [name: string, pattern: RegExp])[] = [
  ['ChatGPT', /^ChatGPT[ _]Image[ _].*\d/i],
  ['Gemini', /^Gemini_Generated_Image_/i],
  ['DALL·E', /^DALL[·.-]?E \d{4}-\d\d-\d\d/i],
  ['Grok', /^grok[-_ ]image[-_ ]/i],
  ['ComfyUI', /^ComfyUI_\d{5}_/],
]
/** ファイル名が、生成 AI の付ける名前の形かを調べる。名前は簡単に変えられるので、なくても AI を使っていない証拠にはならない */
export function readName(name: string): Trace | null {
  const base = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1).normalize('NFC')
  const hit = NAMES.find(([, pattern]) => pattern.test(base))
  return hit ? { kind: 'name', ai: true, text: hit[0] } : null
}
