// サイト（Astro）がビルド時に読むデータを作る。UI はこの JSON だけを見る。
import { addDays, dataPath, jstDate, log, readJson, writeJson } from '../lib/util.ts';
import type { StoreId } from '../fetch/types.ts';
import { STORES, requireStores } from '../fetch/stores.ts';
import type { FetchStatus } from '../fetch/fetch.ts';
import type { Item } from '../extract/extract.ts';
import { flyerEventsOn, itemActiveOn, loadExtracted, recurringEventsOn } from '../data/store.ts';
import { passesDomesticRule } from '../validate/validate.ts';
import { HORIZON_DAYS, latestMatchPath, type MatchResult } from '../match/match.ts';

export const TOP_N = 5;

export type StoreStatus = 'ok' | 'empty' | 'waiting' | 'closed';

export interface SiteItem {
  id: string;
  store: StoreId;
  name: string;
  origin: string | null;
  size: string | null;
  spec: string | null;
  price: number | null;
  price_tax_incl: number | null;
  price_text: string | null;
  valid_dates: string[];
  time_window: string | null;
  limit: string | null;
  conditions: string | null;
  tags: string[];
  category: string;
  score: number | null;
  flyer: { valid_from: string | null; valid_to: string | null; url: string };
}

export interface SiteEvent {
  id: string;
  type: string;
  desc: string;
  dates: string[];
  recurrence: string | null;
  conditions: string | null;
  store_closed: boolean;
}

export interface SiteStoreDay {
  id: StoreId;
  status: StoreStatus;
  flyer: { valid_from: string | null; valid_to: string | null; url: string } | null;
  /** 直近で終わったチラシ（更新待ちの表示用） */
  last_flyer: { valid_from: string | null; valid_to: string | null } | null;
  recommendations: string[];
  events: string[];
  total_items: number;
}

export interface SiteDay {
  date: string;
  headline: string | null;
  stores: SiteStoreDay[];
}

export interface SiteData {
  generated_at: string;
  today: string;
  stores: Record<
    StoreId,
    {
      id: StoreId;
      name: string;
      short: string;
      theme: string;
      flyer_page: string;
      order?: number;
      fetch: FetchStatus['stores'][string] | null;
    }
  >;
  days: SiteDay[];
  items: Record<string, SiteItem>;
  events: Record<string, SiteEvent>;
  /** 店ごとの全件一覧（期間内・国産ルール通過）。item id の配列 */
  store_items: Record<StoreId, string[]>;
}

/** その日・その店のおすすめ（サイトに出す上位）を選ぶ */
export function pickTop<T extends { score: number | null; price_tax_incl: number | null }>(active: T[]): T[] {
  return active
    .filter((it) => (it.score ?? 0) >= 3)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (a.price_tax_incl ?? 1e9) - (b.price_tax_incl ?? 1e9))
    .slice(0, TOP_N);
}

export function buildSiteData(today = jstDate()): SiteData {
  const dates = Array.from({ length: HORIZON_DAYS }, (_, i) => addDays(today, i));
  const flyers = loadExtracted();
  const match = readJson<MatchResult | null>(latestMatchPath(), null);
  const scores = new Map(match?.recommendations.map((r) => [r.item_id, r.score]) ?? []);
  const status = readJson<FetchStatus>(dataPath('state', 'fetch-status.json'), { stores: {} });
  requireStores();
  const storeIds = Object.keys(STORES);

  const items: Record<string, SiteItem> = {};
  const events: Record<string, SiteEvent> = {};
  const toSite = (
    it: Item,
    flyerUrl: string,
    period: { valid_from: string | null; valid_to: string | null },
  ): SiteItem => ({
    id: it.id,
    store: it.store,
    name: [it.brand, it.name].filter(Boolean).join(' '),
    origin: it.origin,
    size: it.size,
    spec: it.spec,
    price: it.price,
    price_tax_incl: it.price_tax_incl,
    price_text: it.price_text,
    valid_dates: it.valid_dates,
    time_window: it.time_window,
    limit: it.limit,
    conditions: it.conditions,
    tags: it.tags,
    category: it.category,
    score: scores.get(it.id) ?? null,
    flyer: { ...period, url: flyerUrl },
  });

  for (const f of flyers) {
    for (const it of f.items) {
      if (!passesDomesticRule(it)) continue;
      if (!it.valid_dates.some((d) => dates.includes(d))) continue;
      items[it.id] = toSite(it, f.flyer.source_url, f.flyer);
    }
  }

  const days: SiteDay[] = dates.map((date) => ({
    date,
    headline: match?.headlines.find((h) => h.date === date)?.text ?? null,
    stores: storeIds.map((store) => {
      const storeFlyers = flyers.filter((f) => f.flyer.store === store);
      // 期間を持つチラシのうち、その日を含むもの
      const current = storeFlyers
        .filter((f) => f.flyer.valid_from && f.flyer.valid_to && f.flyer.valid_from <= date && date <= f.flyer.valid_to)
        .sort((a, b) => (b.flyer.valid_from ?? '').localeCompare(a.flyer.valid_from ?? ''));
      const last = storeFlyers
        .filter((f) => f.flyer.valid_to && f.flyer.valid_to < date)
        .sort((a, b) => (b.flyer.valid_to ?? '').localeCompare(a.flyer.valid_to ?? ''))[0];

      const flyerEvents = flyerEventsOn(flyers, store, date);
      const closed = flyerEvents.some((ev) => ev.store_closed && ev.dates.includes(date));
      // 毎週決まった曜日のお得情報（チラシがない日も出す。休業日は出さない）
      const dayEvents = [...flyerEvents, ...(closed ? [] : recurringEventsOn(STORES[store], date, flyerEvents))];
      for (const ev of dayEvents) {
        events[ev.id] = {
          id: ev.id,
          type: ev.type,
          desc: ev.desc,
          dates: ev.dates,
          recurrence: ev.recurrence,
          conditions: ev.conditions,
          store_closed: ev.store_closed ?? false,
        };
      }
      const active = Object.values(items).filter((it) => it.store === store && itemActiveOn(it, date));
      const recs = pickTop(active);

      const st: StoreStatus = closed ? 'closed' : current.length === 0 ? 'waiting' : recs.length === 0 ? 'empty' : 'ok';
      const cur = current[0]?.flyer;
      return {
        id: store,
        status: st,
        flyer: cur ? { valid_from: cur.valid_from, valid_to: cur.valid_to, url: cur.source_url } : null,
        last_flyer: last ? { valid_from: last.flyer.valid_from, valid_to: last.flyer.valid_to } : null,
        recommendations: recs.map((r) => r.id),
        events: dayEvents.map((ev) => ev.id),
        total_items: active.length,
      };
    }),
  }));

  const store_items = Object.fromEntries(
    storeIds.map((s) => [
      s,
      Object.values(items)
        .filter((it) => it.store === s)
        .map((it) => it.id),
    ]),
  ) as Record<StoreId, string[]>;

  const data: SiteData = {
    generated_at: new Date().toISOString(),
    today,
    stores: Object.fromEntries(
      storeIds.map((s) => {
        const { recurring_events: _recurring, ...info } = STORES[s];
        return [s, { ...info, fetch: status.stores[s] ?? null }];
      }),
    ) as SiteData['stores'],
    days,
    items,
    events,
    store_items,
  };
  writeJson(dataPath('site', 'site-data.json'), data);
  log(`site-data: ${Object.keys(items).length} 商品・${days.length} 日分`);
  return data;
}
