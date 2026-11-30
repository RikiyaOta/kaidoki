import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkItem, claudeSchemaJson, passesDomesticRule, schemaErrors, type ExtractedItem } from './validate.ts';

const base: ExtractedItem = {
  name: '大根',
  brand: null,
  origin: '石川・千葉産',
  is_domestic: true,
  spec: null,
  size: '1本',
  price: 199,
  price_tax_incl: 214,
  price_text: null,
  valid_dates: ['2026-11-22'],
  time_window: '開店〜17:00',
  limit: 'お一人様2本限り',
  conditions: null,
  discount_type: 'price',
  tags: ['超目玉'],
  category: '野菜',
  excluded_stores: [],
  side: '片面',
};
const period = { from: '2026-11-21', to: '2026-11-22' };

test('正常な商品は ok', () => {
  assert.deepEqual(checkItem(base, period), { ok: true, warnings: [] });
});

test('税率 10% も許容し、ずれは警告のみ', () => {
  assert.equal(checkItem({ ...base, price: 1000, price_tax_incl: 1100 }, period).warnings.length, 0);
  const r = checkItem({ ...base, price: 199, price_tax_incl: 300 }, period);
  assert.equal(r.ok, true);
  assert.equal(r.warnings.length, 1);
});

test('価格なし・期間外の日付は不採用', () => {
  assert.equal(checkItem({ ...base, price: null, price_tax_incl: null }, period).ok, false);
  assert.equal(checkItem({ ...base, price_text: '3割引', price: null, price_tax_incl: null }, period).ok, true);
  assert.equal(checkItem({ ...base, valid_dates: ['2026-12-25'] }, period).ok, false);
  assert.equal(checkItem({ ...base, valid_dates: ['11/22'] }, period).ok, false);
});

test('国産ルール', () => {
  assert.equal(passesDomesticRule({ category: '野菜', is_domestic: true }), true);
  assert.equal(passesDomesticRule({ category: '野菜', is_domestic: null }), false);
  assert.equal(passesDomesticRule({ category: '肉', is_domestic: false }), false);
  assert.equal(passesDomesticRule({ category: '加工食品', is_domestic: null }), true);
  assert.equal(passesDomesticRule({ category: '加工食品', is_domestic: false }), false);
});

test('抽出スキーマ', () => {
  const ok = {
    flyer: { valid_from: '2026-11-21', valid_to: '2026-11-22', store_scope_note: '' },
    items: [base],
    events: [],
  };
  assert.deepEqual(schemaErrors('extract-output', ok), []);
  assert.ok(schemaErrors('extract-output', { ...ok, items: [{ ...base, category: '肉類' }] }).length > 0);
});

test('claude に渡すスキーマには $schema と $id を入れない（claude が 2020-12 のメタスキーマを読めないため）', () => {
  for (const name of ['extract-output', 'match-output']) {
    const s = JSON.parse(claudeSchemaJson(name));
    assert.equal(s.$schema, undefined);
    assert.equal(s.$id, undefined);
    assert.equal(s.type, 'object');
  }
});
