# kaidoki 実装プラン

## Context

近所の3店舗のチラシ（すべてJPEG画像）を毎日チェックし、夫婦の好みに合うおすすめをまとめた非公開サイトを自動更新したい。チラシは自宅の Mac mini からしか取得できない前提のため、Mac mini 上で動かす。画像の読み取りと好み判定は `claude -p`（サブスク）に任せ、静的サイトを Cloudflare Workers（Static Assets）へデプロイする。デザインは後で Claude Design で作るため、今回は**機能仕様・データ仕様・実行基盤**を固める。

確定事項（ユーザー回答）:

- 好みは `preferences.md` をリポジトリで編集する
- 👍👎フィードバックは後回し（拡張できる設計だけしておく）
- 通知は不要
- 実行基盤は **colima の kaidoki 専用 VM（方式A）**で、定期実行も VM の中で行う
- 秘密情報は**キーチェーン＋compose secrets**（fnox は使わない）

## 1. 実行基盤：kaidoki 専用の colima VM 1つに全部入れる

- `colima start -p kaidoki --vm-type vz --cpu 2 --memory 4` で**専用 VM**を立てる。他プロジェクトの colima VM とは、VM・Docker デーモン・イメージ・ボリュームがすべて分離される。
- Docker の接続先は `mise.toml` の `[env]` で `DOCKER_CONTEXT=colima-kaidoki` に固定し、他プロジェクトの context には触れない。
- ツールのバージョンもリポジトリの `mise.toml` で固定する（colima / docker CLI / docker-compose / node）。現状、docker と colima の mise shim はグローバルに未設定なので、プロジェクト側で明示する。
- `mise run up`:
  1. `colima status -p kaidoki` を確認し、停止中なら起動
  2. キーチェーンから秘密情報を読み出す
  3. `docker compose up -d`（scheduler と egress-proxy が常駐）
- **ホスト側に残すのは「ログイン／起動時に `mise run up` を1回実行する」LaunchAgent だけ**。スケジュールなどのロジックはホストに置かない。plist は `ops/` に置き、`mise run install-autostart` で登録する。
- Mac mini のスリープ無効を README に明記する。

### compose サービス（すべて kaidoki VM の中で動く）

| service        | 役割                                                                                                 | 常駐                          | ネットワーク                                                      | secrets                                         |
| -------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------- | ----------------------------------------------------------------- | ----------------------------------------------- |
| `scheduler`    | supercronic で 7:00 / 18:00 に pipeline を起動。Docker ソケット経由で他のジョブコンテナを `run` する | ○ (`restart: unless-stopped`) | なし                                                              | なし（各ジョブに渡すだけ）                      |
| `fetcher`      | チラシページ取得 → 画像DL → 差分判定。validate もこのイメージで実行                                  | ジョブ                        | 外部可                                                            | なし                                            |
| `claude`       | `claude -p` で抽出・好み判定（同一イメージでプロンプト違い）                                         | ジョブ                        | **internal 網のみ**。`egress-proxy` 経由で Anthropic API だけ許可 | `claude_oauth_token`                            |
| `egress-proxy` | 許可リスト方式の HTTPS プロキシ（squid 等）                                                          | ○                             | internal ＋ 外部                                                  | なし                                            |
| `builder`      | 静的サイトのビルド                                                                                   | ジョブ                        | なし                                                              | なし                                            |
| `deployer`     | `wrangler deploy`                                                                                    | ジョブ                        | 外部可                                                            | `cloudflare_api_token`, `cloudflare_account_id` |

- scheduler が Docker ソケットを持つと、そのコンテナは VM 内で強い権限を持つことになる。ただし scheduler のスクリプトは固定のコードで、外部入力を解釈しないので許容する。代替案として、scheduler に pipeline を直接書いた1つのジョブランナーを置く方式もある（実装時に簡単なほうを選ぶ）。
- `claude` コンテナの制限:
  - `--allowedTools "Read,Write"`（Bash・Web系は使わせない）
  - 入力画像は read-only でマウントし、書き込めるのは出力ディレクトリだけ
  - 非 root、`read_only` rootfs、`cap_drop: ALL`
