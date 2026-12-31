# 運用メモ

## 構成

```
Mac mini（ホスト）
├─ キーチェーン（service: kaidoki）… CLAUDE_CODE_OAUTH_TOKEN、OPENROUTER_API_KEY（任意。モデルの比較だけ）
├─ local/（gitignore）
│   ├─ stores/   … 店のアダプタ（docs/stores.md）
│   └─ r2.json   … R2 キー（kaidoki-data のオブジェクトだけ。chmod 600）
├─ LaunchAgent com.kaidoki.up … ログイン時に `mise run up` を1回実行するだけ
└─ colima プロファイル kaidoki（専用 VM。他プロジェクトの VM とは別）
   ├─ scheduler     常駐。supercronic で 0:05 と 6:00〜22:00 の毎時に scripts/pipeline.sh
   ├─ egress-proxy  常駐。claude コンテナの通信を api.anthropic.com だけに絞る
   ├─ fetcher       ジョブ。チラシ取得・検証・データ整形（外部通信あり、秘密情報なし）
   ├─ claude        ジョブ。チラシの読み取り・好み判定（Read ツールのみ、internal 網のみ）
   └─ uploader      ジョブ。site-data.json を R2（kaidoki-data）に置く（R2 キーだけ持つ）

Cloudflare R2: kaidoki-data/site-data.json
   ▲ Mac mini が置く        │ GitHub Actions が取りに来る（0:20 と 6:20〜22:20 の毎時）
                            ▼
GitHub Actions（deploy.yml）… Astro でビルド → wrangler deploy → https://kaidoki.rikiyaota.kyoto
```

サイトのビルドとデプロイ、Cloudflare の設定は [infra.md](infra.md)。
AI のモデルと費用の比較は [compare.md](compare.md)。

## Mac mini の準備（初回）

1. このリポジトリを clone して `mise install`、`pnpm install`
2. 店のアダプタを `local/stores/` に置く（[stores.md](stores.md)）。置いたら `pnpm test:local` と
   `node src/cli.ts discover` で、チラシが見つかることを確かめる
3. R2 キーを作って `local/r2.json` に置く（下の「R2 キー」）
4. `mise run secrets:set`（Claude のトークン。`claude setup-token` で発行）
5. `mise run up` → `mise run pipeline` → `mise run install-autostart`

### R2 キー

Mac mini から `kaidoki-data` に `site-data.json` を置くためのキー。期限なしで作る（漏れても、このバケットの中身を書き換えられるだけ）。

1. Cloudflare ダッシュボード › R2 › API トークンを管理 › **アカウント API トークンを作成**
   - 権限: **オブジェクトの読み取りと書き込み**
   - 対象: **特定のバケットのみ › `kaidoki-data`**
   - TTL: 無期限
2. 表示された「アクセスキー ID」と「シークレットアクセスキー」を、次の形で `local/r2.json` に保存する

   ```json
   {
     "account_id": "<Cloudflare のアカウント ID>",
     "access_key_id": "<アクセスキー ID>",
     "secret_access_key": "<シークレットアクセスキー>",
     "bucket": "kaidoki-data"
   }
   ```

3. `chmod 600 local/r2.json`（`mise run up` でも毎回 600 に直す）

`local/` は gitignore されている。Docker イメージにも入らない（`.dockerignore` の `local/*.json`）。

## よく使うコマンド

| コマンド                                             | 内容                                                                       |
| ---------------------------------------------------- | -------------------------------------------------------------------------- |
| `mise run up`                                        | VM 起動（停止中なら）→ イメージ更新 → 常駐コンテナ起動。何度実行しても安全 |
| `mise run down`                                      | コンテナ停止（VM は残す）。`mise run down -- --vm` で VM も停止            |
| `mise run status`                                    | VM・コンテナの状態と最近のログ                                             |
| `mise run pipeline`                                  | パイプラインを今すぐ1回実行                                                |
| `mise run secrets:set`                               | Claude のトークンの登録・更新                                              |
| `mise run install-autostart` / `uninstall-autostart` | ログイン時の自動起動                                                       |

コードや `compose.yaml`、`local/stores/` を変えたら `mise run up` でイメージを作り直す。
トークンを更新したときも `mise run up`（コンテナを作り直して新しい値を渡す）。

## Mac mini の設定

- システム設定 › エネルギー：「ディスプレイがオフのときに自動でスリープさせない」をオン、「停電後に自動的に起動」をオン
- LaunchAgent はログイン後に動くので、再起動後に自動で復帰させたいなら自動ログインを有効にする

## パイプラインの流れ

1. **fetch** — 店ごとのページを見て、未取得のチラシ画像だけ `data/raw/<店>/<flyer_id>/` に保存（大きい画像はタイルも作る）。新規がなければ Claude は呼ばない
2. **extract** — 未抽出のチラシごとに `claude -p`（JSON スキーマ指定）で全商品・イベントを抽出 → 検証して `data/extracted/`
3. **match** — 今日から7日分の商品（国産ルール通過済み）と `preferences.md` で `claude -p` → `data/recommendations/`。入力が前回と同じならスキップ
4. **site-data** — `data/site/site-data.json`
5. **upload** — `site-data.json` を R2 の `kaidoki-data` に置く。サイトへの反映は、次の GitHub Actions の定期実行（約20〜30分後）

失敗したチラシは `data/extracted/` に入らないので、次回の実行で自動的に再試行される。

## トラブル対応

- **ログ**: `logs/<日付>.log`。LaunchAgent のログは `logs/launchd.log`。デプロイのログは GitHub の Actions › deploy
- **サイトに「最新のチラシを読み込めませんでした」**: お店のページ構造が変わった可能性。
  `docker-compose run --rm fetcher node src/cli.ts discover <店>` で確認し、`local/stores/<店>.ts` を直す（[stores.md](stores.md)）
- **サイトが更新されない**: `logs/` で upload が成功しているか、GitHub の Actions › deploy が動いているかを見る。
  公開リポジトリの定期実行は、リポジトリに60日間動きがないと GitHub が止める。止まったら Actions の画面から有効にし直す
- **upload が 401/403 になる**: `local/r2.json` の値と、R2 キーの対象バケット（`kaidoki-data`）を確認する
- **抽出をやり直したい**: `data/extracted/<店>/<flyer_id>.json` を消して `mise run pipeline`
- **好み判定をやり直したい**: `docker-compose run --rm fetcher node src/cli.ts prepare-match --force` の後に `mise run pipeline`
  （または `data/recommendations/latest.json` を消す）
- **チラシを取り直したい**: `data/state/sources.json` から該当の flyer_id を消す
- **「kaidoki VM の中から … が見えません」・`scripts/pipeline.sh` が見つからない**: VM の起動後に、リポジトリを消して同じパスに
  clone し直すと起きる（VM の共有は、起動したときのディレクトリに結び付いている）。`mise run down -- --vm && mise run up` で VM を起動し直す
- **claude コンテナが API に繋がらない**: `docker logs kaidoki-egress-proxy-1`、許可リストは `docker/egress-proxy/allowlist.txt`

## UI の確認（開発用）

架空の店（`examples/stores/`）のサンプルデータで確認できる。`local/` は要らない。

```sh
KAIDOKI_DATA=/tmp/kaidoki-sample node src/dev/make-sample.ts [--stale] [--closed]
KAIDOKI_DATA=/tmp/kaidoki-sample pnpm exec astro dev --root site
# http://localhost:4321/?date=2026-11-22 で表示日を指定できる
```
