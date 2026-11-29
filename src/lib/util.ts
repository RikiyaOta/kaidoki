import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** リポジトリ（コンテナでは /app）直下の data/ */
export const DATA_DIR = path.resolve(process.env.KAIDOKI_DATA ?? 'data');
export const LOG_DIR = path.resolve(process.env.KAIDOKI_LOGS ?? 'logs');

export const dataPath = (...p: string[]): string => path.join(DATA_DIR, ...p);

const TZ = 'Asia/Tokyo';

/** JST の YYYY-MM-DD */
export function jstDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(d);
}

export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function log(msg: string, extra?: unknown): void {
  const ts = new Date().toLocaleString('sv-SE', { timeZone: TZ });
  const line = `${ts} ${msg}${extra === undefined ? '' : ' ' + JSON.stringify(extra)}`;
  console.error(line);
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, `${jstDate()}.log`), line + '\n');
  } catch {
    // ログが書けなくても処理は続ける
  }
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw e;
  }
}

/** 一時ファイルに書いてから rename（途中で落ちても壊れたファイルを残さない） */
export function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

export function shortHash(...parts: string[]): string {
  return crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 8);
}

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36';

export async function httpGet(url: string, attempts = 3): Promise<Response> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, 'accept-language': 'ja' },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return res;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
  throw lastErr;
}

export async function httpText(url: string): Promise<string> {
  return (await httpGet(url)).text();
}

/** 全角数字を半角に */
export function toHalfWidth(s: string): string {
  return s.replace(/[０-９／]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

/**
 * 「11/21(土)－11/24(火)」「11月21日（土）～11月23日（月）」などから期間を推定する。
 * 年は today に最も近い年を採る。読めなければ null。
 */
export function parseDateRange(text: string, today = jstDate()): { from: string; to: string } | null {
  const t = toHalfWidth(text);
  // 「11/21」「11月21日」、月を省いた「22日」も拾う（月は直前のものを引き継ぐ）
  const re = /(?:(\d{1,2})\s*[/月]\s*(\d{1,2})\s*日?)|(?:(\d{1,2})\s*日)/g;
  const md: [number, number][] = [];
  for (const m of t.matchAll(re)) {
    if (m[1]) md.push([Number(m[1]), Number(m[2])]);
    else if (md.length) md.push([md[md.length - 1][0], Number(m[3])]);
  }
  if (md.length === 0) return null;
  const [fm, fd] = md[0];
  const [tm, td] = md[md.length - 1];
  const from = nearestYear(fm, fd, today);
  let to = nearestYear(tm, td, today);
  if (to < from) to = `${Number(from.slice(0, 4)) + 1}${to.slice(4)}`;
  return { from, to };
}

function nearestYear(m: number, d: number, today: string): string {
  const y = Number(today.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, '0');
  const cands = [y - 1, y, y + 1].map((yy) => `${yy}-${pad(m)}-${pad(d)}`);
  const t = Date.parse(today);
  cands.sort((a, b) => Math.abs(Date.parse(a) - t) - Math.abs(Date.parse(b) - t));
  return cands[0];
}
