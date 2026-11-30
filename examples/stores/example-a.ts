// 店のアダプタのサンプル（架空の店）。実際の店のアダプタは local/stores/ に置く（docs/stores.md）。
// 「チラシのページに、期間の見出しとチラシ画像へのリンクが並んでいる」形のページを読む例。
import * as cheerio from 'cheerio';
import { httpText, jstDate, parseDateRange, shortHash } from '../../src/lib/util.ts';
import type { FlyerSource, StoreInfo } from '../../src/fetch/types.ts';

export const info: StoreInfo = {
  id: 'example-a',
  name: 'みどり市場 本店',
  short: 'みどり市場',
  theme: 'green',
  flyer_page: 'https://example.com/flyers/',
  order: 1,
  // 毎週決まった曜日のお得情報（チラシが出ない週も、その曜日に表示する）
  recurring_events: [
    {
      id: 'member-tuesday',
      weekdays: [2],
      type: 'store_discount',
      desc: 'みどり会員 全品5%引き',
      recurrence: '毎週火曜',
      skip_if_flyer_mentions: '5%引',
    },
  ],
};

/** チラシページの HTML から、チラシ（見出し＋画像）を取り出す */
export function parse(html: string, store: StoreInfo, today: string): FlyerSource[] {
  const $ = cheerio.load(html);
  const out: FlyerSource[] = [];
  $('section.flyer').each((_, sec) => {
    const title = $(sec).find('h2').first().text().trim();
    const images = $(sec)
      .find('a[href$=".jpg"], a[href$=".png"]')
      .map((_, a) => new URL($(a).attr('href') ?? '', store.flyer_page).toString())
      .get()
      .filter((u, i, arr) => arr.indexOf(u) === i);
    if (!title || images.length === 0) return;
    const period = parseDateRange(title, today);
    out.push({
      store: store.id,
      flyer_id: `${store.id}-${period ? period.from.replaceAll('-', '') : 'x'}-${shortHash(...images)}`,
      title,
      source_url: store.flyer_page,
      image_urls: images,
      sides: images.map((_, i) => (images.length === 1 ? '片面' : i === 0 ? '表面' : '裏面')),
      period_hint: period,
      store_scope_note: '全店共通',
    });
  });
  return out;
}

export async function discover(today: string = jstDate()): Promise<FlyerSource[]> {
  return parse(await httpText(info.flyer_page), info, today);
}
