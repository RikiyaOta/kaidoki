// ビルド時に site-data.json を読む。表示用の整形（バッジ・価格・日付）もここに集める。
import fs from 'node:fs';
import path from 'node:path';
import type { SiteData, SiteItem, SiteEvent, SiteStoreDay } from '../../../src/site/site-data.ts';

export type { SiteData, SiteItem, SiteEvent, SiteStoreDay };

export function loadSiteData(): SiteData {
  const dir = import.meta.env.KAIDOKI_DATA as string;
  return JSON.parse(fs.readFileSync(path.join(dir, 'site', 'site-data.json'), 'utf8'));
}

const WD = ['日', '月', '火', '水', '木', '金', '土'];
const HOLIDAYS = new Set<string>(); // 祝日表示が必要になったらここに足す

export const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
export const wd = (ymd: string) => {
  const w = WD[new Date(`${ymd}T00:00:00Z`).getUTCDay()];
  return HOLIDAYS.has(ymd) ? `${w}・祝` : w;
};
export const jpDate = (ymd: string) => `${Number(ymd.slice(5, 7))}月${Number(ymd.slice(8, 10))}日`;

/** 「11/21（土）〜23（月）」。月が同じなら後ろの月を省く */
export function period(from: string | null, to: string | null): string {
  if (!from || !to) return '';
  const a = `${md(from)}（${wd(from)}）`;
  if (from === to) return a;
  const b = from.slice(0, 7) === to.slice(0, 7) ? `${Number(to.slice(8, 10))}（${wd(to)}）` : `${md(to)}（${wd(to)}）`;
  return `${a}〜${b}`;
}

export type BadgeKind = 'hot' | 'time' | 'until' | 'limit' | 'tag';
export interface Badge {
  kind: BadgeKind;
  label: string;
}

/** 「開店〜17:00」→「17時まで」、「16:00〜」→「16時から」 */
export function shortTime(tw: string | null): string | null {
  if (!tw) return null;
  const t = tw.replace(/[：]/g, ':').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const until = t.match(/[〜~～-]\s*(\d{1,2})(?::(\d{2}))?\s*$/);
  if (until) return `${Number(until[1])}時${until[2] && until[2] !== '00' ? until[2] + '分' : ''}まで`;
  const from = t.match(/^(\d{1,2})(?::(\d{2}))?\s*[〜~～-]\s*$/);
  if (from) return `${Number(from[1])}時${from[2] && from[2] !== '00' ? from[2] + '分' : ''}から`;
  return t.length <= 10 ? t : null;
}

/** 「各日1家族さま2点限り」→「1家族2点」、「お一人様2本限り」→「お一人様2本」 */
export function shortLimit(limit: string | null): string | null {
  if (!limit) return null;
  return limit
    .replace(/\s+/g, '')
    .replace(/^(各日|期間中|お一人様につき)/, (m) => (m === 'お一人様につき' ? 'お一人様' : ''))
    .replace(/家族(さま|様)/, '家族')
    .replace(/(まで|限り|限定)$/, '');
}

const HOT_TAGS = ['超目玉', '目玉', '大特価'];

/** 表示日 viewDate・今日 today に対する商品のバッジ */
export function badges(item: SiteItem, viewDate: string, today: string): Badge[] {
  const out: Badge[] = [];
  const hot = item.tags.find((t) => HOT_TAGS.includes(t));
  if (hot) out.push({ kind: 'hot', label: hot });
  const last = [...item.valid_dates].sort().at(-1);
  if (last === viewDate) {
    out.push({ kind: 'time', label: viewDate === today ? '今日まで' : `${md(viewDate)}限り` });
  } else if (last) {
    out.push({ kind: 'until', label: `${md(last)}まで` });
  }
  const tw = shortTime(item.time_window);
  if (tw) out.push({ kind: 'time', label: tw });
  const lim = shortLimit(item.limit);
  if (lim) out.push({ kind: 'limit', label: lim });
  if (item.conditions && /会員|カード/.test(item.conditions)) out.push({ kind: 'tag', label: '会員限定' });
  for (const t of item.tags.filter((t) => !HOT_TAGS.includes(t)).slice(0, 1)) out.push({ kind: 'tag', label: t });
  return out;
}

export interface PriceView {
  main: string;
  unit: string;
  sub: string | null;
}

export function priceView(item: SiteItem): PriceView {
  if (item.price_tax_incl !== null) {
    return {
      main: item.price_tax_incl.toLocaleString('ja-JP'),
      unit: '円',
      sub: item.price !== null ? `本体${item.price.toLocaleString('ja-JP')}円` : '税込',
    };
  }
  if (item.price !== null) {
    return { main: item.price.toLocaleString('ja-JP'), unit: '円', sub: item.price_text ?? '税抜' };
  }
  // 「定価より3割引」→ 大きく「3割引」、小さく「定価より」
  const t = item.price_text ?? '—';
  const m = t.match(/^(.*?)(\d+\s*割引|半額|\d+\s*[%％]\s*(?:引き?|OFF|オフ))(.*)$/i);
  if (m) return { main: m[2], unit: '', sub: [m[1], m[3]].join('').trim() || null };
  return { main: t, unit: '', sub: null };
}

export function metaLine(item: SiteItem): string {
  return [item.origin, item.spec, item.size].filter(Boolean).join('・');
}

export const CATEGORIES = [
  '野菜',
  '果物',
  '肉',
  '魚',
  '日配',
  '惣菜',
  'パン',
  '加工食品',
  '飲料',
  '酒',
  '日用品',
  'その他',
];

/** 詳細シート用に、クライアントへ渡す最小限の商品データ */
export function detailPayload(item: SiteItem, today: string) {
  return {
    id: item.id,
    store: item.store,
    name: item.name,
    meta: [item.origin, item.size].filter(Boolean).join(' ・ '),
    spec: item.spec,
    price: priceView(item),
    badges: badges(item, today, today).filter((b) => b.kind !== 'hot'),
    hot: item.tags.find((t) => HOT_TAGS.includes(t)) ?? null,
    dates:
      item.valid_dates.length === 1
        ? `${jpDate(item.valid_dates[0])}（${wd(item.valid_dates[0])}）のみ`
        : period(item.valid_dates[0] ?? null, item.valid_dates.at(-1) ?? null),
    time_window: item.time_window,
    limit: item.limit,
    conditions: item.conditions,
    category: item.category,
    flyer_period: period(item.flyer.valid_from, item.flyer.valid_to),
    flyer_url: item.flyer.url,
  };
}
