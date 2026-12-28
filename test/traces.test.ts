import { expect, test } from 'bun:test'
import { readName, readTraces } from '../src/index'

/** 1 文字 1 バイトにして、画像ファイルの途中にあるように前後へ別のバイトを付ける */
const enc = (s: string) => Uint8Array.from(`\x00\xff${s}\x00\xff`, c => c.charCodeAt(0))
const sd = 'Steps: 20, Sampler: Euler a, CFG scale: 7'

test('AI 表示', () => {
  expect(readTraces(enc('http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia')))
    .toEqual([{ kind: 'ai-label', ai: true, text: 'trainedAlgorithmicMedia' }])
  expect(readTraces(enc('digitalsourcetype/compositeWithTrainedAlgorithmicMedia')))
    .toEqual([{ kind: 'ai-label', ai: true, text: 'compositeWithTrainedAlgorithmicMedia' }])
})
test('生成ツールの設定値', () => {
  expect(readTraces(enc('parameters\0cat\n' + sd))).toEqual([{ kind: 'generator', ai: true, text: sd }])
  const utf16 = new Uint8Array([...sd].flatMap(c => [0, c.charCodeAt(0)]))
  expect(readTraces(utf16)[0]!.text).toBe(sd)
  expect(readTraces(enc('{"3":{"class_type": "KSampler"}}'))[0]!.kind).toBe('generator')
  expect(readTraces(enc('Software\0NovelAI'))[0]!.kind).toBe('generator')
})
test('長い設定値は 300 文字まで', () => {
  expect(readTraces(enc(sd + ', x'.repeat(500)))[0]!.text).toHaveLength(300)
})
test('各社の AI 表示', () => {
  const ai = (s: string) => readTraces(enc(s)).filter(t => t.ai).length
  expect(ai('<TC260:AIGC>{"Label":"1","ContentProducer":"x"}</TC260:AIGC>')).toBe(1)
  expect(ai('AIGC\0{"Label":"1","ContentProducer":"x"}')).toBe(1)
  expect(ai('Iptc4xmpExt:AISystemUsed="Foo Image 3"')).toBe(1)
  expect(ai('ContainsAiGeneratedContent="Yes"')).toBe(1)
  expect(ai('PhotoEditor_Re_Edit_Data{"genAIType":1}')).toBe(1)
  expect(ai('PhotoEditor_Re_Edit_Data{"genAIType":0}')).toBe(0)
  expect(ai('Signature: ' + 'A'.repeat(88) + '\0' + '01234567-89ab-cdef-0123-456789abcdef')).toBe(1)
  expect(ai('Signature: ' + 'A'.repeat(88))).toBe(0)
})
test('Google の表示', () => {
  for (const verb of ['Made', 'Edited']) expect(readTraces(enc(`photoshop:Credit="${verb} with Google AI"`))).toEqual([{ kind: 'ai-label', ai: true, text: `${verb} with Google AI` }])
})
test.each([
  ['ChatGPT Image Dec 27, 2026, 10_30_00 AM.png', 'ChatGPT'], ['ChatGPT Image 2026年12月27日 10_30_00 (1).png', 'ChatGPT'], ['ChatGPT_Image_27_12_2026.jpg', 'ChatGPT'],
  ['Gemini_Generated_Image_abc123xyz.png', 'Gemini'], ['a/b/Gemini_Generated_Image_1.png', 'Gemini'], ['C:\\x\\ComfyUI_00001_.png', 'ComfyUI'],
  ['DALL·E 2024-05-01 12.00.00 - a cat.webp', 'DALL·E'], ['DALL-E 2024-05-01.png', 'DALL·E'], ['grok_image_1.jpg', 'Grok'],
])('生成 AI が付けるファイル名 %s', (name, text) => expect(readName(name)).toEqual({ kind: 'name', ai: true, text }))
test.each(['', 'chat.png', 'gemini座.png', 'イラスト_最終.png', 'ChatGPT Image の使い方.png', 'old ChatGPT Image 1.png', 'comfy_01.png', 'dalle.png'])('人が付けた名前 %s', name => expect(readName(name)).toBeNull())
test('IPTC の項目は 1 件にまとめ、使った AI の名前を出す', () => {
  expect(readTraces(enc('Iptc4xmpExt:AIPromptInformation="cat" Iptc4xmpExt:AISystemUsed="Foo Image 3"')))
    .toEqual([{ kind: 'ai-label', ai: true, text: 'Foo Image 3' }])
  expect(readTraces(enc('<Iptc4xmpExt:AISystemUsed>Foo Image 3</Iptc4xmpExt:AISystemUsed>'))[0]!.text).toBe('Foo Image 3')
})
test('AI でないと書かれた表示は数えない', () => {
  expect(readTraces(enc('ContainsAiGeneratedContent="No"'))).toEqual([])
  expect(readTraces(enc('AIGC\0{"other":"1"}'))).toEqual([])
})
test('IPTC の項目が空か「なし」なら数えない', () => {
  const utf8 = (s: string) => readTraces(new TextEncoder().encode(s))
  for (const name of ['AISystemUsed', 'AISystemVersionUsed', 'AIPromptInformation', 'AIPromptWriterName']) {
    for (const value of ['', ' ', 'None', 'no', 'N/A', 'なし']) {
      expect(utf8(`<x:${name}>${value}</x:${name}>\n <x:Event>Fair</x:Event>`)).toEqual([])
      expect(utf8(`<rdf:Description x:${name}="${value}" x:Event="Fair">`)).toEqual([])
    }
    expect(utf8(`<x:${name}>Foo</x:${name}>`)).toHaveLength(1)
    expect(utf8(`{"x:${name}": "Foo"}`)).toHaveLength(1)
  }
  expect(utf8('x:AISystemUsed="" x:AIPromptInformation="a cat"')[0]!.text).toBe('AIPromptInformation: a cat')
})
test('日本語や中国語の記録も、そのまま読める', () => {
  const text = (s: string) => readTraces(new TextEncoder().encode(s))[0]!.text
  expect(text('x:AISystemUsed="画像生成くん 3"')).toBe('画像生成くん 3')
  expect(text('AIGC{"Label":"1","ContentProducer":"某公司"}')).toBe('{"Label":"1","ContentProducer":"某公司"}')
  expect(readTraces(enc('x:AISystemUsed="Caf\xe9 AI"'))[0]!.text).toBe('Caf\xe9 AI') // UTF-8 でなければ 1 バイト 1 文字
})
test('AI 表示に似せた長いデータでも、時間がかかりすぎない', () => {
  const b = enc(('AIGC{' + 'Label'.repeat(1600)).repeat(1100)), start = performance.now()
  expect(readTraces(b)).toEqual([])
  expect(performance.now() - start).toBeLessThan(1000) // 9MB。探し方が悪いと 2 秒かかる
})
test('C2PA だけなら AI の証拠にしない', () => {
  const b = enc('c2pa.claim.v2\x74claim_generator_info\xa1dnamex\x22Google C2PA Core Generator Library')
  expect(readTraces(b)).toEqual([{ kind: 'c2pa', ai: false, text: 'Google C2PA Core Generator Library' }])
  expect(readTraces(enc('c2pa.claim'))).toEqual([{ kind: 'c2pa', ai: false, text: 'C2PA' }])
})
test('記録がなければ空', () => {
  expect(readTraces(new Uint8Array(0))).toEqual([])
  expect(readTraces(enc('Photoshop Steps: how to'))).toEqual([])
})
test('記録の中の制御文字は、空白にして返す。端末や画面の表示を乱されないようにする', () => {
  const b = enc('trainedAlgorithmicMedia TC260:AIGC{"Label":"1\x1b[2J\x07\x9b31m\xe2\x80\xaeevil\xe2\x80\xa8"} AISystemUsed="a\x1b]0;x\x07b"')
  const text = readTraces(b).map(t => t.text).join('|')
  expect(text).toContain('evil')
  expect(text).not.toMatch(/[\x00-\x1f\x7f-\x9f\u200e\u200f\u2028-\u202e\u2066-\u2069]/)
})
