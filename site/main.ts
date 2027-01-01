import type { Signature } from '../src/c2pa'
import { type Clue, FILL_BLOCK as CELL, FILL_THRESHOLD, RIPPLE_THRESHOLD, LINE_CELL, LINE_THRESHOLD, type Verdict } from '../src/index'
import type { Answer, Ask } from './worker'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
/** 強い順。guide は、結果の見かたに並べる説明 */
const VERDICTS: Record<Verdict, [title: string, text: string, guide: string]> = {
  evidence: ['AI 使用の証拠あり', '画像に、AI を示す記録か透かしが残っています。',
    'AI を使ったことを示す記録、署名、公開の透かしのどれかが、画像に残っています。画像の一部だけに使った場合も含みます。署名のない記録は、誰でも書き込めます。'],
  strong: ['強い疑い', '生成 AI の画像に多い特徴があります。元のデータを確かめてください。',
    'Google と OpenAI の画像に共通する模様か、生成 AI が付けるファイル名の形があります。模様は、人が作った画像では 363 枚で 0 枚でした。ファイル名は、誰でも変えられます。\n平らな塗りの絵だと指定すると、塗りと線のばらつきでも出ることがあり、写真や筆の跡を残した絵では、人の作品でもよく出ます。'],
  check: ['要確認', '生成 AI の画像に多い、細かな特徴があります。人が作った画像でも出ることがあります。',
    '塗りや線の細かなばらつきか、Grok の画像に多い細かいくり返しがあります。平らな塗りだと指定せずに調べても、人が作った画像 374 枚のうち 28 枚で出ました。'],
  none: ['手がかりなし', 'AI の手がかりは見つかりませんでした。AI を使っていない証明にはなりません。',
    '記録、模様、塗りと線のどれにも、手がかりがありません。保存し直しなどで消えることもあるので、AI を使っていない証明にはなりません。'],
  unknown: ['判定不能', '記録も模様もなく、塗りと線でも判断できない画像です。写真や、筆の跡を残した絵では、この結果が普通です。',
    '記録と模様に手がかりがなく、塗りと線では判断できません。写真や、筆の跡を残した絵に多い結果です。AI を使っていない証明にはなりません。'],
}
const ERRORS: Record<Extract<Answer, { error: unknown }>['error'], string> = {
  unsupported: 'JPEG、PNG、WebP の画像を入れてください', truncated: '画像が途中で切れています', 'too-large': '画像が大きすぎます（5,000 万画素まで）', unreadable: '画像を読めませんでした',
  altered: 'このブラウザは画素の値を変えて返すため、正しく調べられません。ほかのブラウザか、追跡防止を弱めたウィンドウで開いてください', crashed: '調べられませんでした。もう一度試してください',
}
const SIGNATURES: Record<Signature['state'], string> = {
  trusted: '発行元を確認できた。署名の後に画像は変わっていない', interim: '発行元を、更新の止まった旧リストで確認できた。署名の後に画像は変わっていない',
  unknown: '発行元がリストになく、名乗りどおりかは確認できない。署名の後に画像は変わっていない', expired: '証明書の期限が切れたか、取り消されていて、確かめられない',
  broken: '署名が画像か記録と合わない。署名の後に、どちらかが変えられている', unreadable: '記録を読めないか、記録が外に置かれていて、確かめられない',
}

let worker: Worker | undefined, turn = 0, current: File | undefined
/** Worker は、このページの通信の制限を引き継ぐように、blob: から起動する */
const start = () => {
  const url = URL.createObjectURL(new Blob([`import ${JSON.stringify(new URL('worker.js', import.meta.url).href)}`], { type: 'text/javascript' }))
  return new Worker(url, { type: 'module' })
}
/** 前の画像を調べている途中なら、Worker ごと止めて始め直す */
function ask(message: Ask, transfer: Transferable[]): Promise<Answer> {
  worker?.terminate()
  worker = start()
  return new Promise(resolve => {
    worker!.onmessage = (e: MessageEvent<Answer>) => resolve(e.data)
    worker!.onerror = e => { console.error(e.message); resolve({ id: message.id, error: 'crashed' }) }
    worker!.postMessage(message, transfer)
  })
}

const say = (text: string, state: 'busy' | 'done' | 'failed') => {
  $('status').textContent = text
  $('status').hidden = !text
  document.body.dataset.state = state
}
const element = (tag: string, text: string) => Object.assign(document.createElement(tag), { textContent: text })
const row = (name: string, value: string) => {
  const both = document.createElement('div')
  both.append(element('dt', name), element('dd', value))
  return both
}

function details({ report: r, signature: s }: Extract<Answer, { report: unknown }>): [string, string][] {
  const percent = (v: number) => `${(v * 100).toFixed(1)}%`, p = r.pattern
  return [
    ['記録', r.traces.filter(t => t.kind !== 'name').map(t => t.text).join('\n') || 'なし'],
    ['C2PA の署名', s ? [SIGNATURES[s.state], s.issuer && `発行元の名乗り: ${s.issuer}`, s.time && `署名した日: ${s.time.slice(0, 10)}`].filter(Boolean).join('\n') : 'なし'],
    ['公開の透かし', r.watermark === 'skipped' ? '対象外（長い辺が 2,048 画素を超える画像）' : r.watermark ? `${r.watermark.name}（一致 ${percent(r.watermark.match)}）` : 'なし'],
    ['生成 AI に共通する模様', `${p.found ? { google: 'Google', openai: 'OpenAI' }[p.maker] : 'なし'}（${p.score.toFixed(1)} 点。${p.threshold} 点を超えると「あり」）`],
    ['Grok に多い 16 画素ごとの癖', r.tile ? `${r.tile.found ? 'あり' : 'なし'}（${r.tile.score.toFixed(1)} 点。${r.tile.threshold} 点を超えると「あり」）` : p.found ? '調べていない' : '対象外（縦横比が合わない）'],
    ['塗りの一致率', r.fill.whole ? `${percent(r.fill.whole.ratio)}（${percent(FILL_THRESHOLD)} を下回ると、ばらつきが多い${r.fill.ripple && r.fill.whole.ratio < FILL_THRESHOLD && r.fill.ripple.ratio <= RIPPLE_THRESHOLD ? '。なだらかに変わる色が多いので、疑わない' : ''}）` : '調べられる面が少ない'],
    ['線の濃さのぶれ', r.line ? `${r.line.jitter.toFixed(1)}（${LINE_THRESHOLD} を超えると、ぶれが多い）` : '調べられる線が少ない'],
    ['平らな面の割合', percent(r.fill.flat)],
  ]
}