- データ（`data/`）とログはリポジトリ内のディレクトリを bind mount する（colima はホームディレクトリを VM と共有するため）。ホストからも見え、バックアップしやすい。

## 2. 秘密情報：macOS キーチェーン → compose secrets

- 対象の秘密情報:
  - `CLAUDE_CODE_OAUTH_TOKEN`（`claude setup-token` で発行）
  - `CLOUDFLARE_API_TOKEN`（Workers の編集権限だけに絞る）
  - `CLOUDFLARE_ACCOUNT_ID`
- 登録: `mise run secrets:set` で `security add-generic-password -s kaidoki -a <name> -w`（対話入力。値は履歴に残さない）
- 利用: `mise run up` で `security find-generic-password -s kaidoki -a <name> -w` を実行して環境変数にし、compose の `secrets: { x: { environment: X } }` に渡す。**必要なサービスの `/run/secrets/x` にだけ**見せる。
- コンテナを作り直したり VM が再起動したりしたときに secret が保持されるかは、実装の初期に確認する。保持されない場合は、`up` のたびに再注入する。
- リポジトリやディスクに平文で置かない。`.env` は作らない。`CLAUDE.md` に「秘密情報は読み出し・表示しない」というエージェント向けのルールを書く。
- fnox は、将来複数台で使う場合や age／1Password と連携したくなった時点で検討する。

## 3. パイプライン（scheduler から 1日2回）

1. `fetch`（fetcher）: 3店舗のチラシページを取得し、画像 URL を `data/state/sources.json` と比較する。新しい画像だけを `data/raw/<store>/<flyer_id>/` に保存する。**新規がなければここで終了**（Claude を呼ばない）。
   - 店ごとのページの読み方は、店のアダプタ（`local/stores/`。公開しない）に書く（docs/stores.md）
   - 高解像度の画像は、読み取り精度のために分割したタイルも作る
2. `extract`（claude）: 新しいチラシごとに全商品とイベントを抽出し、`data/extracted/<store>/<flyer_id>.json` に保存する。
3. `validate`（fetcher イメージ）: JSON Schema で検証し、整合性もチェックする（税込 ≒ 本体×1.08、期間がチラシの期間内か など）。失敗したチラシは採用せず、前回のデータを維持してログに残す。
4. `match`（claude）: 有効期間中の全商品と `preferences.md` から `data/recommendations/<date>.json` を作る（item_id, score 1-5, reason）。海外産の除外などの絶対条件は、スクリプトでも二重にチェックする。
5. `build`（builder）→ `deploy`（deployer）

- 各ステップは冪等にする。ログは `logs/<date>.log` に出す。手動実行は `mise run pipeline`（scheduler と同じスクリプトを `docker compose run` で呼ぶ）。

## 4. データ仕様（`schemas/*.schema.json`。Claude Design にも渡す）

- **Flyer**: store, flyer_id, source_url, image_urls, sides, valid_from, valid_to, fetched_at, store_scope_note
- **Item**: id（安定ID）, name, brand, origin, spec（養殖・解凍 など）, size, price, price_tax_incl, unit_price（計算）, valid_dates, time_window, limit, conditions（会員限定 など）, discount_type, tags（超目玉 など）, category, excluded_stores, flyer_ref（画像と面）
- **Event**: type（store_discount / points / category_sale / notice / reservation）, dates, desc, conditions
- **Recommendation**: item_id, score, reason（画面には出さない）, generated_at
- Item に `is_domestic`（true / false / null）を追加
- 履歴は `data/` に蓄積する（gitignore 対象）。将来、価格の履歴比較に使う。

## 5. サイト機能仕様（デザインは後で差し替えられるように）

- 静的サイト（Astro を想定）。ビルド時に `data/` の JSON を読み込む。**データ層と UI を分離**しておき、Claude Design のデザインを当て込みやすくする。
- 画面:
  1. 店ごとの今日のおすすめ（国産のみ、1行でコンパクトに）
  2. 日付カレンダー（その日限りの特売・ポイントデー）
  3. 店舗別一覧（カテゴリ・検索）
  4. イベント・お知らせ（休業・会員デー）
  5. 元チラシへのリンク（画像は転載しない）
