# Cloudflare と GitHub Actions

サイトは https://kaidoki.rikiyaota.kyoto 。Cloudflare Access で、オーナーだけが見られる。

## 何をどこで管理しているか

| 何を                                                                                                    | どこで                                                         | いつ                                                                      |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------- |
| リポジトリ設定・ブランチ保護・Environment `production`・tfstate 用バケット `kaidoki-tfstate`・CI 用の鍵 | platform リポジトリ（`kaidoki_github` / `kaidoki_cloudflare`） | platform の PR                                                            |
| Access で許可するメールアドレス（共有ポリシー「オーナーのみ」）                                         | platform リポジトリ（`access.tf`）                             | platform の PR                                                            |
| サイト用データのバケット `kaidoki-data`、Access アプリケーション、独自ドメイン                          | このリポジトリの `infra/terraform/`                            | PR で `/plan` → main にマージで apply                                     |
| Worker 本体（静的ファイル＝サイトの中身）                                                               | `wrangler.jsonc`、`.github/workflows/deploy.yml`               | 毎時の定期実行（0:20、6:20〜22:20）と、サイトのコードを main に入れたとき |
| `site-data.json`（サイトのデータ）                                                                      | Mac mini のパイプライン（`uploader`）                          | 0:05、6:00〜22:00 の毎時                                                  |

- Terraform は Worker 本体に触らない。wrangler は独自ドメインに触らない（`wrangler.jsonc` に routes を書かない）
- `workers.dev` の URL とプレビュー URL は無効（`workers_dev: false`、`preview_urls: false`）。Access で守られていない入口を作らないため
- メールアドレスはこのリポジトリに書かない。Access アプリケーションは platform の共有ポリシーを ID で参照する

## 鍵

platform が Environment `production`（使えるブランチは main だけ）に書き込む。このリポジトリでは手で登録しない。

| 種類     | 名前                                                        | 中身                                                                                                                                                               |
| -------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Secret   | `TERRAFORM_CLOUDFLARE_API_TOKEN`                            | kaidoki-terraform トークン（Access: Apps Write、Workers Scripts Write、Workers R2 Storage Write、`rikiyaota.kyoto` の Zone Read・DNS Write・Workers Routes Write） |
| Secret   | `TFSTATE_R2_ACCESS_KEY_ID` / `TFSTATE_R2_SECRET_ACCESS_KEY` | `kaidoki-tfstate` だけを読み書きできる R2 キー                                                                                                                     |
| Secret   | `DEPLOY_CLOUDFLARE_API_TOKEN`                               | kaidoki-deploy トークン（Workers Scripts Write だけ）。`deploy.yml` の `wrangler deploy` だけで使う                                                                |
| Secret   | `DEPLOY_R2_ACCESS_KEY_ID` / `DEPLOY_R2_SECRET_ACCESS_KEY`   | `kaidoki-data` を読むだけの R2 キー。`deploy.yml` が `site-data.json` を取るときだけ使う                                                                           |
| Variable | `CLOUDFLARE_ACCOUNT_ID`                                     | アカウント ID                                                                                                                                                      |
| Variable | `ACCESS_OWNER_POLICY_ID`                                    | 共有の Access ポリシー「オーナーのみ」の ID                                                                                                                        |

- Secret の名前は platform の決まり（`<用途>_<サービス>_<種類>`）。ワークフローで、ツールが読む環境変数（`CLOUDFLARE_API_TOKEN`、`AWS_ACCESS_KEY_ID` など）に読み替える
- `TERRAFORM_*` と `TFSTATE_*` は Terraform の plan / apply だけで使う。`deploy.yml` では npm の依存が動くので、deploy 用の鍵（`DEPLOY_*`）だけを渡す
- トークンは無期限。作り直すときは platform の `token_rotation` を上げる
- kaidoki-terraform トークンは `Access: Apps Write` だけなので、共有ポリシー（許可するメールアドレス）は書き換えられない
- Mac mini には Cloudflare のトークンを置かない。置くのは `kaidoki-data` だけに届く R2 キー（[operations.md](operations.md#r2-キー)）

## GitHub Actions

| ワークフロー          | いつ                                                                        | 何を                                                                                        |
| --------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `terraform-plan.yml`  | PR にオーナーが `/plan` とコメントしたとき                                  | PR のコードで `terraform plan` し、結果を PR にコメント（platform と同じ仕組み）            |
| `terraform-apply.yml` | `infra/terraform/` の変更が main に入ったとき、手動                         | `terraform apply`                                                                           |
| `deploy.yml`          | 0:20 と 6:20〜22:20 の毎時（JST）、サイトのコードが main に入ったとき、手動 | R2 から `site-data.json` を取り（S3 API）、Astro でビルドして `wrangler deploy`             |
| `ci.yml`              | PR、main への push                                                          | 整形・型・テスト・サンプルでのサイトのビルド・Terraform の整形と検証・`actions.lock` の検証 |

- `/plan` は main にある `terraform-plan.yml` が動くので、PR でワークフローを書き換えても影響しない。フォークの PR は plan しない
- platform と違い、plan にも apply と同じトークンを使う（読み取り専用のトークンを分けていない）。`/plan` の前に、PR の差分に `data "external"`・`local-exec`・`http` data source や、provider の追加がないかを確認する
- `deploy.yml` は、`site-data.json` の中身をログに出さない。artifact にも残さない（公開リポジトリの artifact は誰でもダウンロードできる）
- 公開リポジトリの定期実行は、リポジトリに60日間動きがないと GitHub が止める。止まったら Actions の画面から有効にし直す
- `.github/workflows/` の変更は、公式の Claude GitHub App 経由（web 版の Claude Code など）なら AI が push できる。自作の AI 用 App では push できない（Workflows の権限を付けていない）ので、コミットまでにして、push は本人が行う
- アクションのバージョンは、`uses:` にはタグで書き、コミットは `.github/workflows/actions.lock` で固定する（[workflow lockfiles](https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles)）。
  ロックファイルがあると、Actions は記録したコミットだけを動かす。`uses:` を足したり変えたりしたら `gh actions-lock` で作り直す（手で編集しない）。
  拡張は `gh extension install github/gh-actions-lock --pin <版>` で入れる。CI の `actions-lock` ジョブが食い違いを検出する

## 初回の手順

独自ドメインは、すでにある Worker にしか割り当てられない。また、Worker のデプロイには R2 の `site-data.json` が要る。そのため、次の順に進める。

1. **`kaidoki-data` と Access アプリケーションを作る**: `infra/terraform/` が入った状態で main にマージすると、`terraform-apply` が動く（`custom_domain_enabled = false` なので、独自ドメインはまだ作らない）
2. **Mac mini から `site-data.json` を置く**: R2 キーを作って `local/r2.json` に置き、`mise run pipeline`（[operations.md](operations.md)）
3. **一度デプロイする**: Actions › deploy › Run workflow。`workers_dev: false` なので、この時点ではどこからも見られない
4. **独自ドメインを割り当てる**: `infra/terraform/variables.tf` の `custom_domain_enabled` を `true` にする PR を作り、`/plan` → マージ

## 確認

- シークレットウィンドウで https://kaidoki.rikiyaota.kyoto を開くと、Access のログイン画面になること
- オーナーのメールアドレスでログインすると、サイトが表示されること
- それ以外のアドレスではコードが届かない（ログインできない）こと

## 変更するとき

- 許可するメールアドレスを変える: platform リポジトリの Secret `ACCESS_OWNER_EMAIL`（platform の docs/secrets.md）
- ホスト名・ログイン時間などを変える: `infra/terraform/variables.tf` を変えて PR → `/plan` → マージ
