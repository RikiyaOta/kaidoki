// UI 開発用のサンプルデータ（デザインブリーフの例）を KAIDOKI_DATA に作る。
//   KAIDOKI_DATA=/tmp/kaidoki-sample node src/dev/make-sample.ts [--stale] [--closed]
// 店は examples/stores/ の架空の店を使う（KAIDOKI_STORES_DIR を指定すれば変えられる）。
process.env.KAIDOKI_STORES_DIR ??= new URL('../../examples/stores', import.meta.url).pathname;
import { writeJson, dataPath } from '../lib/util.ts';
const { buildSiteData } = await import('../site/site-data.ts');
import type { ExtractedFlyer, Item } from '../extract/extract.ts';
import type { StoreId } from '../fetch/types.ts';

const TODAY = '2026-11-22';
const flags = new Set(process.argv.slice(2));

let n = 0;
function item(store: StoreId, flyer_id: string, o: Partial<Item> & { name: string }): Item {
  n++;
  return {
    brand: null,
    origin: null,
    is_domestic: null,
    spec: null,
    size: null,
    price: null,
    price_tax_incl: null,
    price_text: null,
    valid_dates: [],
    time_window: null,
    limit: null,
    conditions: null,
    discount_type: 'price',
    tags: [],
    category: 'その他',
    excluded_stores: [],
    side: '表面',
    id: `${flyer_id}-${String(n).padStart(3, '0')}`,
    store,
    flyer_id,
    ...o,
  };
}

function flyer(
  store: StoreId,
  flyer_id: string,
  from: string,
  to: string,
  items: Item[],
  events: ExtractedFlyer['events'],
  url: string,
): ExtractedFlyer {
  return {
    flyer: {
      store,
      flyer_id,
      title: 'sample',
      source_url: url,
      image_urls: [],
      sides: ['表面'],
      valid_from: from,
      valid_to: to,
      store_scope_note: '',
      fetched_at: '2026-11-21T00:00:00Z',
      extracted_at: '2026-11-21T00:00:00Z',
    },
    items,
    events,
    rejected: [],
  };
}

const ev = (
  store: StoreId,
  flyer_id: string,
  i: number,
  o: Partial<ExtractedFlyer['events'][number]> & { desc: string; type: string },
) => ({
  id: `${flyer_id}-ev${i}`,
  store,
  flyer_id,
  dates: [],
  recurrence: null,
  conditions: null,
  store_closed: false,
  ...o,
});

const A = 'example-a-20261121-sample';
const B = 'example-b-20261121-sample';
const C = 'example-c-20261121-sample';
const all3 = ['2026-11-21', '2026-11-22', '2026-11-23'];

const a = flyer(
  'example-a',
  A,
  '2026-11-21',
  '2026-11-23',
  [
    item('example-a', A, {
      name: '大根',
      origin: '石川・千葉産',
      is_domestic: true,
      size: '1本',
      price: 199,
      price_tax_incl: 214,
      valid_dates: ['2026-11-22'],
      time_window: '開店〜17:00',
      limit: 'お一人様2本限り',
      tags: ['超目玉'],
      category: '野菜',
    }),
    item('example-a', A, {
      name: 'みかん',
      origin: '和歌山産',
      is_domestic: true,
      size: '1袋',
      price: 380,
      price_tax_incl: 410,
      valid_dates: ['2026-11-22'],
      category: '果物',
    }),
    item('example-a', A, {
      name: 'パン 各メーカー',
      price_text: '定価より3割引',
      discount_type: 'percent_off',
      valid_dates: ['2026-11-22'],
      tags: ['パンの日'],
      category: 'パン',
    }),
    item('example-a', A, {
      name: 'アボカド',
      origin: 'メキシコ産',
      is_domestic: false,
      size: '1個',
      price: 98,
      price_tax_incl: 105,
      valid_dates: all3,
      category: '果物',
    }),
    item('example-a', A, {
      name: '鶏むね肉',
      origin: '国産',
      is_domestic: true,
      size: '100g当り',
      price: 58,
      price_tax_incl: 62,
      valid_dates: all3,
      category: '肉',
    }),
    item('example-a', A, {
      name: '絹ごし豆腐',
      size: '300g',
      price: 68,
      price_tax_incl: 73,
      valid_dates: all3,
      category: '日配',
    }),
  ],
  [ev('example-a', A, 1, { type: 'store_discount', dates: ['2026-11-23'], desc: 'みどり会員 店内全商品10%引き' })],
  'https://example.com/flyers/',
);

