// 過去の日の商品一覧で好み判定をさせ、モデル名を隠した投票と費用で比べる（docs/compare.md）。
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { addDays, dataPath, jstDate, log, readJson, shortHash, writeJson } from '../lib/util.ts';
import { storeInfo } from '../fetch/stores.ts';
import { itemActiveOn, loadExtracted } from '../data/store.ts';
import type { Item } from '../extract/extract.ts';
import { buildMatchInput, matchPath, toMatchResult, type MatchResult, type Recommendation } from '../match/match.ts';
import { pickTop } from '../site/site-data.ts';
import { claudeSchemaJson } from '../validate/validate.ts';
import { usd } from './cost.ts';
import { Budget, callModel, modelFile, parseLimits, readKey, resolveModels, splitModels } from './runner.ts';
import { renderVotePage, type VoteTopic } from './vote-page.ts';

const DEFAULT_MODELS = ['qwen/qwen4-35b-a3b', 'google/gemma-4-31b-it', 'anthropic/claude-haiku-5.5'];
const CURRENT = '今の Claude（記録）';
const MAX_OUTPUT = 32_000;
/** 比べる日の間隔。続いた日だと商品がほとんど同じになる */
const DAY_STEP = 3;
/** 比べる日を何日前まで探すか */
const LOOKBACK_DAYS = 60;

const matchDir = (...p: string[]) => dataPath('compare', 'match', ...p);
const runPath = (model: string, day: string) => matchDir('runs', modelFile(model), `${day}.json`);

export type Vote = 'want' | 'ok' | 'no';
export interface Votes {
  /** 商品 ID => 投票 */
  items: Record<string, Vote>;
  /** 日 => 選んだ一行トピック（どれもよくなければ null）と、そのときの候補 */
  topics: Record<string, { picked: string | null; options: string[] }>;
}

interface Day {
  day: string;
  prompt: string;
  hash: string;
  dates: string[];
  items: Item[];
  events: string[];
}

interface Run {
  /** 入力が変わったら（好みを書き換えたなど）取り直すための目印 */
  hash: string;
  ok: boolean;
  error?: string;
  usd: number | null;
  seconds: number | null;
  /** 一覧にない商品を答えた数 */
  unknown_ids: number;
  recommendations: Pick<Recommendation, 'item_id' | 'score'>[];
  headlines: { date: string; text: string }[];
}

/** 比べる日を新しい順に選び、その日までに取得したチラシだけで入力を作り直す */
export function pickDays(count: number, today = jstDate()): Day[] {
  const all = loadExtracted();
  const out: Day[] = [];
  for (let back = 0; out.length < count && back <= LOOKBACK_DAYS; back += DAY_STEP) {
    const day = addDays(today, -back);
    const flyers = all.filter((f) => jstDate(new Date(f.flyer.fetched_at)) <= day);
    const { prompt, dates, items, events } = buildMatchInput(day, flyers);
    // その日に有効な商品がなければ、サイトに出るおすすめもないので比べられない
    if (!items.some((it) => itemActiveOn(it, day))) continue;
    out.push({ day, prompt, hash: shortHash(prompt), dates, items, events });
  }
  return out;
}

/** サイトに出る、その日の店ごとの上位の商品 */
export function topItems(day: Day, run: Run): Item[] {
  const scores = new Map(run.recommendations.map((r) => [r.item_id, r.score]));
  const active = day.items
    .filter((it) => itemActiveOn(it, day.day))
    .map((it) => ({ item: it, score: scores.get(it.id) ?? null, price_tax_incl: it.price_tax_incl }));
  return [...new Set(active.map((a) => a.item.store))].flatMap((store) =>
    pickTop(active.filter((a) => a.item.store === store)).map((a) => a.item),
  );
}

const topicOf = (day: Day, run: Run): string | null => run.headlines.find((h) => h.date === day.day)?.text ?? null;