- 公開範囲: **Cloudflare Access** で夫婦のメールアドレスだけ許可する（→ 実装では Terraform で管理。下記「実装時に変えた点」）。
- 👍👎 は将来 Worker ＋ D1 で追加できるよう、Item に安定 ID を付けておく。

### デザイン方針（ユーザーと合意済み。カンプは Claude Design で別途作成）

- 主な利用はスマホで、**前日〜朝の買い物計画**と献立を考えるときに見る。店内での利用は主目的ではない。
- 雰囲気は**あたたかい・家庭的**（クリーム系の背景、店ごとの落ち着いた色、角丸）
- **店ごとにまとめる**：トップは店ごとのカードを並べ、各カードにおすすめ・期限バッジ・店のイベント・全件表示への展開を入れる
- 好みは**夫婦共通の1ファイル**。夫・妻のフィルタ、誰向けか（`for`）、おすすめ理由の表示はすべて不要。おすすめは1商品1行のコンパクト表示にする
- **国産のみ表示**：extract で `origin` に加えて `is_domestic`（true / false / null）を記録し、表示前のスクリプトで海外産を確実に除外する。`preferences.md` にも明記する
  - ルール：**生鮮品（野菜・果物・肉・魚）は国産のみ表示**（`is_domestic !== true` なら除外）。「○○県産他」は国産として扱う。産地表記のない加工品は表示する。明記された海外産は、どのカテゴリでも除外する
- `reason` は画面には出さず、判定を調べるためにデータにだけ残す
- 「献立のヒント」（meal_ideas）は後回し。将来 match ステップに追加する。

### デザインカンプ（受領済み）

- Claude Design のカンプ（`project/*.dc.html` 7枚：Main / StoreList / Detail / StateEmpty / StateClosed / StateWaiting / StateStale）
- 実装時は `docs/design/` に原本を保存し、Astro コンポーネントへ移植する（StoreCard, ItemRow, Badge, EventRow, DayTabs, DetailSheet, StatusBanner）
- トークン: 背景 `#F6EFE2`、カード `#FFFDF8`、文字 `#3B332B`／`#6E6357`、点線 `#E6DCCB`。店ごとの色: green 淡`#E6EFE3` 濃`#3A7046` 点`#5C9A66`、orange `#F8E8DA`/`#A84F1C`/`#E08A4B`、blue `#E2EBF5`/`#2F63A0`/`#5B8BC7`
- フォント: Zen Maru Gothic（本文）、Klee One 600（トピック・見出し・超目玉）
- バッジ: time（今日まで・○時まで）／until（○/○まで）／limit（枠線）／tag（パンの日 など）／hot（超目玉。手書き風の丸囲み）。ラベルは表示日と valid_dates・time_window・limit から短縮して生成する（例：「各日1家族さま2点限り」→「1家族2点」）
- タブは今日／明日／今週。静的ビルド時に日付ごとのデータを埋め込み、クライアント側で切り替える
- 合意した変更点:
  - 取得失敗の画面は「もう一度読み込む」ボタンを外し、「最終チェック 日時」を表示する
  - 休業中の画面は、チラシの休業告知だけを表示する（「次の営業日」は出さない）
  - 「今週」タブは日付の見出しごとの一覧にする（カレンダー画面は作らない。§5 の「日付カレンダー」はこれで代わりにする）

## 6. リポジトリ構成（主要ファイル）

```
mise.toml            # ツール固定・DOCKER_CONTEXT・tasks（up/down/pipeline/secrets:set/install-autostart）
compose.yaml         # scheduler/fetcher/claude/egress-proxy/builder/deployer + networks + secrets
docker/{scheduler,fetcher,claude,egress-proxy,builder}/   # Dockerfile, crontab, squid 許可リスト
local/stores/<店>.ts   # 店のアダプタ（gitignore。docs/stores.md）
src/validate/        # スキーマ検証・整合チェック・除外ルール
src/pipeline.ts      # ステップのオーケストレーション
prompts/{extract,match}.md
schemas/*.schema.json
preferences.md
site/                # Astro（デザインカンプに沿った本番 UI）
wrangler.jsonc       # Workers Static Assets
ops/launchd/kaidoki-up.plist   # 起動時に mise run up するだけ
CLAUDE.md            # エージェント向けルール（秘密情報の扱い、DOCKER_CONTEXT など）
```

