# 試験に使う画像の出どころ

npm のパッケージには入れていません。

## 生成 AI の画像

| ファイル | 出どころ | 条件 | 変えたこと |
|---|---|---|---|
| `google/nb.jpg` | [ash12321/nano-banana-pro-generated-1k](https://huggingface.co/datasets/ash12321/nano-banana-pro-generated-1k) の `image_0120.png` | MIT | JPEG にした |
| `google/nb3.jpg` | [winrisef/gpt-generated-image-collection](https://huggingface.co/datasets/winrisef/gpt-generated-image-collection) の `images/Gemini/banana3-3/banana3-280.webp` | MIT | JPEG にした |
| `openai/1008x1792.jpg` | [Goku-OpenLab/gpt-image-2-prompts-datasets](https://huggingface.co/datasets/Goku-OpenLab/gpt-image-2-prompts-datasets) の `GI2_19879` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | JPEG にした |
| `openai/1536x1024.webp` | [winrisef/gpt-generated-image-collection](https://huggingface.co/datasets/winrisef/gpt-generated-image-collection) の `images/GPT/batches/batch-0011/2121.png` | MIT | 品質 75 の WebP にした |
| `openai/flat.jpg` | [winrisef/gpt-generated-image-collection](https://huggingface.co/datasets/winrisef/gpt-generated-image-collection) の `images/GPT/batches/batch-0074/14669.png` | MIT | 品質 75 の WebP にした後、品質 85 の JPEG にした |
| `c2pa/google.png` | [ash12321/nano-banana-pro-generated-1k](https://huggingface.co/datasets/ash12321/nano-banana-pro-generated-1k) の `image_0144.png` | MIT | なし。Google の署名がそのまま入っている |

## 表

- `pairs.parquet`: 表から画像を取り出す部品（`tools/parquet.ts`）の試験のために、プログラムで作ったもの。画像の代わりに短い文字を入れてある。

## C2PA の署名の見本

- `c2pa/test-cert.jpg`: [contentauth/c2pa-rs](https://github.com/contentauth/c2pa-rs) の `sdk/tests/fixtures/C.jpg`。MIT か Apache License 2.0。変えていない。
- `c2pa/identity.png`、`c2pa/ingredient-changed.png`: プログラムで描いた絵に、この試験のために作った証明書で署名したもの。実在する会社の証明書ではない。このリポジトリと同じ MIT。

## 人の絵

`human/` は、[Openclipart](https://openclipart.org/) の絵（CC0 1.0）を [nyuuzyou/openclipart](https://huggingface.co/datasets/nyuuzyou/openclipart) の `openclipart_03.jsonl.zst` から取り、SVG を 1024×1024 に描いて WebP にしたもの。かっこの中は公開された日。どれも、画像を作る生成 AI が広まる前のもの。

- `00.webp`: Catholic Nun Silhouette Profile（2011-09-05）
- `03.webp`: cat horn（2015-07-09）
- `04.webp`: cat+ice-cream 2（2015-07-11）
- `07.webp`: cat+ice-cream profile 2（2015-07-21）
- `09.webp`: Cat Icon（2018-10-19）
- `11.webp`: cat icons（2006-10-06）
- `12.webp`: Caticorn (Animation)（2015-07-19）
- `14.webp`: cat illustration（2008-11-22）
- `15.webp`: Cat In A Bag（2015-04-14）
- `16.webp`: Cat In A Cup By Claudette Gallant Line Art（2021-06-15）
- `18.webp`: Cat in Frame（2015-10-09）
- `19.webp`: Cat in jar（2021-05-05）
- `21.webp`: Cat Instructor（2018-05-25）
- `23.webp`: Cat in the litter box（2015-04-25）
- `24.webp`: catipiller（2010-03-06）
- `25.webp`: Catkin 2（2016-10-10）
- `26.webp`: Catkin（2009-03-22）
- `27.webp`: Catkin（2016-09-09）
- `30.webp`: Cat Line Art（2010-08-01）
- `31.webp`: Cat Lineart（2015-06-23）
- `32.webp`: Cat linedrawing（2011-01-13）
- `33.webp`: Cat looking at an open book（2020-05-26）
- `34.webp`: Cat maze（2015-08-10）
- `36.webp`: Cat music（2021-11-16）
- `37.webp`: catnicorn 2（2015-07-09）
- `38.webp`: catnicorn 2 - fixed（2015-07-09）
- `40.webp`: Catoblepas（2006-11-05）
- `42.webp`: Cat on a Mat（2014-06-24）
- `43.webp`: Cat on a skate board（2020-07-24）
- `44.webp`: Cat on a Wall - Night（2020-05-11）
- `50.webp`: cat on the roof（2010-05-04）
- `51.webp`: Cato the Younger（2016-12-02）
- `52.webp`: cat painting wall（2013-08-02）
- `53.webp`: Cat peeking（2017-02-24）
- `54.webp`: Cat photographer（2018-02-10）
- `55.webp`: Cat Planet（2014-12-11）
- `56.webp`: Cat playing with ball（2020-05-10）
- `57.webp`: Cat Playing With Ball Of Yarn Silhouette（2016-08-06）
- `58.webp`: cat playing with toy（2021-04-27）
- `59.webp`: Cat Pose Center（2015-06-08）