/** preferences.md の「あまり要らないもの」のうち、機械的に見分けられるもの */
export const isUnwanted = (it: Pick<Item, 'category' | 'name'>): boolean =>
  it.category === '酒' || it.category === '惣菜' || /冷凍|おせち/.test(it.name);

/** 一行トピックに書かれた「○円」のうち、その日の商品にもイベントにも見つからないもの */
export function wrongPrices(text: string, items: Item[], events: string[]): number[] {
  const yen = (s: string) =>
    [...s.normalize('NFKC').matchAll(/(\d[\d,]*)\s*円(?!台|以|未満|引|均)/g)].map((m) =>
      Number(m[1].replaceAll(',', '')),
    );
  const known = new Set<number | null>([
    ...items.flatMap((i) => [i.price, i.price_tax_incl, ...yen(i.price_text ?? '')]),
    ...events.flatMap(yen),
  ]);
  return yen(text).filter((n) => !known.has(n));
}

/** 今の Claude が、その日に実際に出した結果 */
function currentRun(day: Day): Run | null {
  const m = readJson<MatchResult | null>(matchPath(day.day), null);
  if (!m) return null;
  const out = readJson<{ total_cost_usd?: number; duration_ms?: number } | null>(
    dataPath('claude-out', `match--${day.day}.json`),
    null,
  );
  return {
    hash: day.hash,
    ok: true,
    usd: out?.total_cost_usd ?? null,
    seconds: out?.duration_ms === undefined ? null : out.duration_ms / 1000,
    unknown_ids: 0,
    recommendations: m.recommendations,
    headlines: m.headlines,
  };
}

function loadRun(model: string, day: Day): Run | null {
  if (model === CURRENT) return currentRun(day);
  const r = readJson<Run | null>(runPath(model, day.day), null);
  return r?.hash === day.hash ? r : null;
}

export function loadVotes(): Votes {
  const v = readJson<Partial<Votes>>(matchDir('votes.json'), {});
  const items = v.items ?? {};
  const topics = v.topics ?? {};
  const valid =
    Object.values(items).every((x) => ['want', 'ok', 'no'].includes(x)) &&
    Object.values(topics).every((t) => (t.picked === null || typeof t.picked === 'string') && Array.isArray(t.options));
  if (!valid) throw new Error('投票のファイルの形が違う（投票画面で保存したファイルを使う）');
  return { items, topics };
}

