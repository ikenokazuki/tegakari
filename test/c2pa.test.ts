import { expect, spyOn, test } from 'bun:test'
import lists from '../data/trust.js'
import { classify, createReader } from '../src/c2pa'
import { bytes, chunk, fixtures, toPng } from './images'
import { drawing } from './paint'

const wasm = await Bun.file(new URL(import.meta.resolve('@contentauth/c2pa-wasm/c2pa.wasm'))).arrayBuffer(), readSignature = await createReader(wasm)

const c2pa = (name: string) => bytes(fixtures('c2pa').find(f => f.endsWith(name))!)
const [google, testCert, plain] = await Promise.all([c2pa('google.png'), c2pa('test-cert.jpg'), toPng(drawing(480, 480))])
const flip = (b: Uint8Array, at: number) => { const copy = Uint8Array.from(b); copy[at]! ^= 1; return copy }
/** PNG の区画の位置。長さの欄から始まる */
function find(b: Uint8Array, type: string): { at: number; size: number } {
  const view = Buffer.from(b.buffer, b.byteOffset, b.length)
  for (let at = 8; at < view.length;) {
    const size = view.readUInt32BE(at) + 12
    if (view.toString('latin1', at + 4, at + 8) === type) return { at, size }
    at += size
  }
  throw new Error(`no ${type}`)
}
const record = find(google, 'caBX')

test('公式の発行元リストにある署名', async () => {
  expect(await readSignature(google)).toMatchObject({ state: 'trusted', ai: 'self', issuer: 'Google LLC', time: expect.stringMatching(/^2025-1\d-/) })
})
test('リストにない発行元', async () => {
  expect(await readSignature(testCert)).toMatchObject({ state: 'unknown', ai: null, issuer: 'C2PA Test Signing Cert' })
})
test('発行元のリストを返す関数を渡すと、内蔵のものの代わりに使う', async () => {
  const read = await createReader(wasm, async () => ({ ...lists, c2pa: lists.interim })) // 暫定リストに Google はない
  expect(await read(google)).toMatchObject({ state: 'unknown', ai: 'self', issuer: 'Google LLC' })
  expect(await readSignature(google)).toMatchObject({ state: 'trusted' })
})
test('返した関数は、画像の配列の map にそのまま渡せる', async () => {
  expect((await Promise.all([google, testCert].map(readSignature))).map(s => s?.state)).toEqual(['trusted', 'unknown'])
})
test('記録の後に、画素を 1 ビット変えた画像', async () => {
  expect(await readSignature(flip(google, find(google, 'IDAT').at + 5000))).toMatchObject({ state: 'broken', issuer: 'Google LLC' })
  expect(await readSignature(flip(testCert, testCert.length - 2000))).toMatchObject({ state: 'broken' })
})
test('記録だけを別の画像へ移したもの', async () => {
  const moved = Buffer.concat([plain.subarray(0, 33), google.subarray(record.at, record.at + record.size), plain.subarray(33)])
  expect(await readSignature(moved)).toMatchObject({ state: 'broken', issuer: 'Google LLC' })
})
test('素材の記録だけを書き換えたもの', async () => {
  // 手製の証明書で署名した画像。署名の後に、素材の記録にある AI の表示を別の語に書き換えてある
  expect(await readSignature(await c2pa('ingredient-changed.png'))).toMatchObject({ state: 'broken' })
})
test('読めない記録、外部に置かれた記録は、合わないとは言わない', async () => {
  const garbage = Buffer.concat([plain.subarray(0, 33), chunk('caBX', Buffer.from('jumbc2pa'.repeat(40))), plain.subarray(33)])
  const xmp = 'XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dcterms="http://purl.org/dc/terms/" dcterms:provenance="https://example.com/c2pa/1"/></rdf:RDF></x:xmpmeta>'
  const remote = Buffer.concat([plain.subarray(0, 33), chunk('iTXt', Buffer.from(xmp)), plain.subarray(33)])
  for (const b of [garbage, remote]) expect(await readSignature(b)).toEqual({ state: 'unreadable', ai: null, issuer: null, time: null })
  expect(await readSignature(google)).toMatchObject({ state: 'trusted' }) // 読めない記録の後も使える
})
test('画像に書かれた相手とは通信しない', async () => {
  // 身元の確認先として、外のサーバーを書いた記録。手製の証明書で署名してある
  const fetched = spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'))
  expect(await readSignature(await c2pa('identity.png'))).toMatchObject({ state: 'unknown' })
  expect(fetched).not.toHaveBeenCalled()
  fetched.mockRestore()
})
test('検証の結果の読み方', () => {
  const AI = { digitalSourceType: 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia' }
  const read = (success: string[], failure: string[], more: { list?: string; delta?: string[]; self?: object; part?: object; issuer?: string } = {}) => classify({
    active_manifest: 'a', manifests: { a: { signature_info: { issuer: more.issuer ?? 'X', time: '2026-06-05T02:40:24+00:00' }, ...more.self }, b: { ...more.part } },
    validation_results: {
      activeManifest: { success: success.map(code => ({ code, explanation: `found in ${more.list ?? '[c2pa]'} trust anchors` })), failure: failure.map(code => ({ code })) },
      ingredientDeltas: [{ validationDeltas: { failure: (more.delta ?? []).map(code => ({ code })) } }],
    },
  })
  const signed = ['claimSignature.validated'], trusted = [...signed, 'signingCredential.trusted']
  expect(read(trusted, []).state).toBe('trusted')
  expect(read(trusted, [], { list: '[interim]' }).state).toBe('interim')
  expect(read(trusted, [], { list: '[?]' }).state).toBe('unknown') // どのリストか分からなければ、信用しない側に倒す
  expect(read(signed, ['signingCredential.untrusted']).state).toBe('unknown')
  for (const s of [['signingCredential.trusted'], []]) expect(read(s, []).state).toBe('unreadable') // 署名そのものを確かめた印がない
  expect(read([], ['signingCredential.untrusted', 'signingCredential.expired']).state).toBe('expired')
  expect(read(trusted, ['signingCredential.ocsp.revoked']).state).toBe('expired')
  expect(read(trusted, ['claimSignature.outsideValidity']).state).toBe('expired')
  expect(read(trusted, ['assertion.action.malformed']).state).toBe('unreadable')
  expect(read(trusted, ['assertion.dataHash.mismatch']).state).toBe('broken')
  expect(read(trusted, [], { delta: ['ingredient.manifest.mismatch'] }).state).toBe('broken')
  expect(read(trusted, [], { delta: ['signingCredential.untrusted'] }).state).toBe('trusted') // 素材の発行元までは問わない
  expect([read(trusted, [], { self: AI }).ai, read(trusted, [], { part: AI }).ai, read(trusted, []).ai]).toEqual(['self', 'ingredient', null])
  expect(read(trusted, []).time).toBeNull() // 時刻を証明した相手が分からない
  expect(read([...trusted, 'timeStamp.trusted'], []).time).toBe('2026-06-05T02:40:24+00:00')
  expect(read(trusted, [], { issuer: `A\n\x1b\u202e  B${'c'.repeat(200)}` }).issuer).toBe(`A B${'c'.repeat(57)}`)
})
test('記録がない画像、画像でないもの', async () => {
  expect(await readSignature(plain)).toBeNull()
  expect(await readSignature(new Uint8Array(0))).toBeNull()
})
