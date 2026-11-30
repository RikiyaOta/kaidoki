import fs from 'node:fs';
import path from 'node:path';
import { dataPath, readJson } from '../lib/util.ts';
import type { ExtractedFlyer, StoreEvent } from '../extract/extract.ts';
import type { StoreInfo } from '../fetch/types.ts';

/** data/extracted/<店>/<flyer_id>.json をすべて読む（検証を通ったチラシだけが置かれている） */
export function loadExtracted(): ExtractedFlyer[] {
  const root = dataPath('extracted');
  if (!fs.existsSync(root)) return [];
  const out: ExtractedFlyer[] = [];
  for (const store of fs.readdirSync(root).sort()) {
    const dir = path.join(root, store);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith('.json')) continue; // 書き込み途中の .tmp-* は読まない
      const doc = readJson<ExtractedFlyer | null>(path.join(dir, f), null);
      if (doc) out.push(doc);
    }
  }
  return out;
}

/**
 * 商品がその日に有効か。valid_dates は ingest 時に、日付の指定がなければチラシの全期間に展開している
 * （src/extract/extract.ts の ingestExtract）。
 */
export function itemActiveOn(item: { valid_dates: string[] }, date: string): boolean {
  return item.valid_dates.includes(date);
}

/**
 * イベントがその日に有効か。
 * - dates があれば、その日付だけ
 * - dates が空（毎週の繰り返しや「チラシ期間中」）なら、チラシの期間中
 * - チラシに期間がない（通年の掲示物）なら、いつでも
 */
export function eventActiveOn(
  ev: Pick<StoreEvent, 'dates'>,
  date: string,
  flyer: { valid_from: string | null; valid_to: string | null },
): boolean {
  if (ev.dates.length) return ev.dates.includes(date);
  if (flyer.valid_from && flyer.valid_to) return flyer.valid_from <= date && date <= flyer.valid_to;
  return true;
}

/** その店の、その日に有効なチラシのイベント */
export function flyerEventsOn(flyers: ExtractedFlyer[], store: string, date: string): StoreEvent[] {
  return flyers
    .filter((f) => f.flyer.store === store)
    .flatMap((f) => f.events.filter((ev) => eventActiveOn(ev, date, f.flyer)));
}

const nfkc = (s: string) => s.normalize('NFKC');

/**
 * その日に当てはまる、店の決まったお得情報（StoreInfo.recurring_events）を、チラシのイベントと同じ形で返す。
 * - 曜日が合う日だけ
 * - その日のチラシのイベントに skip_if_flyer_mentions の文字列があれば、チラシのほうを優先して返さない
 * - 休業日の判定は呼び出し側で行う
 */
export function recurringEventsOn(
  info: Pick<StoreInfo, 'id' | 'recurring_events'>,
  date: string,
  flyerEvents: Pick<StoreEvent, 'desc' | 'conditions'>[],
): StoreEvent[] {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return (info.recurring_events ?? [])
    .filter((r) => r.weekdays.includes(weekday))
    .filter((r) => {
      const key = r.skip_if_flyer_mentions;
      if (!key) return true;
      return !flyerEvents.some((ev) => nfkc(`${ev.desc} ${ev.conditions ?? ''}`).includes(nfkc(key)));
    })
    .map((r) => ({
      id: `${info.id}-weekly-${r.id}`,
      store: info.id,
      flyer_id: '',
      type: r.type,
      dates: [],
      recurrence: r.recurrence,
      desc: r.desc,
      conditions: r.conditions ?? null,
      store_closed: false,
    }));
}