## 7. 実装順

1. mise.toml、colima kaidoki プロファイル、`mise run up/down`、キーチェーン連携、compose の骨格（secrets が保持されるかの確認を含む）
2. fetcher（3店舗）と差分判定
3. claude コンテナ、egress-proxy、抽出プロンプト、スキーマ、validate
4. match（preferences.md の雛形を一緒に作る）
5. デザインカンプに沿った本番 UI（トップ・全件一覧・詳細シート・4つの状態・今日／明日／今週タブ）、wrangler deploy、Cloudflare Access
6. scheduler（supercronic）と起動時の LaunchAgent、運用ドキュメント

## 検証

- `mise run up` で kaidoki プロファイルだけが起動し、他のプロファイルや context に影響がないこと（`colima list`、`docker context ls`）
- `claude` コンテナから `https://example.com` に到達できず、`api.anthropic.com` には到達できること
- secrets が対象のコンテナの `/run/secrets` にだけ存在し、`docker inspect` の env に値が出ないこと
- 実際のチラシで extract を実行し、実画像と主要な価格を突き合わせること
- 2回目の fetch で「新規なし」になり、Claude が呼ばれないこと
- `wrangler deploy` 後、Access の認証前は閲覧できず、認証後に表示されること
- crontab の時刻を一時的に近くに変えて scheduler からの起動を確認すること。Mac mini を再起動後、LaunchAgent → colima → scheduler が自動で復帰すること

## 実装時に変えた点（2026-11-23）

- docker の接続先は context ではなく `DOCKER_HOST`（`~/.colima/kaidoki/docker.sock`）と専用の `DOCKER_CONFIG`（`./.docker`）で固定した。`colima start` がホストの既定 context を書き換えるため、`up.sh` で元に戻す処理も入れている。
- scheduler は compose run に秘密情報を渡すため、全 secrets を持つ（Docker ソケットを持つ時点で同等の権限があるため、許容）。
- compose は環境変数由来の secret を read_only のコンテナに書き込めないため、claude と deployer だけ read_only を外した（非 root・cap なし・no-new-privileges は維持）。
- claude コンテナは Write も使わず、`--tools Read --json-schema` で結果を stdout に返す。ファイルの書き込みはすべてスクリプト側で行う。
- 定期実行に 0:05 を追加（日付が変わった直後にサイトを作り直し、「今日」「明日」の表示を正しく保つ）。
- Cloudflare の独自ドメイン（kaidoki.rikiyaota.kyoto）と Access は `infra/terraform/` で管理し、GitHub Actions で PR → plan、main → apply（Environment の承認つき）にした（2026-11-24）。Worker 本体は wrangler のまま。workers.dev の URL は無効化。手順は `docs/infra.md`。
- 公開リポジトリにするため、`test/fixtures/` はお店のページの HTML を丸ごと置かず、パーサーが見る構造だけを再現した最小限の HTML にした。

## 公開リポジトリにしたときに変えた点（2026-11-28）

- インフラの土台（リポジトリ、tfstate バケット、CI 用トークン、Environment）は platform リポジトリで管理するようにした。
- 住んでいる地域が分からないよう、店ごとのコード（アダプタ）は `local/stores/`（gitignore）に移し、公開するコードは汎用にした（docs/stores.md）。履歴も作り直した。
- サイトのビルドとデプロイは GitHub Actions に移した。Mac mini は `site-data.json` を R2（`kaidoki-data`）に置くだけ（builder と deployer はなくした）。Mac mini に置く鍵は、Claude のトークンと、`kaidoki-data` だけに届く R2 キー（`local/r2.json`）だけ。
- Access で許可するメールアドレスは、platform の共有ポリシー「オーナーのみ」を参照する。
- 上の本文の compose サービス表・秘密情報・パイプラインの記述は当時のもの。今の構成は docs/operations.md と docs/infra.md を正とする。
