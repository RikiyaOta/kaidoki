import fs from 'node:fs';
import path from 'node:path';
import { addDays, dataPath, jstDate, log, readJson, writeJson } from '../lib/util.ts';
import { STORES, storeInfo } from '../fetch/stores.ts';
import { eventActiveOn, flyerEventsOn, loadExtracted, recurringEventsOn } from '../data/store.ts';
import { claudeSchemaJson, passesDomesticRule, schemaErrors } from '../validate/validate.ts';
import { parseClaudeOutput, type ExtractedFlyer, type Item } from '../extract/extract.ts';

export const HORIZON_DAYS = 7;

export interface Recommendation {
  item_id: string;
  score: number;
  reason: string;
}

export interface MatchResult {
  generated_at: string;
  date: string;
  dates: string[];
  input_hash: string;
  recommendations: (Recommendation & { generated_at: string })[];
  headlines: { date: string; text: string }[];
}

export const matchPath = (date: string) => dataPath('recommendations', `${date}.json`);
export const latestMatchPath = () => dataPath('recommendations', 'latest.json');

function horizon(today: string): string[] {
  return Array.from({ length: HORIZON_DAYS }, (_, i) => addDays(today, i));
}

/** 判定対象: 期間内に有効で、国産ルールを通る商品 */
export function candidateItems(today: string, flyers: ExtractedFlyer[] = loadExtracted()): Item[] {
  const dates = new Set(horizon(today));
  return flyers
    .flatMap((f) => f.items)
    .filter((it) => it.valid_dates.some((d) => dates.has(d)))
    .filter(passesDomesticRule);
}

function yen(n: number | null): string {
  return n === null ? '-' : `${n}`;
}

function itemLine(it: Item): string {
  const price =
    it.price !== null || it.price_tax_incl !== null
      ? `${yen(it.price)}/${yen(it.price_tax_incl)}円`
      : (it.price_text ?? '');
  const cond = [it.time_window, it.limit, it.conditions].filter(Boolean).join('・');
  return [
    it.id,
    storeInfo(it.store).short,
    [it.brand, it.name].filter(Boolean).join(' '),
    it.origin ?? '',
    it.size ?? '',
    it.price_text && price !== it.price_text ? `${price}（${it.price_text}）` : price,
    it.valid_dates.map((d) => d.slice(5)).join(','),
    it.tags.join('・'),
    cond,
    it.category,
  ].join(' | ');
}

/** 好み判定の入力（プロンプト）を作る。flyers を渡せば、過去の日の入力も作り直せる */
export function buildMatchInput(
  today: string,
  flyers: ExtractedFlyer[] = loadExtracted(),
): { prompt: string; dates: string[]; items: Item[]; events: string[]; preferences: string } {
  const dates = horizon(today);
  const items = candidateItems(today, flyers);
  const preferences = fs.readFileSync(path.resolve('preferences.md'), 'utf8');
  const events = flyers.flatMap((f) =>
    f.events
      .filter((ev) => dates.some((d) => eventActiveOn(ev, d, f.flyer)))
      .map(
        (ev) =>
          `- ${storeInfo(ev.store).short}: ${ev.desc}（${ev.dates.map((d) => d.slice(5)).join(',') || ev.recurrence || 'チラシ期間中'}）${ev.conditions ? ' ' + ev.conditions : ''}`,
      ),
  );
  // 毎週決まった曜日のお得情報（StoreInfo.recurring_events）。当てはまる日付を添える
  const weekly = new Map<string, { short: string; desc: string; conditions: string | null; dates: string[] }>();
  for (const info of Object.values(STORES)) {
    for (const d of dates) {
      for (const ev of recurringEventsOn(info, d, flyerEventsOn(flyers, info.id, d))) {
        const w = weekly.get(ev.id) ?? { short: info.short, desc: ev.desc, conditions: ev.conditions, dates: [] };
        w.dates.push(d);
        weekly.set(ev.id, w);
      }
    }
  }
  for (const w of weekly.values()) {
    events.push(
      `- ${w.short}: ${w.desc}（${w.dates.map((d) => d.slice(5)).join(',')}）${w.conditions ? ' ' + w.conditions : ''}`,
    );
  }
  const tpl = fs.readFileSync(new URL('../../prompts/match.md', import.meta.url), 'utf8');
  const prompt = tpl
    .replace('{{preferences}}', preferences)
    .replace('{{dates}}', `${dates[0]} 〜 ${dates[dates.length - 1]}`)
    .replace('{{today}}', today)
    .replace('{{items}}', items.map(itemLine).join('\n') || '（なし）')
    .replace('{{events}}', events.join('\n') || '（なし）');
  return { prompt, dates, items, events, preferences };
}

