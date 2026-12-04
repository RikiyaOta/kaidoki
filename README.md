# kaidoki

近所のスーパーのチラシを毎日読み取り、わが家の好みに合うお買い得をまとめた非公開サイトを作るシステム。

- チラシの取得と読み取りは、自宅の Mac mini の **kaidoki 専用 colima VM** の中で、docker compose で動く
- 0:05 と、6:00〜22:00 の毎時にVM 内の scheduler がチラシを確認し、新しいチラシだけ `claude -p` で読み取る
- 好み（`preferences.md`）に合う商品を選び、サイト用のデータ（`site-data.json`）を Cloudflare R2 に置く
- GitHub Actions がそのデータでサイトをビルドし、Cloudflare Workers にデプロイする（https://kaidoki.rikiyaota.kyoto 、Cloudflare Access でオーナーだけ閲覧可）

## 店の情報は公開しない

このリポジトリは公開している。住んでいる地域が分からないよう、**店ごとのコード（チラシページの読み方・店名・URL）は `local/stores/` に置き、Git では管理しない**。
公開しているコードは汎用で、`examples/stores/` に架空の店のサンプルがある。詳しくは [docs/stores.md](docs/stores.md)。

## はじめに（Mac mini）

```sh
mise install                  # colima / docker CLI / compose / node を入れる
pnpm install
# local/stores/ に店のアダプタを置く（docs/stores.md）
# local/r2.json に R2 の認証情報を置く（docs/operations.md）
mise run secrets:set          # Claude のトークンをキーチェーンに登録
mise run up                   # VM を起動し、常駐コンテナを立ち上げる
mise run pipeline             # 手動で1回実行
mise run install-autostart    # ログイン時に自動で up する
```

## 好みを変える

`preferences.md` を編集するだけ。次回の実行から反映される（`mise run pipeline` ですぐ反映）。

## 詳しく

- 運用・トラブル対応: [docs/operations.md](docs/operations.md)
- 店のアダプタ: [docs/stores.md](docs/stores.md)
- Cloudflare（R2・Access・独自ドメイン）と GitHub Actions: [docs/infra.md](docs/infra.md)
- 設計: [docs/plan.md](docs/plan.md)
- デザイン（Claude Design のカンプ。店名は架空のものに置き換えている）: `docs/design/`
