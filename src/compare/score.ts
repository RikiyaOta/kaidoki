import type { ExtractedItem } from '../validate/validate.ts';
import { passesDomesticRule } from '../validate/validate.ts';

/** 正解（基準）とモデルの結果を比べた、チラシ1枚分の点数 */
export interface Score {
  expected: number;
  matched: number;
  missed: number;
  extra: number;
  price_ok: number;
  origin_ok: number;
  dates_ok: number;
  /** 基準では国産ルールで除かれるのに、モデルの結果では通ってしまう商品の数 */
  domestic_leaks: number;
  /** 人がチラシと見比べるための、食い違いの一覧 */
  diffs: string[];
}

const norm = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '');

/** 文字の2文字組の重なり（0〜1）。商品名の表記揺れを吸収する */
export function similarity(a: string, b: string): number {
  const [x, y] = [norm(a), norm(b)];
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const grams = new Map<string, number>();
  for (let i = 0; i < x.length - 1; i++) {
    const g = x.slice(i, i + 2);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  let hit = 0;
  for (let i = 0; i < y.length - 1; i++) {
    const g = y.slice(i, i + 2);
    const n = grams.get(g) ?? 0;
    if (n > 0) {
      hit++;
      grams.set(g, n - 1);
    }
  }
  return (2 * hit) / (x.length + y.length - 2);
}

const samePrice = (a: ExtractedItem, b: ExtractedItem) => a.price === b.price && a.price_tax_incl === b.price_tax_incl;
const sameDates = (a: ExtractedItem, b: ExtractedItem) =>
  [...new Set(a.valid_dates)].sort().join() === [...new Set(b.valid_dates)].sort().join();
const fullName = (i: ExtractedItem) => `${i.brand ?? ''}${i.name}`;

const showPrice = (i: ExtractedItem) => `本体${i.price ?? '-'}/税込${i.price_tax_incl ?? '-'}`;
const showOrigin = (i: ExtractedItem) =>
  `${i.origin ?? '表記なし'}（${i.is_domestic === null ? '不明' : i.is_domestic ? '国産' : '外国産'}）`;
const showDates = (i: ExtractedItem) => i.valid_dates.map((d) => d.slice(5)).join(',') || 'なし';

export function scoreItems(expected: ExtractedItem[], actual: ExtractedItem[]): Score {
  // 似ている組から順に1対1で対応づける。同じ商品が日ごとに別の件になるので、価格と日付も手がかりにする
  const pairs: { e: number; a: number; s: number }[] = [];
  expected.forEach((e, ei) =>
    actual.forEach((a, ai) => {
      const name = Math.max(similarity(e.name, a.name), similarity(fullName(e), fullName(a)));
      const priced = samePrice(e, a) && (e.price !== null || e.price_tax_incl !== null);
      if (name < (priced ? 0.3 : 0.5)) return;
      pairs.push({ e: ei, a: ai, s: name + (priced ? 0.2 : 0) + (sameDates(e, a) ? 0.1 : 0) });
    }),
  );
  pairs.sort((x, y) => y.s - x.s);
  const toActual = new Map<number, number>();
  const used = new Set<number>();
  for (const p of pairs) {
    if (toActual.has(p.e) || used.has(p.a)) continue;
    toActual.set(p.e, p.a);
    used.add(p.a);
  }

  const s: Score = {
    expected: expected.length,
    matched: toActual.size,
    missed: expected.length - toActual.size,
    extra: actual.length - used.size,
    price_ok: 0,
    origin_ok: 0,
    dates_ok: 0,
    domestic_leaks: 0,
    diffs: [],
  };
  expected.forEach((e, ei) => {
    const ai = toActual.get(ei);
    if (ai === undefined) {
      s.diffs.push(`漏れ: ${e.name}（${showPrice(e)}、${e.side}）`);
      return;
    }
    const a = actual[ai];
    if (samePrice(e, a)) s.price_ok++;
    else s.diffs.push(`価格: ${e.name} 基準 ${showPrice(e)} → ${showPrice(a)}（${e.side}）`);
    if (e.is_domestic === a.is_domestic) s.origin_ok++;
    else s.diffs.push(`産地: ${e.name} 基準 ${showOrigin(e)} → ${showOrigin(a)}（${e.side}）`);
    if (sameDates(e, a)) s.dates_ok++;
    else s.diffs.push(`日付: ${e.name} 基準 ${showDates(e)} → ${showDates(a)}（${e.side}）`);
    if (!passesDomesticRule(e) && passesDomesticRule(a)) {
      s.domestic_leaks++;
      s.diffs.push(`国産ルールのすり抜け: ${e.name} 基準 ${showOrigin(e)} → ${showOrigin(a)}（${e.side}）`);
    }
  });
  actual.forEach((a, ai) => {
    if (!used.has(ai)) s.diffs.push(`余分: ${a.name}（${showPrice(a)}、${a.side}）`);
  });
  return s;
}