/**
 * 好み判定ジョブを用意する。入力（商品・好み・日付）が前回と同じなら用意しない。
 * 戻り値はジョブ名（不要なら null）。
 */
export function prepareMatch(opts: { today?: string; force?: boolean } = {}): string | null {
  const today = opts.today ?? jstDate();
  const { prompt, dates, items, preferences } = buildMatchInput(today);

  const inputHash = `${today}:${items.map((i) => i.id).join(',')}:${hashText(preferences)}`;
  const prev = readJson<MatchResult | null>(latestMatchPath(), null);
  if (!opts.force && prev?.input_hash === inputHash) {
    log('match: 入力に変化がないので判定をスキップ');
    return null;
  }
  if (items.length === 0) {
    log('match: 対象の商品がありません');
  }

  const job = `match--${today}`;
  const dir = dataPath('claude-in', job);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'prompt.md'), prompt);
  fs.writeFileSync(path.join(dir, 'schema.json'), claudeSchemaJson('match-output'));
  writeJson(path.join(dir, 'meta.json'), { today, dates, input_hash: inputHash });
  return job;
}

/** モデルの出力を検証して保存用の形にする（保存はしない）。使えない出力なら例外 */
export function toMatchResult(
  output: unknown,
  meta: { today: string; dates: string[]; input_hash: string },
  items: Item[],
): MatchResult {
  const errors = schemaErrors('match-output', output);
  if (errors.length) throw new Error(`スキーマ違反: ${errors.slice(0, 10).join(' / ')}`);
  const out = output as { recommendations: Recommendation[]; headlines: { date: string; text: string }[] };

  // 存在しない ID・国産ルール違反・低スコアはここで落とす（LLM の出力を鵜呑みにしない）
  const valid = new Map(items.map((i) => [i.id, i]));
  const now = new Date().toISOString();
  const recs = out.recommendations
    .filter((r) => {
      if (!valid.has(r.item_id)) {
        log(`match: 不明または対象外の ID を除外 ${r.item_id}`);
        return false;
      }
      return r.score >= 3;
    })
    .map((r) => ({ ...r, generated_at: now }));

  return {
    generated_at: now,
    date: meta.today,
    dates: meta.dates,
    input_hash: meta.input_hash,
    recommendations: recs,
    headlines: out.headlines.filter((h) => meta.dates.includes(h.date)),
  };
}

export function ingestMatch(job: string): MatchResult {
  const dir = dataPath('claude-in', job);
  const meta = readJson<{ today: string; dates: string[]; input_hash: string }>(
    path.join(dir, 'meta.json'),
    null as never,
  );
  const items = candidateItems(meta.today);
  const result = toMatchResult(
    parseClaudeOutput(fs.readFileSync(dataPath('claude-out', `${job}.json`), 'utf8')),
    meta,
    items,
  );
  writeJson(matchPath(meta.today), result);
  writeJson(latestMatchPath(), result);
  fs.rmSync(dir, { recursive: true, force: true });
  log(`match ${job}: おすすめ ${result.recommendations.length} 件 / 候補 ${items.length} 件`);
  return result;
}

function hashText(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}
