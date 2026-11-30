import fs from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { addDays } from '../lib/util.ts';

const ajv = new Ajv2020({ allErrors: true, strict: false });
(addFormats as unknown as (a: Ajv2020) => void)(ajv);

export function loadSchema(name: string): object {
  return JSON.parse(fs.readFileSync(new URL(`../../schemas/${name}.schema.json`, import.meta.url), 'utf8'));
}

/**
 * claude の --json-schema に渡す形のスキーマ（JSON 文字列）。
 * claude は draft 2020-12 のメタスキーマを持っていないので、$schema があると
 * 「no schema with key or ref ...」で起動に失敗する。$schema と $id を外して渡す
 * （中身は 2020-12 固有の機能を使っていないので、どの版として読まれても同じ意味になる）。
 * 結果の検証は、このファイルの Ajv2020 で元のスキーマを使って行う。
 */
export function claudeSchemaJson(name: string): string {
  const { $schema: _s, $id: _i, ...rest } = loadSchema(name) as Record<string, unknown>;
  return JSON.stringify(rest);
}

export function schemaErrors(name: string, value: unknown): string[] {
  const validate = ajv.getSchema(`kaidoki/${name}`) ?? ajv.compile(loadSchema(name));
  if (validate(value)) return [];
  return (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message}`);
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
export const FRESH_CATEGORIES = ['野菜', '果物', '肉', '魚'] as const;

export interface ExtractedItem {
  name: string;
  brand: string | null;
  origin: string | null;
  is_domestic: boolean | null;
  spec: string | null;
  size: string | null;
  price: number | null;
  price_tax_incl: number | null;
  price_text: string | null;
  valid_dates: string[];
  time_window: string | null;
  limit: string | null;
  conditions: string | null;
  discount_type: string;
  tags: string[];
  category: string;
  excluded_stores: string[];
  side: string;
}

export interface ItemCheck {
  ok: boolean;
  warnings: string[];
}

/**
 * 商品1件の整合チェック。致命的なもの（ok=false）は採用しない。
 * - 価格がまったく無い
 * - 日付の形式が不正、またはチラシ期間から大きく外れる
 * 税込と本体の比率のずれは警告だけ（チラシ側の表記揺れもあるため）。
 */
export function checkItem(item: ExtractedItem, period: { from: string | null; to: string | null }): ItemCheck {
  const warnings: string[] = [];
  let ok = true;

  if (item.price === null && item.price_tax_incl === null && !item.price_text) {
    warnings.push('価格がない');
    ok = false;
  }
  if (item.price !== null && item.price_tax_incl !== null && item.price > 0) {
    const r = item.price_tax_incl / item.price;
    const near = (rate: number) => Math.abs(item.price_tax_incl! - Math.floor(item.price! * rate)) <= 2;
    if (!near(1.08) && !near(1.1)) warnings.push(`税込/本体の比率が不自然 (${r.toFixed(3)})`);
  }
  const bad = item.valid_dates.filter((d) => !YMD.test(d) || Number.isNaN(Date.parse(d)));
  if (bad.length) {
    warnings.push(`日付の形式が不正: ${bad.join(',')}`);
    ok = false;
  }
  if (period.from && period.to) {
    const lo = addDays(period.from, -1);
    const hi = addDays(period.to, 1);
    const out = item.valid_dates.filter((d) => YMD.test(d) && (d < lo || d > hi));
    if (out.length) {
      warnings.push(`チラシ期間外の日付: ${out.join(',')}`);
      ok = false;
    }
  }
  if (item.valid_dates.length === 0 && period.from && period.to) {
    warnings.push('valid_dates が空（チラシ全期間とみなす）');
  }
  return { ok, warnings };
}

/**
 * 国産ルール（表示前に必ず通す）:
 * - 明記された外国産（is_domestic === false）はどのカテゴリでも除外
 * - 生鮮品（野菜・果物・肉・魚）は国産（is_domestic === true）のみ
 * - 産地表記のない加工品などは表示する
 */
export function passesDomesticRule(item: { category: string; is_domestic: boolean | null }): boolean {
  if (item.is_domestic === false) return false;
  if ((FRESH_CATEGORIES as readonly string[]).includes(item.category)) return item.is_domestic === true;
  return true;
}
