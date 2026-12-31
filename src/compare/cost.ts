import fs from 'node:fs';
import { dataPath } from '../lib/util.ts';

/** claude の --output-format json のうち、費用に関わる部分 */
interface ClaudeOut {
  total_cost_usd?: number;
  usage?: {
    input_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
    output_tokens?: number;
  };
}

export interface UsageTotal {
  runs: number;
  usd: number;
  input: number;
  output: number;
}

/** data/claude-out に残っている実行結果から、使用量と API 料金での換算額を集計する */
export function claudeUsage(): { extract: UsageTotal; match: UsageTotal; days: number } | null {
  const dir = dataPath('claude-out');
  if (!fs.existsSync(dir)) return null;
  const zero = (): UsageTotal => ({ runs: 0, usd: 0, input: 0, output: 0 });
  const total = { extract: zero(), match: zero() };
  const times: number[] = [];
  for (const f of fs.readdirSync(dir)) {
    const kind = /^(extract|match)--.*\.json$/.exec(f)?.[1] as 'extract' | 'match' | undefined;
    if (!kind) continue;
    const out = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')) as ClaudeOut;
    if (out.total_cost_usd === undefined) continue;
    const u = out.usage ?? {};
    const t = total[kind];
    t.runs++;
    t.usd += out.total_cost_usd;
    t.input += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    t.output += u.output_tokens ?? 0;
    times.push(fs.statSync(`${dir}/${f}`).mtimeMs);
  }
  if (times.length === 0) return null;
  const days = Math.floor((Math.max(...times) - Math.min(...times)) / 86_400_000) + 1;
  return { ...total, days };
}

export const usd = (n: number): string => `$${n.toFixed(n < 1 ? 4 : 2)}`;

export function aiCost(): string {
  const u = claudeUsage();
  if (!u) return 'data/claude-out に費用の記録がない（先に mise run pipeline を実行する）';
  const row = (label: string, t: UsageTotal) =>
    `| ${label} | ${t.runs} | ${t.input.toLocaleString('en-US')} | ${t.output.toLocaleString('en-US')} | ${usd(t.usd)} | ${usd((t.usd / u.days) * 30)} |`;
  const sum: UsageTotal = {
    runs: u.extract.runs + u.match.runs,
    usd: u.extract.usd + u.match.usd,
    input: u.extract.input + u.match.input,
    output: u.extract.output + u.match.output,
  };
  return [
    `# 今の Claude の使用量（記録 ${u.days} 日分を API 料金に換算）`,
    '',
    '| 処理 | 回数 | 入力トークン | 出力トークン | 換算額 | 30日あたり |',
    '| --- | --- | --- | --- | --- | --- |',
    row('チラシの読み取り', u.extract),
    row('好み判定', u.match),
    row('合計', sum),
    '',
    '- 換算額は Claude Code が記録した概算。サブスクで動かしている間は請求されない。',
    '- 同じ日にやり直した好み判定と、失敗した実行は記録に残らないので、実際はこれより多いことがある。',
    ...(u.days < 7 ? ['- 記録が7日未満なので、30日あたりの値はあまり当てにならない。'] : []),
  ].join('\n');
}