function draw(image: HTMLImageElement, { report: { fill, line, clues }, width, height }: Extract<Answer, { report: unknown }>) {
  const canvas = $<HTMLCanvasElement>('map'), g = canvas.getContext('2d')!
  canvas.width = width
  canvas.height = height
  if (image.naturalWidth) g.drawImage(image, 0, 0, width, height)
  const stripes = document.createElement('canvas'), s = stripes.getContext('2d')!
  stripes.width = stripes.height = CELL
  s.fillStyle = '#e5483b66'
  s.fillRect(0, 0, CELL, CELL)
  s.strokeStyle = '#c0180b'
  s.lineWidth = 2.5
  for (const d of [-CELL, 0, CELL]) { s.beginPath(); s.moveTo(d - 2, CELL + 2); s.lineTo(d + CELL + 2, -2); s.stroke() }
  const paint = ['#ffffffb3', '#2f9e5559', g.createPattern(stripes, 'repeat')!]
  fill.map.forEach((v, i) => { g.fillStyle = paint[v]!; g.fillRect(i % fill.cols * CELL, Math.floor(i / fill.cols) * CELL, CELL, CELL) })
  g.fillStyle = paint[0]! // 区画に満たない右と下の端
  g.fillRect(fill.cols * CELL, 0, width, height)
  g.fillRect(0, fill.rows * CELL, fill.cols * CELL, height)
  g.strokeStyle = '#c76a00'
  g.lineWidth = Math.max(2, width / 500)
  line?.map.forEach((v, i) => { if (v === 2) g.strokeRect(i % line.cols * LINE_CELL + 3, Math.floor(i / line.cols) * LINE_CELL + 3, LINE_CELL - 6, LINE_CELL - 6) })
  g.strokeStyle = '#1f5fae'
  g.lineWidth = Math.max(4, width / 200)
  for (const { where: w } of clues) if (w) g.strokeRect(w.x, w.y, w.width, w.height)
}

/** 手がかりの文。画像の一部で見つかったものは、写真かどうかなどを一目で確かめられるように、その範囲も見せる */
function clue(image: HTMLImageElement, width: number, { text, where: w }: Clue) {
  const item = element('li', text)
  if (!w || !image.naturalWidth) return item
  const canvas = document.createElement('canvas'), k = Math.min(1, 480 / Math.max(w.width, w.height)), q = image.naturalWidth / width
  canvas.width = Math.round(w.width * k)
  canvas.height = Math.round(w.height * k)
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', '手がかりのある範囲')
  canvas.getContext('2d')!.drawImage(image, w.x * q, w.y * q, w.width * q, w.height * q, 0, 0, canvas.width, canvas.height)
  item.append(canvas)
  return item
}

async function check(file: File) {
  const id = ++turn
  current = file
  $('result').hidden = true
  say('調べています…', 'busy')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const answer = await ask({ id, bytes, name: file.name, flat: $<HTMLInputElement>('flat').checked }, [bytes.buffer])
  if (id !== turn) return
  if ('error' in answer) return say(ERRORS[answer.error], 'failed')

  const image = $<HTMLImageElement>('original')
  URL.revokeObjectURL(image.src)
  image.src = URL.createObjectURL(file)
  await image.decode().catch(() => {})
  if (id !== turn) return
  const { verdict, clues } = answer.report, [title, text] = VERDICTS[verdict]
  $('verdict').className = verdict
  $('verdict').replaceChildren(element('h2', title), element('p', text))
  if (verdict === 'unknown') {
    const guide = element('p', 'Google や OpenAI の透かしは、公式の検出器で調べられます。そこに入れた画像は、Google に送られます: ')
    guide.append(Object.assign(document.createElement('a'), { href: 'https://synthid.com', rel: 'noreferrer', textContent: 'SynthID Detector' }))
    $('verdict').append(guide)
  }
  $('clues').replaceChildren(...clues.map(c => clue(image, answer.width, c)))
  $('legend').replaceChildren(...Object.entries(VERDICTS).map(([key, [name, , guide]]) => {
    const now = key === verdict, line = row(now ? `${name}（今の結果）` : name, guide)
    line.className = key
    line.setAttribute('aria-current', String(now))
    return line
  }))
  $('details').replaceChildren(...details(answer).map(v => row(...v)))
  draw(image, answer)
  $('result').hidden = false
  say('', 'done')
}

const input = $<HTMLInputElement>('file'), take = (files?: FileList) => { if (files?.[0]) void check(files[0]) }
input.onchange = () => { take(input.files!); input.value = '' }
$('flat').onchange = () => { if (current) void check(current) }
document.addEventListener('paste', e => take(e.clipboardData?.files))
document.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('over') })
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('over') })
document.addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('over'); take(e.dataTransfer?.files) })
