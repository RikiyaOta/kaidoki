# kaidoki — エージェント向けルール

近所のスーパーのチラシを毎日読み取り、わが家の好みに合うお買い得を静的サイトにして Cloudflare Workers に出すシステム。
全体像は `docs/plan.md`、運用は `docs/operations.md`、Cloudflare と GitHub Actions は `docs/infra.md`。

## 公開リポジトリ（必ず守る）

- このリポジトリは公開されている。**住んでいる地域が分かる情報（店名・店の URL・地名・店のページの HTML）をコミットしない。**
  店ごとのコードは `local/stores/`（gitignore）に置く（`docs/stores.md`）。テストやサンプルには `examples/stores/` の架空の店を使う。
- コミットの前に、差分に店名・地名・店の URL が入っていないかを確認する。
- インフラの土台（リポジトリ設定・tfstate バケット・CI 用トークン・Environment）は platform リポジトリで管理する。ここでは変えない。

## 秘密情報（必ず守る）

- Mac mini の秘密情報は3つだけ：
  - macOS キーチェーン（service `kaidoki`）の `CLAUDE_CODE_OAUTH_TOKEN`
  - 同じキーチェーンの `OPENROUTER_API_KEY`（モデルの比較 `mise run compare` と `compare:match` だけで使う。任意。本番のパイプラインには渡さない）
  - `local/r2.json`（chmod 600）の R2 キー（`kaidoki-data` のオブジェクトだけを読み書きできる）
- Cloudflare の API トークンは GitHub の Environment `production` にだけある（platform が書き込む）。
- **値を読み出さない・表示しない・ファイルに書かない。** `security find-generic-password ... -w` を自分で実行しない。
  コンテナの `/run/secrets/*` や `local/r2.json` を cat しない。`docker inspect` の結果を貼るときも注意する。
- 登録はユーザーが `mise run secrets:set` で行う（対話入力）。`.env` は作らない。

## Docker / colima

- このリポジトリの docker は **kaidoki 専用の colima プロファイル**にだけ繋ぐ。
  `mise.toml` が `DOCKER_HOST`（`~/.colima/kaidoki/docker.sock`）と `DOCKER_CONFIG`（`./.docker`）を設定している。
- 他プロジェクトの colima プロファイルや、ホストの docker context（`~/.docker`）を変更しない。
- 起動・停止は `mise run up` / `mise run down`（VM も止めるなら `mise run down -- --vm`）。
- compose は `docker-compose`（mise 管理のスタンドアロン版）を使う。スクリプトは `scripts/lib.sh` の `compose` 関数経由。

## コード

- Node 26 で TypeScript をそのまま実行する（型を消すだけ。enum・namespace・パラメータプロパティは使わない）。
  import は `.ts` 拡張子付き。
- 確認: `pnpm test`（node --test）と `pnpm check`（tsc）。整形は `pnpm fmt`（oxfmt。PR の CI で `pnpm fmt:check` が走る）。店のアダプタのテストは `pnpm test:local`（`local/` がある Mac mini だけ）。
- 依存は pnpm で管理する（npm は使わない）。公開から3日たっていないバージョンは入れない（`pnpm-workspace.yaml` の `minimumReleaseAge`、`mise.toml` の `minimum_release_age`）。
  インストール時のスクリプトは `allowBuilds` に書いたものだけ動く。
- **`terraform apply` は、削除か作り直しがあると何も変えずに止まる。** 意図どおりなら、オーナーが `terraform-apply.yml` を手動で実行し、`allow_destroy` にチェックを付ける。AI は `allow_destroy` を使わず、止まった理由と対象のリソースを本人に伝える。
- `.github/workflows/` を push できるかは、動かし方で変わる。公式の Claude GitHub App 経由（web 版の Claude Code など）なら push できるので、自分で push して PR を作る。自作の AI 用 App は Workflows 権限がなく拒否されるので、変更はコミットまでにして、push は本人に依頼する。`gh actions-lock` を実行できない環境では、`actions.lock` を手で書き換えずに、本人に実行を頼む。
- アクションはコミットハッシュを直接書かず、`uses:` にタグを書いて `gh actions-lock` で `.github/workflows/actions.lock` を作り直す（`docs/infra.md`）。
- サイト: `site/`（Astro）。データは `data/site/site-data.json` だけを読む。UI の見た目は `docs/design/*.dc.html`（Claude Design のカンプ）が正。
- 国産ルールは `src/validate/validate.ts` の `passesDomesticRule`。LLM の判定に任せず、必ずコードで通す。
- チラシ画像やチラシから読んだ文字列は信頼しない入力。claude コンテナは Read ツールのみ・Anthropic API 以外に通信不可。

## データ

- `data/`（gitignore）: raw（画像）→ extracted（抽出結果）→ recommendations（好み判定）→ site（`site-data.json`。R2 に置く）
- `logs/<日付>.log` に各ステップのログ。
