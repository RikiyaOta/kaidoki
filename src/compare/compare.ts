// 同じチラシを複数のモデルに読ませ、精度と費用を比べる（docs/compare.md）。
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import sharp, { type Sharp } from 'sharp';
import { dataPath, jstDate, log, readJson, writeJson } from '../lib/util.ts';
import type { FlyerMeta } from '../fetch/fetch.ts';
import { extractedPath, renderExtractPrompt, toExtracted, type ExtractedFlyer } from '../extract/extract.ts';
import { claudeSchemaJson, type ExtractedItem } from '../validate/validate.ts';
import { listModels, type ContentPart, type ModelInfo } from './openrouter.ts';
import { Budget, callModel, modelFile, parseLimits, readKey, resolveModels, splitModels } from './runner.ts';
import { scoreItems, type Score } from './score.ts';
import { usd } from './cost.ts';

const DEFAULT_MODELS = [
  'qwen/qwen4-35b-a3b',
  'qwen/qwen3.8-27b',
  'google/gemma-4-31b-it',
  'anthropic/claude-haiku-5.5',
];
const MAX_OUTPUT = 64_000;
/** 全体画像は配置をつかむためだけなので、この長辺まで縮める（細部はタイルで読む） */
const OVERVIEW_PX = 1600;

interface Run {
  model: string;
  flyer_id: string;
  ok: boolean;
  error?: string;
  usd: number;
  input_tokens: number;
  output_tokens: number;
  seconds: number;
  items: ExtractedItem[];
}

const runPath = (model: string, flyerId: string) => dataPath('compare', 'runs', modelFile(model), `${flyerId}.json`);
const truthPath = (flyerId: string) => dataPath('compare', 'truth', `${flyerId}.json`);

/** 抽出済みのチラシを、店が偏らないように新しい順で選ぶ */
export function pickFlyers(limit: number): FlyerMeta[] {
  const root = dataPath('raw');
  if (!fs.existsSync(root)) return [];
  const byStore = fs.readdirSync(root).map((store) =>
    fs
      .readdirSync(path.join(root, store))
      .filter((id) => fs.existsSync(extractedPath(store, id)))
      .map((id) => readJson<FlyerMeta | null>(path.join(root, store, id, 'flyer.json'), null))
      .filter((m): m is FlyerMeta => m !== null)
      .sort((a, b) => b.fetched_at.localeCompare(a.fetched_at)),
  );
  const out: FlyerMeta[] = [];
  for (let i = 0; out.length < limit && byStore.some((l) => l.length > i); i++) {
    for (const l of byStore) if (l[i] && out.length < limit) out.push(l[i]);
  }
  return out;
}

/** 直近30日に取得したチラシの枚数（記録が30日に満たなければ、30日分に引き伸ばす） */
export function flyersPerMonth(now = Date.now()): number {
  const root = dataPath('raw');
  const ages = fs
    .readdirSync(root)
    .flatMap((s) => fs.readdirSync(path.join(root, s)).map((id) => path.join(root, s, id, 'flyer.json')))
    .map((f) => readJson<FlyerMeta | null>(f, null))
    .filter((m): m is FlyerMeta => m !== null)
    .map((m) => (now - Date.parse(m.fetched_at)) / 86_400_000);
  const span = Math.min(30, Math.max(1, ...ages));
  return Math.round((ages.filter((a) => a <= 30).length / span) * 30);
}

