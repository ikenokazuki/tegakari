import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test'
import { askOpenAI, inspect } from '../src/index'
import { toPng } from './images'
import { drawing } from './paint'

const pixels = drawing(64, 64), image = toPng(pixels), apiKey = 'sk-test'
/** OpenAI の公式の SDK（openai 7.83.0）の型にある形の答え */
const answer = (synthid: object, c2pa: object = {}) => ({
  object: 'content_provenance_check', created_at: 1, results: [
    { type: 'c2pa', outcome: 'not_detected', validation_state: 'not_present', issuer: null, model: null, generated_at: null, ...c2pa },
    { type: 'synthid', outcome: 'not_detected', model: null, generated_at: null, ...synthid },
  ],
})
let sent: Request[] = [], reply: () => Response
const fetching = spyOn(globalThis, 'fetch').mockImplementation((async (...args: ConstructorParameters<typeof Request>) => { sent.push(new Request(...args)); return reply() }) as unknown as typeof fetch)
beforeEach(() => { sent = []; reply = () => Response.json(answer({})) })
afterAll(() => fetching.mockRestore())

test('OpenAI の印が見つかれば、証拠の手がかりにする。画像の中身だけを送り、ほかは送らない', async () => {
  reply = () => Response.json(answer({ outcome: 'detected', model: 'gpt-image-2\n\x1b[2J', generated_at: '2026-12-30T03:12:45Z' }, { outcome: 'detected' }))
  const clue = await askOpenAI(image, { apiKey: `${apiKey}\n` }) // ファイルから読んだ鍵には、改行が付いていることがある
  expect(clue).toMatchObject({ kind: 'official', strength: 'evidence', where: null })
  expect(clue!.text).toMatch(/C2PA.*SynthID.*gpt-image-2.*2026-12-30T03:12:45Z/)
  expect(clue!.text).not.toMatch(/[\n\x1b]/)
  expect(sent.length).toBe(1)
  expect([sent[0]!.method, sent[0]!.url, sent[0]!.headers.get('authorization')]).toEqual(['POST', 'https://api.openai.com/v1/content_provenance_checks', 'Bearer sk-test'])
  const form = [...(await sent[0]!.formData()).entries()], file = form[0]![1] as unknown as File
  expect(form.map(([name]) => name)).toEqual(['file'])
  expect([file.name, file.type]).toEqual(['image.png', 'image/png'])
  expect(await file.bytes()).toEqual(new Uint8Array(image))
})
test('見つからなければ null', async () => {
  expect(await askOpenAI(image, { apiKey })).toBeNull()
})
test('聞けなかったときは例外を投げ、見つからなかったことにしない', async () => {
  reply = () => Response.json({ error: { message: 'Incorrect API key provided: sk-t**t', code: 'invalid_api_key' } }, { status: 401 })
  await expect(askOpenAI(image, { apiKey })).rejects.toThrow('HTTP 401 invalid_api_key')
  reply = () => new Response('<html>', { status: 502 })
  await expect(askOpenAI(image, { apiKey })).rejects.toThrow('HTTP 502')
  for (const body of [{}, { results: [] }, { results: 'x' }]) {
    reply = () => Response.json(body)
    await expect(askOpenAI(image, { apiKey })).rejects.toThrow()
  }
})
test('JPEG、PNG、WebP でないものは送らない', async () => {
  await expect(askOpenAI(new TextEncoder().encode('%PDF-1.7 社外秘'), { apiKey })).rejects.toThrow('unsupported')
  expect(sent.length).toBe(0)
})
test('空の鍵や壊れた鍵では送らない。例外の文に鍵を出さない', async () => {
  for (const key of ['', ' \n', 'sk-abc\nsk-def', 'sk-abcあ']) {
    const error = await askOpenAI(image, { apiKey: key }).catch((e: Error) => e)
    expect(error).toBeInstanceOf(TypeError)
    expect((error as Error).message).not.toMatch(/sk-/)
  }
  expect(sent.length).toBe(0)
})
test('自分で呼ばなければ、画像を送らない', async () => {
  await inspect(image, pixels)
  expect(sent.length).toBe(0)
})
