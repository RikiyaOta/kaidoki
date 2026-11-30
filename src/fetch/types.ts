/**
 * 店ごとの情報と、チラシの探し方（アダプタ）の型。
 * 実際の店のアダプタは公開リポジトリに置かず、local/stores/ に置く（docs/stores.md）。
 */

/** 店の ID（英小文字・数字・ハイフン）。データのディレクトリ名やサイトの URL に使う */
export type StoreId = string;

/** 店の色。サイトの配色（site/src/styles/global.css の .theme-*）に対応する */
export type StoreTheme = 'green' | 'orange' | 'blue';

export interface StoreInfo {
  id: StoreId;
  /** 正式な名前（例: 「○○市場 本店」）。抽出のプロンプトやサイトの見出しに使う */
  name: string;
  /** 短い名前（例: 「○○市場」） */
  short: string;
  theme: StoreTheme;
  /** チラシのページ（サイトの「元のチラシを見る」のリンク先） */
  flyer_page: string;
  /** サイトでの並び順（小さいほど先）。省略時は ID 順 */
  order?: number;
  /**
   * 毎週決まった曜日のお得情報（例: 毎週月曜は会員10%引き）。チラシがない日も、その曜日なら表示する。
   * チラシに書かれていることが多いが、チラシが出ない週もあるため、ここに書いておく。
   */
  recurring_events?: RecurringEvent[];
}

/** 毎週決まった曜日のお得情報 */
export interface RecurringEvent {
  /** 店の中で一意な ID（英小文字・数字・ハイフン） */
  id: string;
  /** 曜日（0 = 日曜 … 6 = 土曜） */
  weekdays: number[];
  type: 'store_discount' | 'points' | 'category_sale' | 'notice';
  /** 短い説明（例: 「○○会員 10%引き」） */
  desc: string;
  /** 表示用の繰り返しの説明（例: 「毎週月曜」） */
  recurrence: string;
  conditions?: string | null;
  /**
   * その日のチラシのイベントの説明にこの文字列があれば、チラシの情報を優先してこちらは出さない（重複を避ける）。
   * 全角・半角の違いは無視する（NFKC で比べる）。例: "10%"
   */
  skip_if_flyer_mentions?: string;
}

/** チラシページから見つけた1つのチラシ（表裏など複数画像を含む） */
export interface FlyerSource {
  store: StoreId;
  flyer_id: string;
  title: string;
  source_url: string;
  image_urls: string[];
  /** 「表面」「裏面」など。image_urls と同じ順 */
  sides: string[];
  /** ページ上の見出しから推定した期間（読めなければ null。extract で上書きする） */
  period_hint: { from: string; to: string } | null;
  store_scope_note: string;
}

/** 店のアダプタ。local/stores/<id>.ts がこの形で export する */
export interface StoreAdapter {
  info: StoreInfo;
  /** チラシページを見て、今出ているチラシを返す（保存はしない） */
  discover(today: string): Promise<FlyerSource[]>;
}