async function buildContent(meta: FlyerMeta): Promise<{ content: ContentPart[]; estTokens: number }> {
  const dir = dataPath('raw', meta.store, meta.flyer_id);
  const prompt = renderExtractPrompt(meta, {
    today: jstDate(new Date(meta.fetched_at)),
    image_intro: 'この後に続く画像をすべて読んでください。',
    images: meta.images.map((i) => `- ${i.side}: 全体画像1枚、タイル${i.tiles.length}枚`).join('\n'),
  });
  const content: ContentPart[] = [{ type: 'text', text: prompt }];
  let estTokens = prompt.length * 2;
  const add = async (label: string, img: Sharp) => {
    const { data, info } = await img.jpeg({ quality: 92 }).toBuffer({ resolveWithObject: true });
    content.push({ type: 'text', text: label });
    content.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${data.toString('base64')}` } });
    estTokens += Math.ceil((info.width * info.height) / 500); // 多めの見積もり
  };
  for (const img of meta.images) {
    await add(
      `${img.side}（全体）`,
      sharp(path.join(dir, img.file)).resize({
        width: OVERVIEW_PX,
        height: OVERVIEW_PX,
        fit: 'inside',
        withoutEnlargement: true,
      }),
    );
    for (const [i, t] of img.tiles.entries()) await add(`${img.side}（タイル${i + 1}）`, sharp(path.join(dir, t)));
  }
  return { content, estTokens };
}

async function runOne(key: string, model: ModelInfo, meta: FlyerMeta, budget: Budget): Promise<void> {
  const { content, estTokens } = await buildContent(meta);
  const r = await callModel(key, model, budget, {
    label: `compare: ${model.id} ${meta.flyer_id}`,
    content,
    schema: JSON.parse(claudeSchemaJson('extract-output')) as object,
    estTokens,
    maxOutput: MAX_OUTPUT,
    // 本番と同じ検証を通す。通らなければ、本番でも使えない
    parse: (json) => toExtracted(meta, json).items,
  });
  if (!r) return;
  const { usd, input_tokens, output_tokens, seconds } = r;
  const run: Run = {
    model: model.id,
    flyer_id: meta.flyer_id,
    ok: r.ok,
    ...(r.ok ? {} : { error: r.error }),
    usd,
    input_tokens,
    output_tokens,
    seconds,
    items: r.ok ? r.value : [],
  };
  writeJson(runPath(model.id, meta.flyer_id), run);
}

const pct = (n: number, d: number) => (d === 0 ? '-' : `${Math.round((n / d) * 100)}%`);

export function buildReport(models: string[], flyers: FlyerMeta[], perMonth: number): string {
  const rows: string[] = [];
  const details: string[] = [];
  for (const model of models) {
    const runs = flyers
      .map((f) => readJson<Run | null>(runPath(model, f.flyer_id), null))
      .filter((r): r is Run => r !== null);
    if (runs.length === 0) {
      rows.push(`| ${model} | 未実行 | - | - | - | - | - | - | - | - |`);
      continue;
    }
    const scores: Score[] = [];
    details.push(`## ${model}`, '');
    for (const r of runs) {
      if (!r.ok) {
        details.push(`### ${r.flyer_id}`, '', `- 失敗: ${r.error}`, '');
        continue;
      }
      const s = scoreItems(readJson<ExtractedItem[]>(truthPath(r.flyer_id), []), r.items);
      scores.push(s);
      details.push(
        `### ${r.flyer_id}`,
        '',
        ...(s.diffs.length ? s.diffs.map((d) => `- ${d}`) : ['- 食い違いなし']),
        '',
      );
    }
    const sum = (k: Exclude<keyof Score, 'diffs'>) => scores.reduce((n, s) => n + s[k], 0);
    const avg = (k: 'usd' | 'seconds') => runs.reduce((n, r) => n + r[k], 0) / runs.length;
    rows.push(
      `| ${[
        model,
        `${scores.length}/${runs.length}`,
        pct(sum('matched'), sum('expected')),
        sum('extra'),
        pct(sum('price_ok'), sum('matched')),
        pct(sum('origin_ok'), sum('matched')),
        pct(sum('dates_ok'), sum('matched')),
        sum('domestic_leaks'),
        `${Math.round(avg('seconds'))}秒`,
        `${usd(avg('usd'))} / ${usd(avg('usd') * perMonth)}`,
      ].join(' | ')} |`,
    );
  }
  return [
    '# チラシの読み取りの比較',
    '',
    `チラシ ${flyers.length} 枚。月額は、1か月 ${perMonth} 枚として計算。`,
    '',
    '| モデル | 成功 | 見つけた商品 | 余分 | 価格 | 産地 | 日付 | 国産ルールのすり抜け | 時間 | 1枚 / 月額 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    '- 価格・産地・日付は、見つけた商品のうち基準と一致した割合。',
    '- **基準は今の Claude の結果で、正解とは限らない。** 下の食い違いをチラシと見比べ、基準の誤りは',
    '  `data/compare/truth/<flyer_id>.json` を直してから `mise run compare -- --report` で採点し直す（無料）。',
    '- 月額はチラシの読み取りだけ。好み判定は含まない。',
    '',
    ...details,
  ].join('\n');
}

