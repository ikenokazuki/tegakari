# C2PA の発行元のリスト

署名の発行元が、名乗っているとおりの会社かを確かめるために使う。中身は変えていない。`bun tools/trust.ts` で、`../trust.js` にまとめる。

| ファイル | 中身 | 取得元 | ライセンス |
|---|---|---|---|
| `c2pa.pem` | 公式の発行元リスト | [conformance-public](https://github.com/c2pa-org/conformance-public) の `trust-list/C2PA-TRUST-LIST.pem` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)、C2PA |
| `c2pa-tsa.pem` | 公式の時刻認証局のリスト | 同じ場所の `C2PA-TSA-TRUST-LIST.pem` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)、C2PA |
| `interim.pem` | 公式リストができる前の暫定リスト。もう更新されない | [verify-site](https://github.com/contentauth/verify-site) の `static/trust/anchors.pem` | Apache 2.0、Adobe |

公式の 2 つは、毎週の点検（`tools/watch.ts`）で取り直す。まとめたものは、試用ページと同じ場所（`data/v1/trust.json`）にも置き、`latestTrust` が取りに来る。
「証明書の期限が切れた」は、取り直しても直らない。署名した時刻を証明した会社が公式リストにない画像は、証明書の期限が過ぎると確かめられなくなる。
