import { withBun } from './decode.bun.js'
import { type Decoded, DecodeError, MAX_PIXELS, reader } from './format.js'

export { type Decoded, DecodeError, MAX_PIXELS }

async function withSharp(bytes: Uint8Array, maxSide: number): Promise<Decoded> {
  const { default: sharp } = await import('sharp')
  const open = () => sharp(bytes, { limitInputPixels: MAX_PIXELS }).rotate(), { autoOrient } = await open().metadata()
  const { data, info } = await open().resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true }).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { pixels: { data, width: info.width, height: info.height }, original: { width: autoOrient.width, height: autoOrient.height } }
}

/** JPEG、PNG、WebP を画素にする。長い辺が maxSide を超えたら縮める。Node では sharp を使う。Bun とブラウザでは、decode.bun.ts と decode.browser.ts が代わりに読まれる。コマンドは Bun でもこちらを通るので、ここでも分ける */
export const decode = reader('Bun' in globalThis ? withBun : withSharp)
