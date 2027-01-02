import type { LatestOptions } from './latest.js'

/** from は、転送された後の場所 */
type Get = (from: string | URL) => Promise<{ body: ReadableStream<Uint8Array<ArrayBuffer>>; from: string }>

const HOUR = 3_600_000

/** limit バイトを超えたらやめる */
export async function read(body: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for (let reader = body.getReader(), r = await reader.read(); !r.done; r = await reader.read()) {
    if ((size += r.value.length) > limit) { reader.cancel().catch(() => {}); throw new RangeError('too long') }
    parts.push(new Uint8Array(r.value))
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer())
}

/** 公開中の最新のものを受け取って、覚えておく関数を作る。load は、今あるものから新しいものを作る。形がおかしければ例外を投げる */
export function keep<T>(home: string, builtIn: () => T | Promise<T>, load: (get: Get, url: string, now: T) => Promise<T>): (options?: LatestOptions) => Promise<T> {
  const known = new Map<string, { value: T; next: number }>(), asking = new Map<string, Promise<T>>()
  async function ask(url: string, maxAge: number, timeout: number, onError?: (error: unknown) => void): Promise<T> {
    const last = known.get(url)
    if (last && Date.now() < last.next) return last.value
    let value = last ? last.value : await builtIn(), wait = maxAge
    try {
      const signal = AbortSignal.timeout(timeout)
      value = await load(async from => {
        const response = await fetch(from, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
        if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
        return { body: response.body, from: response.url }
      }, url, value)
    } catch (error) {
      onError?.(error)
      wait = Math.min(maxAge, HOUR)
    }
    known.set(url, { value, next: Date.now() + wait })
    return value
  }
  return ({ url = home, maxAge = 24 * HOUR, timeout = 10_000, onError } = {}) => {
    let answer = asking.get(url)
    if (!answer) asking.set(url, answer = ask(url, maxAge, timeout, onError).finally(() => asking.delete(url)))
    return answer
  }
}
