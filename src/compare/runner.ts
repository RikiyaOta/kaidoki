// 読み取りと好み判定の比較で共通に使う、予算の管理とモデルの呼び出し。
import fs from 'node:fs';
import { log } from '../lib/util.ts';
import { chat, ChatError, listModels, type ContentPart, type ModelInfo } from './openrouter.ts';
import { usd } from './cost.ts';

/** 送る前に、最悪の費用を足しても上限を超えないかを確かめる */
export class Budget {
  spent = 0;
  reserved = 0;
  readonly max: number;
  constructor(max: number) {
    this.max = max;
  }
  reserve(worst: number): boolean {
    if (this.spent + this.reserved + worst > this.max) return false;
    this.reserved += worst;
    return true;
  }
  settle(worst: number, actual: number): void {
    this.reserved -= worst;
    this.spent += actual;
  }
}

export interface Usage {
  usd: number;
  input_tokens: number;
  output_tokens: number;
  seconds: number;
}

export type CallResult<T> = Usage & ({ ok: true; value: T } | { ok: false; error: string });

export interface CallOptions<T> {
  /** ログに出す名前 */
  label: string;
  content: ContentPart[];
  schema: object;
  estTokens: number;
  maxOutput: number;
  /** 出力の JSON を検証して使う形にする。使えなければ例外 */
  parse: (json: unknown) => T;
}

/** モデルを1回呼ぶ。予算の上限を超えそうなら送らずに null を返す */
export async function callModel<T>(
  key: string,
  model: ModelInfo,
  budget: Budget,
  o: CallOptions<T>,
): Promise<CallResult<T> | null> {
  const maxTokens = Math.min(o.maxOutput, model.max_output ?? o.maxOutput);
  const worst = o.estTokens * model.prompt + maxTokens * model.completion;
  if (!budget.reserve(worst)) {
    log(
      `${o.label} 予算の上限のため送らない（最大 ${usd(worst)}、使用済み ${usd(budget.spent)} / ${usd(budget.max)}）`,
    );
    return null;
  }
  const start = Date.now();
  const usage: Usage = { usd: 0, input_tokens: 0, output_tokens: 0, seconds: 0 };
  let charged: number | null = null;
  let result: { ok: true; value: T } | { ok: false; error: string };
  try {
    const r = await chat(key, model, o.content, o.schema, maxTokens);
    charged = usage.usd = r.usd;
    usage.input_tokens = r.input_tokens;
    usage.output_tokens = r.output_tokens;
    result = { ok: true, value: o.parse(JSON.parse(r.text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))) };
  } catch (e) {
    if (e instanceof ChatError && e.usd !== null) charged = usage.usd = e.usd;
    result = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  usage.seconds = Math.round((Date.now() - start) / 1000);
  // 通信が切れたなどで費用が分からないときは、最大額を使ったものとして予算から引く
  budget.settle(worst, charged ?? worst);
  log(`${o.label} ${result.ok ? '成功' : `失敗: ${result.error}`} ${usd(usage.usd)} ${usage.seconds}秒`);
  return { ...usage, ...result };
}

/** 標準入力から API キーを受け取る（scripts/compare.sh がキーチェーンから渡す） */
export function readKey(): string {
  const key = fs.readFileSync(0, 'utf8').trim();
  if (!key) throw new Error('OPENROUTER_API_KEY が未登録（mise run secrets:set -- OPENROUTER_API_KEY）');
  return key;
}

export async function resolveModels(ids: string[], needImages: boolean): Promise<ModelInfo[]> {
  const known = await listModels();
  return ids.map((id) => {
    const m = known.get(id);
    if (!m) throw new Error(`OpenRouter にないモデル: ${id}（mise run compare -- --list で確認）`);
    if (needImages && !m.images) throw new Error(`画像を読めないモデル: ${id}`);
    return m;
  });
}

export function parseLimits(limit: string, maxUsd: string, limitName: string): { limit: number; maxUsd: number } {
  const [l, m] = [Number(limit), Number(maxUsd)];
  if (!Number.isInteger(l) || l < 1) throw new Error(`--${limitName} は1以上の整数で指定する`);
  if (!(m > 0)) throw new Error('--max-usd は0より大きい数で指定する');
  return { limit: l, maxUsd: m };
}

export const splitModels = (s: string): string[] =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

export const modelFile = (model: string): string => model.replace(/[^\w.-]/g, '_');