const b = flyer(
  'example-b',
  B,
  '2026-11-21',
  '2026-11-23',
  [
    item('example-b', B, {
      name: '国産特撰黒毛和牛 すき焼き・しゃぶしゃぶ用',
      origin: '国産',
      is_domestic: true,
      size: '100g',
      price: 799,
      price_tax_incl: 863,
      valid_dates: ['2026-11-21', '2026-11-22'],
      category: '肉',
    }),
    item('example-b', B, {
      name: '白菜',
      origin: '長野県産他',
      is_domestic: true,
      size: '1/4切',
      price: 88,
      price_tax_incl: 95,
      valid_dates: all3,
      category: '野菜',
    }),
    item('example-b', B, {
      name: '牛もも肉',
      origin: '国産',
      is_domestic: true,
      size: '100g',
      price: 598,
      price_tax_incl: 645,
      valid_dates: all3,
      category: '肉',
    }),
  ],
  [
    ev('example-b', B, 1, { type: 'points', dates: ['2026-11-22'], desc: 'あかねカード会員 ポイント3倍デー' }),
    ev('example-b', B, 2, { type: 'notice', desc: '駅前店はリニューアル工事のため休業中（〜11/26）' }),
    ...(flags.has('--closed')
      ? [
          ev('example-b', B, 3, {
            type: 'notice',
            dates: ['2026-11-22'],
            desc: '本店は棚卸しのため休業',
            store_closed: true,
          }),
        ]
      : []),
  ],
  'https://example.com/b/flyers/',
);

const c = flyer(
  'example-c',
  C,
  '2026-11-21',
  '2026-11-24',
  [
    item('example-c', C, {
      name: 'ブロッコリー',
      origin: '鳥取県産他',
      is_domestic: true,
      size: '1個',
      price: 178,
      price_tax_incl: 192,
      valid_dates: ['2026-11-21', '2026-11-22'],
      limit: '各日1家族さま2点限り',
      category: '野菜',
    }),
    item('example-c', C, {
      name: '牛乳',
      size: '1000ml',
      price: 198,
      price_tax_incl: 213,
      valid_dates: ['2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24'],
      category: '日配',
    }),
  ],
  [
    ev('example-c', C, 1, {
      type: 'points',
      dates: ['2026-11-21'],
      desc: 'あおぞらコープ 臨時ポイント5倍（西店のみ）',
    }),
  ],
  'https://example.com/c/flyers/',
);

for (const f of [a, b, c]) writeJson(dataPath('extracted', f.flyer.store, `${f.flyer.flyer_id}.json`), f);

const score = (id: string, s: number) => ({
  item_id: id,
  score: s,
  reason: 'sample',
  generated_at: '2026-11-22T00:00:00Z',
});
writeJson(dataPath('recommendations', 'latest.json'), {
  generated_at: '2026-11-22T00:00:00Z',
  date: TODAY,
  dates: [],
  input_hash: 'sample',
  recommendations: [
    score(a.items[0].id, 5),
    score(a.items[1].id, 4),
    score(a.items[2].id, 3),
    score(a.items[4].id, 4),
    score(b.items[0].id, 5),
    score(b.items[1].id, 4),
    score(c.items[0].id, 4),
  ],
  headlines: [
    { date: '2026-11-22', text: 'みどり市場は大根199円の超目玉、あかね屋はポイント3倍デー' },
    { date: '2026-11-23', text: 'みどり市場はみどり会員10%引き。白菜はあかね屋が安い' },
  ],
});
const now = '2026-11-22T07:00:00Z';
writeJson(dataPath('state', 'fetch-status.json'), {
  stores: {
    'example-a': { last_checked: now, ok: true, last_ok: now },
    'example-b': { last_checked: now, ok: true, last_ok: now },
    'example-c': flags.has('--stale')
      ? { last_checked: now, ok: false, error: 'HTTP 503', last_ok: '2026-11-21T09:00:00Z' }
      : { last_checked: now, ok: true, last_ok: now },
  },
});
buildSiteData(TODAY);