export function buildMatchReport(models: string[], days: Day[], votes: Votes): string {
  const rows: string[] = [];
  const details: string[] = [];
  for (const model of [CURRENT, ...models]) {
    const runs = days
      .map((day) => ({ day, run: loadRun(model, day) }))
      .filter((x): x is { day: Day; run: Run } => x.run !== null);
    if (runs.length === 0) {
      rows.push(`| ${model} | 未実行 | - | - | - | - | - | - | - | - |`);
      continue;
    }
    details.push(`## ${model}`, '');
    const n = { want: 0, no: 0, voted: 0, shown: 0, unwanted: 0, unknown: 0, topics: 0, wrong: 0, won: 0, judged: 0 };
    let ok = 0;
    for (const { day, run } of runs) {
      details.push(`### ${day.day}`, '');
      if (!run.ok) {
        details.push(`- 失敗: ${run.error}`, '');
        continue;
      }
      ok++;
      n.unknown += run.unknown_ids;
      n.topics += new Set(run.headlines.map((h) => h.date)).size;
      for (const h of run.headlines) {
        const wrong = wrongPrices(
          h.text,
          day.items.filter((it) => itemActiveOn(it, h.date)),
          day.events,
        );
        n.wrong += wrong.length;
        if (wrong.length) details.push(`- 値段違いの可能性（${h.date}）: 「${h.text}」の ${wrong.join('円、')}円`);
      }
      const byId = new Map(day.items.map((it) => [it.id, it]));
      n.unwanted += run.recommendations.filter((r) => {
        const it = byId.get(r.item_id);
        return it !== undefined && isUnwanted(it);
      }).length;
      const topic = topicOf(day, run);
      const tv = votes.topics[day.day];
      if (topic !== null && tv?.options.includes(topic)) {
        n.judged++;
        if (tv.picked === topic) n.won++;
      }
      details.push(`- トピック: ${topic ?? 'なし'}`);
      for (const it of topItems(day, run)) {
        n.shown++;
        const v = votes.items[it.id];
        if (v) n.voted++;
        if (v === 'want') n.want++;
        if (v === 'no') n.no++;
        const mark = v ? { want: '買いたい', ok: 'どちらでも', no: 'いらない' }[v] : '未投票';
        details.push(`- [${mark}] ${storeInfo(it.store).short}: ${it.name}`);
      }
      details.push('');
    }
    const known = <T>(xs: (T | null)[]) => xs.filter((x): x is T => x !== null);
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    const cost = avg(known(runs.map((r) => r.run.usd)));
    const sec = avg(known(runs.map((r) => r.run.seconds)));
    const share = n.voted ? `${n.want}/${n.voted}（${Math.round((n.want / n.voted) * 100)}%）` : '未投票';
    rows.push(
      `| ${[
        model,
        `${ok}/${runs.length}`,
        share + (n.voted && n.voted < n.shown ? `、未投票 ${n.shown - n.voted}` : ''),
        n.voted ? n.no : '-',
        n.judged ? `${n.won}/${n.judged}` : '未投票',
        n.unwanted,
        n.unknown,
        `${n.topics}/${ok * 7}日、値段違い ${n.wrong}`,
        sec === null ? '-' : `${Math.round(sec)}秒`,
        cost === null ? '-' : `${usd(cost)} / ${usd(cost * 30)}`,
      ].join(' | ')} |`,
    );
  }
  return [
    '# 好み判定の比較',
    '',
    `比べた日: ${days.map((d) => d.day).join('、')}`,
    '',
    '| モデル | 成功 | 買いたい | いらない | トピックで選ばれた | 要らない分類 | ない ID | トピック | 時間 | 1回 / 月額 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    '- 買いたい・いらないは、サイトに出る「店ごとの上位5件」への投票。',
    '- 月額は1日1回・30日で計算。チラシが増えた日は追加で動くので、実際は少し多い。今の Claude は API 料金への換算。',
    '',
    ...details,
  ].join('\n');
}

/** 投票画面を作る。どのモデルが出したかは、画面にもファイルの中身にも入れない */
function writeVotePage(models: string[], days: Day[], votes: Votes): number {
  const items = new Map<string, Item>();
  const topics: VoteTopic[] = [];
  for (const day of days) {
    const texts = new Set<string>();
    for (const model of [CURRENT, ...models]) {
      const run = loadRun(model, day);
      if (!run?.ok) continue;
      for (const it of topItems(day, run)) items.set(it.id, it);
      const t = topicOf(day, run);
      if (t) texts.add(t);
    }
    // 並び順からモデルを推測できないように、ハッシュの順に並べる
    const options = [...texts].sort((a, b) => shortHash(day.day, a).localeCompare(shortHash(day.day, b)));
    if (options.length > 1) topics.push({ day: day.day, options });
  }
  const list = [...items.values()].sort((a, b) => shortHash(a.id).localeCompare(shortHash(b.id)));
  const page = renderVotePage(
    list.map((it) => ({
      id: it.id,
      store: storeInfo(it.store).short,
      name: [it.brand, it.name].filter(Boolean).join(' '),
      detail: [it.origin, it.size, it.spec].filter(Boolean).join('・'),
      price:
        it.price_tax_incl !== null
          ? `税込 ${it.price_tax_incl}円`
          : it.price !== null
            ? `本体 ${it.price}円`
            : (it.price_text ?? ''),
      note: [...it.tags, it.time_window, it.limit, it.conditions].filter(Boolean).join('・'),
    })),
    topics,
    votes,
  );
  fs.mkdirSync(matchDir(), { recursive: true });
  fs.writeFileSync(matchDir('vote.html'), page);
  return (
    list.filter((it) => !votes.items[it.id]).length +
    topics.filter((t) => t.options.some((o) => !votes.topics[t.day]?.options.includes(o))).length
  );
}