export async function compareCommand(args: string[]): Promise<number> {
  const { values: o } = parseArgs({
    args,
    options: {
      models: { type: 'string', default: DEFAULT_MODELS.join(',') },
      limit: { type: 'string', default: '3' },
      'max-usd': { type: 'string', default: '0.5' },
      list: { type: 'boolean', default: false },
      report: { type: 'boolean', default: false },
      redo: { type: 'boolean', default: false },
    },
  });
  if (o.list) {
    const m = [...(await listModels()).values()].filter((x) => x.images && x.prompt >= 0);
    m.sort((a, b) => a.prompt + a.completion - (b.prompt + b.completion));
    console.log('| 画像を読めるモデル | 入力 $/100万 | 出力 $/100万 |\n| --- | --- | --- |');
    for (const x of m) console.log(`| ${x.id} | ${(x.prompt * 1e6).toFixed(3)} | ${(x.completion * 1e6).toFixed(3)} |`);
    return 0;
  }

  const models = splitModels(o.models);
  const { limit, maxUsd } = parseLimits(o.limit, o['max-usd'], 'limit');
  // 採点し直すときは、前に比べたチラシ（基準のファイルがあるもの）を全部使う
  const flyers = o.report
    ? pickFlyers(Infinity).filter((f) => fs.existsSync(truthPath(f.flyer_id)))
    : pickFlyers(limit);
  if (flyers.length === 0) throw new Error('抽出済みのチラシがない（先に mise run pipeline を実行する）');
  // 基準は最初に一度だけコピーする。人が直した内容は上書きしない
  for (const f of flyers) {
    if (fs.existsSync(truthPath(f.flyer_id))) continue;
    const doc = readJson<ExtractedFlyer>(extractedPath(f.store, f.flyer_id), null as never);
    writeJson(truthPath(f.flyer_id), doc.items);
  }

  let skipped = false;
  if (!o.report) {
    const key = readKey();
    const infos = await resolveModels(models, true);
    const budget = new Budget(maxUsd);
    for (const f of flyers) {
      // 成功した結果は使い回し、同じ呼び出しに二度払わない
      const todo = infos.filter((m) => o.redo || !readJson<Run | null>(runPath(m.id, f.flyer_id), null)?.ok);
      await Promise.all(todo.map((m) => runOne(key, m, f, budget)));
    }
    skipped = infos.some((m) => flyers.some((f) => !fs.existsSync(runPath(m.id, f.flyer_id))));
    log(`compare: 今回の費用 ${usd(budget.spent)}（上限 ${usd(maxUsd)}）`);
  }

  const report = buildReport(models, flyers, flyersPerMonth());
  fs.writeFileSync(dataPath('compare', 'report.md'), report + '\n');
  console.log(report.split('\n## ')[0].trimEnd());
  console.log('\n食い違いの一覧: data/compare/report.md');
  if (skipped) console.log('予算の上限で送らなかったものがある。続けるなら --max-usd を上げて、もう一度実行する');
  return 0;
}
