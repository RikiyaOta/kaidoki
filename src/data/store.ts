import fs from 'node:fs';
import path from 'node:path';
import { dataPath, readJson } from '../lib/util.ts';
import type { ExtractedFlyer, StoreEvent } from '../extract/extract.ts';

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
