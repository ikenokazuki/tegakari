/** 受け取ってよいファイル名。README や issue に載るので、記号を入れさせない */
export const FILE_NAME = /^[\w./-]{1,200}$/

/** URL の中身を取ってくる関数を作る。途中で切れたときも含めて、3 回まで試す。wait は、やり直す前に待つ長さ */
export const loader = (get: (url: string, init?: RequestInit) => Promise<Response>, wait: number) => async <T = Uint8Array<ArrayBuffer>>(url: string, init?: RequestInit, read = (r: Response) => r.bytes() as Promise<T>): Promise<T> => {
  for (let left = 2; ; left--) {
    let seconds = 0
    try {
      const r = await get(url, init)
      if (r.ok) return await read(r)
      // 回数の制限は、案内された秒数だけ待つ
      if (r.status === 429) seconds = Number(r.headers.get('retry-after')) || Number(/\bt=(\d+)/.exec(r.headers.get('ratelimit') ?? '')?.[1]) || 300
      throw new Error(`HTTP ${r.status}: ${new URL(url).pathname}`)
    } catch (e) {
      if (!left || seconds > 900) throw e
    }
    await Bun.sleep(seconds * 1000 + wait)
  }
}
