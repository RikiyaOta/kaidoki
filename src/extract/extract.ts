import fs from 'node:fs';
import path from 'node:path';
import { dataPath, jstDate, log, readJson, writeJson } from '../lib/util.ts';
import type { StoreId } from '../fetch/types.ts';
import { storeInfo } from '../fetch/stores.ts';
import type { FlyerMeta } from '../fetch/fetch.ts';
import { checkItem, claudeSchemaJson, schemaErrors, type ExtractedItem } from '../validate/validate.ts';

/** claude コンテナから見た data/raw のパス */
const CLAUDE_RAW = '/work/raw';

export interface Item extends ExtractedItem {
  id: string;
  store: StoreId;
  flyer_id: string;
  warnings?: string[];
}

export interface StoreEvent {
  id: string;
  store: StoreId;
  flyer_id: string;
  type: string;
  dates: string[];
  recurrence: string | null;
  desc: string;
  conditions: string | null;
  store_closed: boolean;
}

export interface ExtractedFlyer {
  flyer: {
    store: StoreId;
    flyer_id: string;
    title: string;
    source_url: string;
    image_urls: string[];
    sides: string[];
    valid_from: string | null;
    valid_to: string | null;
    store_scope_note: string;
    fetched_at: string;
    extracted_at: string;
  };
  items: Item[];
  events: StoreEvent[];
  rejected: { item: ExtractedItem; warnings: string[] }[];
}

export const extractedPath = (store: string, flyerId: string) => dataPath('extracted', store, `${flyerId}.json`);
const jobName = (store: string, flyerId: string) => `extract--${store}--${flyerId}`;

function renderTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? '');
}

/** まだ抽出していないチラシごとに claude のジョブ（prompt.md と schema.json）を用意する */
export function prepareExtract(): string[] {
  const tpl = fs.readFileSync(new URL('../../prompts/extract.md', import.meta.url), 'utf8');
  const schema = claudeSchemaJson('extract-output');
  const jobs: string[] = [];
  const rawRoot = dataPath('raw');
  if (!fs.existsSync(rawRoot)) return jobs;

  for (const store of fs.readdirSync(rawRoot)) {
    for (const flyerId of fs.readdirSync(path.join(rawRoot, store))) {
      const metaFile = path.join(rawRoot, store, flyerId, 'flyer.json');
      if (!fs.existsSync(metaFile) || fs.existsSync(extractedPath(store, flyerId))) continue;
      const meta = readJson<FlyerMeta>(metaFile, null as unknown as FlyerMeta);
      const images = meta.images
        .map((img) => {
          const dir = `${CLAUDE_RAW}/${store}/${flyerId}`;
          const tiles = img.tiles.map((t) => `  - タイル: ${dir}/${t}`).join('\n');
          return `- ${img.side}（全体 ${img.width}x${img.height}）: ${dir}/${img.file}${tiles ? '\n' + tiles : ''}`;
        })
        .join('\n');
      const prompt = renderTemplate(tpl, {
        store_name: storeInfo(store).name,
        title: meta.title,
        period_hint: meta.period_hint
          ? `${meta.period_hint.from} 〜 ${meta.period_hint.to}`
          : '不明（通年の掲示物の可能性）',
        today: jstDate(),
        images,
      });
      const job = jobName(store, flyerId);
      const dir = dataPath('claude-in', job);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'prompt.md'), prompt);
      fs.writeFileSync(path.join(dir, 'schema.json'), schema);
      jobs.push(job);
    }
  }
  return jobs;
}

/** claude の --output-format json の出力から構造化結果を取り出す */
export function parseClaudeOutput(raw: string): unknown {
  const out = JSON.parse(raw) as { is_error?: boolean; result?: string; structured_output?: unknown; subtype?: string };
  if (out.is_error)
    throw new Error(`claude がエラーを返しました: ${out.subtype ?? ''} ${String(out.result ?? '').slice(0, 300)}`);
  if (out.structured_output !== undefined) return out.structured_output;
  const text = String(out.result ?? '')
    .trim()
    .replace(/^```(?:json)?\s*|\s*```$/g, '');
  return JSON.parse(text);
}

/** 抽出結果を検証し、ID を振って data/extracted に保存する */
export function ingestExtract(job: string): ExtractedFlyer {
  const [, store, flyerId] = job.split('--') as [string, StoreId, string];
  const meta = readJson<FlyerMeta>(dataPath('raw', store, flyerId, 'flyer.json'), null as unknown as FlyerMeta);
  const raw = fs.readFileSync(dataPath('claude-out', `${job}.json`), 'utf8');
  const result = parseClaudeOutput(raw) as {
    flyer: { valid_from: string | null; valid_to: string | null; store_scope_note: string };
    items: ExtractedItem[];
    events: Omit<StoreEvent, 'id' | 'store' | 'flyer_id'>[];
  };

  const errors = schemaErrors('extract-output', result);
  if (errors.length) throw new Error(`スキーマ違反 ${job}: ${errors.slice(0, 10).join(' / ')}`);

  const period = {
    from: result.flyer.valid_from ?? meta.period_hint?.from ?? null,
    to: result.flyer.valid_to ?? meta.period_hint?.to ?? null,
  };
  const items: Item[] = [];
  const rejected: ExtractedFlyer['rejected'] = [];
  for (const it of result.items) {
    const chk = checkItem(it, period);
    if (!chk.ok) {
      rejected.push({ item: it, warnings: chk.warnings });
      continue;
    }
    // 日付指定がなければチラシ全期間
    const valid_dates =
      it.valid_dates.length || !period.from || !period.to ? it.valid_dates : expand(period.from, period.to);
    items.push({
      ...it,
      valid_dates,
      id: `${flyerId}-${String(items.length + 1).padStart(3, '0')}`,
      store,
      flyer_id: flyerId,
      ...(chk.warnings.length ? { warnings: chk.warnings } : {}),
    });
  }
  if (items.length === 0 && result.events.length === 0) throw new Error(`商品もイベントも取れませんでした ${job}`);
  if (rejected.length > Math.max(3, result.items.length * 0.3)) {
    throw new Error(`不採用の商品が多すぎます ${job}: ${rejected.length}/${result.items.length}`);
  }

  const doc: ExtractedFlyer = {
    flyer: {
      store,
      flyer_id: flyerId,
      title: meta.title,
      source_url: meta.source_url,
      image_urls: meta.image_urls,
      sides: meta.sides,
      valid_from: period.from,
      valid_to: period.to,
      store_scope_note: result.flyer.store_scope_note || meta.store_scope_note,
      fetched_at: meta.fetched_at,
      extracted_at: new Date().toISOString(),
    },
    items,
    events: result.events.map((e, i) => ({ ...e, id: `${flyerId}-ev${i + 1}`, store, flyer_id: flyerId })),
    rejected,
  };
  writeJson(extractedPath(store, flyerId), doc);
  fs.rmSync(dataPath('claude-in', job), { recursive: true, force: true });
  log(`extract ${job}: 商品 ${items.length} 件・イベント ${doc.events.length} 件（不採用 ${rejected.length} 件）`);
  return doc;
}

function expand(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 62; d = new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10))
    out.push(d);
  return out;
}
