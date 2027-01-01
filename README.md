# tegakari

画像に、生成 AI で作られた手がかりがないかを調べる TypeScript のライブラリとコマンドです。学習モデルを使わず、画像をどこにも送りません（[OpenAI の公式の検証に聞く](#openai-の公式の検証に聞く)ことを、自分で選んだときだけは別です）。Bun、Node、ブラウザで動きます。

*Looks for clues that an image was made with generative AI: metadata, C2PA signatures, open watermarks, faint patterns shared by images from Google and OpenAI, a 16-pixel repeating habit found in many Grok images, uneven flat colors, and uneven line darkness. No model, and images never leave your machine unless you choose to ask OpenAI's official verification API. It returns reasons and locations, not a verdict of proof. Messages are in Japanese; `clue.kind` and `clue.strength` are stable identifiers.*

**断定には使えません。** どこを見るべきかを示すためのもので、AI で作ったかどうかは人が決めてください。人の作品も疑うことがあり、手がかりがないことは、AI を使っていない証明になりません。

## 使い方

入れずに試すなら、[試用ページ](https://ikenokazuki.github.io/tegakari/)に画像を入れてください。画像はブラウザの中だけで調べます。

### コマンド

```sh
bunx --bun tegakari 画像.png           # Bun なら、ほかに何も要らない
npm install tegakari sharp             # Node では、画像を開くために sharp（0.34 以上）が要る
npx tegakari 画像.png                  # --json で JSON、--flat で平らな絵向け
npm install @contentauth/c2pa-wasm     # 入れておくと、C2PA の署名も確かめる
```

終了コードは、手がかりなしか判定不能なら 0、手がかりありなら 1、読めない画像か、OpenAI に聞けなかった画像があれば 2 です。

### ライブラリ

```ts
import { inspect } from 'tegakari'
import { decode } from 'tegakari/decode' // JPEG、PNG、WebP を画素に直す。Node では sharp が要る

const { pixels, original } = await decode(bytes)
const report = await inspect(bytes, pixels, { original, name: 'ファイル名.png' })

report.verdict // 'evidence' | 'strong' | 'check' | 'none' | 'unknown'
report.clues   // [{ kind: 'pattern', strength: 'strong', text: '理由', where: 範囲か null }]
```

- 自分で画像を開くなら、`decode` の代わりに `{ data, width, height }` を渡します。`data` は 1 画素 4 バイト（赤、緑、青、不透明度）で、`canvas` の `getImageData` の結果をそのまま渡せます。
- 手がかりのない画像では、1 枚に数秒かかります。ブラウザでは Worker の中で呼んでください。
- サーバーで使うなら、1 枚ずつ順に調べ、メモリーは 1 GB を割り当ててください。Node では、手がかりのない画像で 400 MB ほど使います。Cloud Functions（Firebase を含む）の既定の 256 MB では足りません。
- `import` でも `require()` でも読み込めます。`require()` には Node 22.12 以上が要ります。
- `kind` は、効かなくなった手がかりを外したり、新しいものを足したりすると変わります。知らない `kind` は、`strength` と `text` で扱ってください。
- 手がかりが画像の一部で見つかったときは、`clue.where` にその範囲（`x`、`y`、`width`、`height`）が入ります。人が作った絵の中の写真も疑うことがあるので、その範囲を見せて、人が確かめられるようにしてください。
- 塗りと線の細かい地図は、`report.fill.map` と `report.line.map` にあります。
- 範囲と地図の位置は、渡した画素の座標です。長い辺が 2,048 画素を超える画素を渡したときだけ、2,048 画素に縮めた画像の座標になります。`decode` で開いた画素は、いつも 2,048 画素以下です。コマンドは、縮める前の画像での座標を出します。

C2PA の署名は、`@contentauth/c2pa-wasm` を入れて別に確かめ、結果を渡します。

```ts
import { createReader } from 'tegakari/c2pa'

const read = await createReader(wasm) // @contentauth/c2pa-wasm/c2pa.wasm の中身
const signature = await read(bytes)   // { state: 'trusted', ai: 'self', issuer, time } か null
const report = await inspect(bytes, pixels, { original, signature })
```

### 更新せずに、最新の型を使う

模様の型は、生成 AI が変わると古くなります。`latestTemplates` を使うと、`tegakari` の版を上げなくても、公開中の最新の型で調べます。

```ts
import { inspect, latestTemplates } from 'tegakari'

const report = await inspect(bytes, pixels, { original, templates: await latestTemplates() })
```

- 画像のたびに呼んでかまいません。確かめに行くのは 1 日 1 回で、型が変わっていなければ 5 KB ほど、変わっていれば 1.6 MB ほどを受け取ります。
- 受け取るだけで、画像も使い方も送りません。この関数を呼ばなければ、通信はしません。
- 取ってこられないか、中身が壊れていれば、直前の型か内蔵の型で続け、1 時間後にまた確かめます。例外は投げません。失敗を知りたいときは `onError` を渡します。
- 通信先は GitHub Pages です。社内のサーバーに写しを置くなら、`url` に `templates.json` の場所を渡します。`.bin` のファイルも同じ場所に置きます。
- 替わるのは、模様の型と、Grok の升目の癖の型だけです。C2PA の発行元のリスト、境目、調べ方が変わったときは、`tegakari` の更新が要ります。
- 型が替わると、同じ画像でも結果が変わることがあります。結果を固定したいときは使わないでください。

### OpenAI の公式の検証に聞く

模様が消えた画像でも、OpenAI の公式の検証なら、透かし（SynthID）や C2PA の記録を見つけることがあります。`askOpenAI` は、OpenAI の [Content Provenance API](https://developers.openai.com/api/docs/guides/content-provenance) に画像を送って、答えを手がかりの形で返します。OpenAI の API 鍵が要ります。

```ts
import { askOpenAI } from 'tegakari'

if (report.verdict !== 'evidence') {
  const clue = await askOpenAI(bytes, { apiKey }) // 見つかれば { kind: 'official', strength: 'evidence', text, where: null }、なければ null
}
```

コマンドでは、環境変数 `OPENAI_API_KEY` に鍵を入れて `--openai` を付けると、証拠の見つからなかった画像だけを送ります。

- **画像ファイルを、そのまま OpenAI に送ります。** ファイルの中の記録（撮影した場所など）も届きます。ファイル名は送りません。預かった画像や未公開の画像は、送ってよいかを確かめてから使ってください。
- `askOpenAI` を呼ぶか、`--openai` を付けない限り、画像は送りません。`inspect` も送りません。
- 分かるのは、OpenAI の画像だけです。`null` は、AI を使っていない証明になりません。ほかの会社の AI で作った画像、古いモデルの画像、印の消えた画像では見つかりません。
- 鍵が違う、回数の上限を超えた、通信できないなどで聞けなかったときは、例外を投げます。見つからなかったときの `null` とは分けて扱ってください。
- 鍵は、ブラウザに渡すと見た人が使えてしまいます。サーバーで呼んでください。
- 料金、回数の上限、送った画像の扱いは、OpenAI の文書で確かめてください。

### 平らな塗りの絵だと分かっているとき

塗りと線の検査は、平らな塗りの絵でしか意味を持ちません。何も指定しなければ、同じ色の面が多い絵にだけ使い、強さは「要確認」までにします。調べるものがロゴやアニメ塗りの絵だと分かっているなら、`flat: true`（コマンドでは `--flat`）で、必ず使うようにできます。強さは「強い疑い」まで上がります。ただし、同じ色の面が少ない絵では、塗りと線の両方がばらついたときだけです。

面の色が決まっている絵なら、`palette: { colors: [[255, 204, 0]], threshold: 0.75 }` のように渡すと、その色に近い面だけを別に調べます。`threshold` は、自分の絵で試して決めてください。

## 手がかり

| `kind` | 調べるもの | 強さ |
|---|---|---|
| `record` | ファイルの記録にある AI の表示。IPTC、中国の規格（GB 45438-2025）、Canva、Samsung、Grok、Stable Diffusion 系の設定値 | 証拠 |
| `signature` | C2PA の署名つきの記録にある、AI の表示 | 証拠 |
| `watermark` | Stable Diffusion、FLUX.2 の公開の透かし | 証拠 |
| `pattern` | Google と OpenAI の画像の全体に入っている、かすかな共通の模様 | 強い疑い |
| `tile` | Grok の画像に多い、16 画素ごとの細かいくり返し | 要確認 |
| `name` | 生成 AI のサービスが付けるファイル名の形 | 強い疑い |
| `fill` | 同じ色に見える面の、細かい色のばらつき | 要確認（`flat` なら強い疑いまで） |
| `line` | 黒い線の、細かい濃さのぶれ | 要確認（`flat` なら強い疑いまで） |
| `part` | 画像の一部に集まった、塗りと線のばらつき | 要確認 |
| `palette` | 渡した色に近い面の、細かい色のばらつき | 要確認 |
| `official` | OpenAI の公式の検証の答え。`askOpenAI` か `--openai` で聞いたときだけ | 証拠 |

**塗りと線**: 人がソフトで塗った面は、離れた場所でも色がまったく同じです。生成 AI の面や線は、同じ色に見えても少しずつずれます。記録や模様が消えていても、絵そのものに残るので調べられます。

**模様**: 同じ会社の画像に共通する、目に見えない模様です。画像を 1024×1024 に引き伸ばし、`data/` にある型と比べます。余白のあるスクリーンショット、デザインに四角く貼られた絵、四辺を切った画像では、元の絵の位置を探してから比べます。左右を反転した絵も調べますが、反転してから切り抜いた絵では見つかりません。Google や OpenAI が説明している透かしと同じものかは、確かめていません。各社の公式の検出器の代わりにはなりません。

**升目の癖**: Grok の画像には、画像の全体に入った共通の模様は見つかりませんでした。代わりに、16 画素ごとに同じ形がくり返す、ごく弱い癖があります。半分ほどの画像でしか見つからず、縮小や保存し直しで消えやすいので、強さは要確認です。縦横比が Grok の画像と同じときは、Grok が出す大きさに引き伸ばして調べます。前のモデルの癖だけは、切り抜いた画像でも探します。

それぞれの調べ方と、その理由は、[検出のしくみ](docs/how-it-works.md)で、画像の作りから順に説明しています。

手がかりを 1 つずつ使うための関数（`readTraces`、`readWatermark`、`findPattern`、`findTile`、`checkFill`、`checkLines`）も、`tegakari` から取り出せます。

## 見つかる割合

公開されているデータ集の新しい画像で測った割合です。Gemini、GPT、Grok の行は、データ集に新しい画像が増えるたびに、毎週の点検で測り直します。Grok の「模様」は、升目の癖が見つかった割合です。ほかの行のデータ集はもう増えないので、測ったのは 1 回だけです。塗りと線は、平らな絵と判定したものの中での割合です。平らな絵の枚数が少ない行は、参考程度に見てください。

<!-- rates -->
| モデル | データ集 | 測った日 | 枚数 | 模様 | 塗り（平らな絵の枚数） | 線（同じ） | どれか 1 つ以上 |
|---|---|---|---:|---:|---:|---:|---:|
| Gemini（データ集では banana3） | [gpt-generated-image-collection](https://huggingface.co/datasets/winrisef/gpt-generated-image-collection) | 2026-12-27 | 40 | 100% | 100%（4 枚） | 75% | 100% |
| GPT（モデル名の記載なし） | [gpt-generated-image-collection](https://huggingface.co/datasets/winrisef/gpt-generated-image-collection) | 2026-12-27 | 40 | 100% | 100%（7 枚） | 29% | 100% |
| Nano Banana Pro | [nano-banana-pro-generated-1k](https://huggingface.co/datasets/ash12321/nano-banana-pro-generated-1k) | 2026-12-27 | 40 | 100% | 100%（13 枚） | 31% | 100% |
| GPT Image 2 | [gpt-image-2-prompts-datasets](https://huggingface.co/datasets/Goku-OpenLab/gpt-image-2-prompts-datasets) | 2026-12-27 | 40 | 85% | 76%（21 枚） | 95% | 98% |
| Grok（データ集にある全モデル） | [text-to-image-human-feedback-benchmark](https://huggingface.co/datasets/Rapidata/text-to-image-human-feedback-benchmark) | 2026-12-28 | 50 | 58% | 85%（13 枚） | 23% | 84% |
<!-- /rates -->

生成 AI の作り方が変われば、どの手がかりも効かなくなることがあります。使う前に、測った日を見てください。2026 年 12 月 28 日までに測った「塗り」は、グラデーションの多い画像を疑わないようにする前の値です。

## 人の作品を疑う割合

加工していない画像を、何も指定せずに調べたとき、手がかりが出た枚数です。2026 年 12 月に測りました。

| 人が作った画像 | 手がかりが出た |
|---|---:|
| 写真 24 枚（Kodak の試験用の画像） | 1 |
| 絵画 90 枚 | 11 |
| クリップアート 60 枚（Openclipart） | 0 |
| 平らな塗りの商用の絵 200 枚（公開していないもの） | 16 |

- 出たのは、どれも塗り、線、一部のばらつきです。商用の絵の 16 枚のうち 9 枚は、一部のばらつきでした。グッズに印刷した絵や、商品と料理の写真が主です。
- 模様は、人の画像 363 枚で 0 枚でした。書類、図解、絵画、写真、クリップアートで測り、WebP で保存し直したものや、切り抜いたものでも 0 枚でした。いちばん高い点は、境目の 9 割近くです。
- 升目の癖は、人の画像 366 枚とほかの生成 AI の画像 848 枚で 0 枚ですが、境目をこの画像で決めたので、ほかの画像では出ることがあります（見積もりでは 1,000 枚に 2 枚ほど）。
- 写真に `flat: true` を付けると、ほとんどが疑われます。平らな塗りの絵にだけ使ってください。
- 筆や鉛筆の質感がある絵、グラデーション、写真を貼った絵は、人が作ったものでも疑われやすくなります。
- 境目は手元の画像を見て決めたので、ほかの画像ではこれより多く疑う可能性があります。

## 限界

- 模様は、JPEG での保存し直し、0.7 倍ほどの縮小、四辺の切り抜きなら、多くの画像で見つかります。切り抜きは、縦と横がそれぞれ元の 4 割ほどまでです。それより小さいと、見つかりにくくなります。0.5 倍より小さく縮めた画像、回転した画像では見つかりません。切り抜いてから大きさを変えた画像も苦手です。
- 模様は、WebP での強い圧縮に弱くなります。ChatGPT の画像を品質 75 の WebP にすると、いろいろな絵では 120 枚のうち 114 枚、平らな絵では 160 枚のうち 107 枚で見つかりました。WebP にした後、さらに JPEG にすると、110 枚と 95 枚に減ります。SNS やニュースのサイトは画像を WebP に直すことがあるので、できるだけ元のファイルを調べてください。
- 白い紙に文字だけの画像は、判定不能になりやすい画像です。塗りの検査は白を数えず、線の検査は細い文字では測れません。白い面の模様も、強い圧縮で消えます。記録も残っていなければ、各社の公式の検出器で調べ（OpenAI なら `askOpenAI` で聞けます）、文字の形が崩れていないかを目で確かめてください。
- デザインの中の絵は、四角く貼られていれば、範囲を探して模様を調べます。人が作ったデザインに、6 割の大きさで貼って確かめたところ、Google の画像は 16 枚のうち 13 枚、OpenAI の画像は 16 枚のうち 7 枚で模様が見つかりました。背景を消して置いた絵、四辺のほとんどが別の絵で隠れた絵、（長い辺を 2,048 画素に縮めた後の）短い辺が 300 画素より小さい絵では、模様は見つかりません。塗りと線の手がかり（`part`）が頼りです。
- 模様を調べられるのは Google と OpenAI だけです。Grok は升目の癖で調べますが、見つからない画像が半分ほどあります。スクリーンショットの中の絵と、縦横比を変えた画像では見つかりません。切り抜いた画像で見つかるのは、前のモデル（Grok Imagine Image）の画像を、大きさを変えずに切り抜き、PNG のまま保存したものだけです。300 枚で試すと 58% で見つかりましたが、JPEG や WebP で保存し直すと 3% でした。新しい Grok が 1024×1024 で出した画像は、今の型では見つかりません。加工していないファイルなら記録が、平らな絵なら塗りが、別の手がかりになります。OpenAI は、2026 年 4 月 25 日より前の画像には模様がありません。
- ChatGPT の新しい画像でも、模様が見つからないことがあります。C2PA の署名も消えていると、塗りと線しか手がかりが残りません。
- 記録と署名は、保存し直したり、SNS に載せたりすると消えます。公開の透かしは、JPEG で保存し直すと消えます。
- C2PA は、カメラや普通の編集ソフトも付けます。署名があるだけでは、AI の手がかりにしません。
- 塗りと線は、生成した後に色を整理したり、線を引き直したりすると見つからなくなります。
- 既存の絵を ChatGPT、Gemini、Grok に描き直させた画像では、まとまった数を試していません。
- 圧縮された PNG の文字列（`zTXt`、圧縮した `iTXt`）は読みません。

## 更新のしかた

模様の型、C2PA の発行元のリスト、上の表は、GitHub Actions が毎週点検します。型が古くなったら作り直し、人の絵で誤りが出ないことを確かめてから、取り込みの依頼を作ります。取り込むかどうかは人が決めます。取り込むと、新しい版が npm に出て、`latestTemplates` で受け取る型も新しくなります。詳しくは [CONTRIBUTING.md](CONTRIBUTING.md) を見てください。

個人が、できる範囲で続けているものです。返事や修正の約束はありません。1.0 になるまでは、版が上がったときに使い方が変わることがあります。

## ライセンス

MIT。`readWatermark` は、[invisible-watermark](https://github.com/ShieldMnt/invisible-watermark)（MIT）の読み取りの処理を、Python から TypeScript に書き直したものです。元の著作権の表示と、模様の型や C2PA の発行元のリストの出どころは [NOTICE](NOTICE) にあります。