export async function compareMatchCommand(args: string[]): Promise<number> {
  const { values: o } = parseArgs({
    args,
    options: {
      models: { type: 'string', default: DEFAULT_MODELS.join(',') },
      days: { type: 'string', default: '3' },
      'max-usd': { type: 'string', default: '0.5' },
      report: { type: 'boolean', default: false },
      redo: { type: 'boolean', default: false },
      fresh: { type: 'boolean', default: false },
    },
  });
  const models = splitModels(o.models);
  const { limit, maxUsd } = parseLimits(o.days, o['max-usd'], 'days');
  const votes = loadVotes();
  // 投票やモデルの追加が後日になっても同じ条件で比べられるように、最初に選んだ日と入力を使い続ける
  const saved = readJson<Day[] | null>(matchDir('days.json'), null);
  if (o.report && !saved) throw new Error('まだ比べていない（先に mise run compare:match を実行する）');
  const reuse = saved !== null && (o.report || (!o.fresh && saved.length === limit));
  const days = reuse ? saved : pickDays(limit);
  if (days.length === 0) throw new Error('比べられる日がない（先に mise run pipeline を実行する）');

  if (!o.report) {
    const key = readKey();
    const infos = await resolveModels(models, false);
    if (!reuse) writeJson(matchDir('days.json'), days);
    const budget = new Budget(maxUsd);
    const schema = JSON.parse(claudeSchemaJson('match-output')) as object;
    for (const day of days) {
      // 成功した結果は使い回し、同じ呼び出しに二度払わない
      const todo = infos.filter((m) => o.redo || !loadRun(m.id, day)?.ok);
      await Promise.all(
        todo.map(async (m) => {
          const ids = new Set(day.items.map((it) => it.id));
          const r = await callModel(key, m, budget, {
            label: `compare-match: ${m.id} ${day.day}`,
            content: [{ type: 'text', text: day.prompt }],
            schema,
            estTokens: day.prompt.length * 2,
            maxOutput: MAX_OUTPUT,
            // 本番と同じ検証を通す
            parse: (json) => ({
              result: toMatchResult(json, { today: day.day, dates: day.dates, input_hash: day.hash }, day.items),
              unknown: (json as { recommendations: Recommendation[] }).recommendations.filter(
                (x) => !ids.has(x.item_id),
              ).length,
            }),
          });
          if (!r) return;
          const run: Run = {
            hash: day.hash,
            ok: r.ok,
            ...(r.ok ? {} : { error: r.error }),
            usd: r.usd,
            seconds: r.seconds,
            unknown_ids: r.ok ? r.value.unknown : 0,
            recommendations: r.ok ? r.value.result.recommendations : [],
            headlines: r.ok ? r.value.result.headlines : [],
          };
          writeJson(runPath(m.id, day.day), run);
        }),
      );
    }
    log(`compare-match: 今回の費用 ${usd(budget.spent)}（上限 ${usd(maxUsd)}）`);
    if (infos.some((m) => days.some((d) => !loadRun(m.id, d)))) {
      console.log('予算の上限で送らなかったものがある。続けるなら --max-usd を上げて、もう一度実行する\n');
    }
  }

  const left = writeVotePage(models, days, votes);
  const report = buildMatchReport(models, days, votes);
  fs.writeFileSync(matchDir('match-report.md'), report + '\n');
  console.log(report.split('\n## ')[0].trimEnd());
  console.log('\n商品とトピックの一覧（モデル名が出るので、投票の後に見る）: data/compare/match/match-report.md');
  if (left > 0) {
    console.log(`未投票が ${left} 件ある。次の順に進める:
  open data/compare/match/vote.html
  mise run compare:match -- --votes ~/Downloads/kaidoki-votes.json`);
  }
  return 0;
}
