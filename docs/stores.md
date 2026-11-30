# 店のアダプタ

このリポジトリは公開しているので、住んでいる地域が分かる情報（店名・店の URL・地名・店のページの HTML）は置かない。
店ごとのコードは **`local/stores/`（gitignore）** に置き、Mac mini の中だけで使う。

```
local/stores/
├─ <店の ID>.ts        … アダプタ（1店につき1ファイル）
├─ <店の ID>.test.ts   … アダプタのテスト（任意）
└─ fixtures/           … テスト用の HTML（任意）
```

- 控えは取らない方針（2026-11-28）。消えたら、店のページを見ながら作り直す（AI に頼んでよい）
- `src/fetch/stores.ts` が、起動時に `local/stores/*.ts`（`*.test.ts` と `_` で始まるファイルを除く）を読み込む
- 別の場所を使うときは `KAIDOKI_STORES_DIR` を指定する（`src/dev/make-sample.ts` は `examples/stores/` を使う）
- Docker イメージには `local/stores/` も入る（`COPY . .`）。アダプタを変えたら `mise run up` でイメージを作り直す

## アダプタの書き方

`src/fetch/types.ts` の `StoreAdapter` の形で、`info` と `discover` を export する。架空の店のサンプルは `examples/stores/example-a.ts`。

```ts
import type { FlyerSource, StoreInfo } from '../../src/fetch/types.ts';

export const info: StoreInfo = {
  id: 'store-a', // 英小文字・数字・ハイフン。data/ のディレクトリ名とサイトの URL（/stores/<id>/）になる
  name: '○○ ○○店', // 正式な名前。抽出のプロンプトとサイトに出る
  short: '○○', // 短い名前
  theme: 'green', // green / orange / blue（サイトの配色）
  flyer_page: 'https://…', // サイトの「元のチラシを見る」のリンク先
  order: 1, // サイトでの並び順
  // 毎週決まった曜日のお得情報（省略可）。チラシが出ない週も、その曜日に表示する
  recurring_events: [
    {
      id: 'member-monday',
      weekdays: [1], // 0 = 日曜 … 6 = 土曜
      type: 'store_discount',
      desc: '○○会員 10%引き',
      recurrence: '毎週月曜',
      skip_if_flyer_mentions: '10%', // その日のチラシにこの文字があれば、チラシのほうを出す（重複を避ける）
    },
  ],
};

/** チラシページを見て、今出ているチラシを返す（保存はしない） */
export async function discover(today: string): Promise<FlyerSource[]> {
  // 1. ページを取る（src/lib/util.ts の httpText）
  // 2. 対象のチラシ（画像の URL・面・期間の見出し）を拾う
  // 3. flyer_id は「店の ID-期間の開始日-画像 URL のハッシュ」のように、同じチラシなら毎回同じ値にする
  return [];
}
```

- `flyer_id` が前回と同じなら、取得済みとして読み飛ばされる（`data/state/sources.json`）。画像が差し替わったら別の ID になるようにする
- 店舗限定のチラシや、他の店舗向けのチラシは、`discover` の中で除外する
- 期間が読めないもの（通年の掲示物）は `period_hint: null` にする
- 毎週決まった曜日のお得（会員デーなど）は `recurring_events` に書く。チラシから読めた週はチラシの内容を、読めない週もこの設定で表示する。アダプタを変えたら `mise run up` でイメージを作り直す

## 確認

```sh
node src/cli.ts discover            # 全店のチラシを表示（保存しない）
node src/cli.ts discover <店の ID>  # 1店だけ
pnpm test:local                      # local/ のテスト
```

## コミットの前に

公開リポジトリに店の情報が入らないよう、`git diff --cached` に店名・地名・店の URL がないことを確認する。
テストやドキュメントの例には、`examples/stores/` の架空の店（みどり市場・あかね屋・あおぞらコープ、`example.com`）を使う。
