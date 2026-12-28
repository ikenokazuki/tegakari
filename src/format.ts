import type { Pixels } from './fill.js'

/** 読み込める画素の数の上限 */
export const MAX_PIXELS = 50_000_000

/** 画像を読めなかった理由。unsupported: JPEG、PNG、WebP ではない。truncated: 途中で切れている。too-large: 画素が多すぎる。unreadable: 壊れている。altered: ブラウザが、追跡を防ぐために画素の値を変えて返す */
export class DecodeError extends Error {
  override name = 'DecodeError'
  constructor(readonly code: 'unsupported' | 'truncated' | 'too-large' | 'unreadable' | 'altered') { super(code) }
}
/** original は、縮める前の大きさ（回転を直した後） */
export interface Decoded { pixels: Pixels; original: { width: number; height: number } }

/** JPEG が終わりの印まであるか。途中で切れた JPEG も、残りを灰色で埋めて読めてしまう */
function complete(b: Uint8Array): boolean {
  for (let at = 2; at < b.length;) {
    if (b[at] !== 0xff) { at++; continue } // 圧縮された画素
    const mark = b[at + 1]!
    if (mark === 0xd9) return true
    if (mark === 0xff) at++
    else if (mark <= 1 || (mark >= 0xd0 && mark <= 0xd7)) at += 2 // 長さを持たない印
    else at += 2 + (b[at + 2]! << 8 | b[at + 3]!) // 中に縮小画像が入ることがあるので、区画ごと飛ばす
  }
  return false
}

/** 先頭の数バイトから、読める画像かを確かめる */
export function check(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' {
  const head = String.fromCharCode(...bytes.subarray(0, 12))
  if (!bytes.length) throw new DecodeError('unreadable')
  const type = head.startsWith('\xff\xd8\xff') ? 'image/jpeg' : head.startsWith('\x89PNG') ? 'image/png' : /^RIFF[\s\S]{4}WEBP/.test(head) ? 'image/webp' : null
  if (!type) throw new DecodeError('unsupported')
  if (type === 'image/jpeg' && !complete(bytes)) throw new DecodeError('truncated')
  return type
}

/** 画像を開く関数に、形式の確認と、失敗の理由の言い換えを足す */
export const reader = (open: (bytes: Uint8Array, maxSide: number) => Promise<Decoded>) => async (bytes: Uint8Array, maxSide = 2048): Promise<Decoded> => {
  check(bytes)
  try {
    return await open(bytes, maxSide)
  } catch (e) {
    const { code } = e as { code?: string }
    if (code === 'ERR_MODULE_NOT_FOUND') throw e // sharp が入っていない
    throw new DecodeError(code === 'ERR_IMAGE_TOO_MANY_PIXELS' || /exceeds pixel limit/.test(String(e)) ? 'too-large' : 'unreadable')
  }
}
