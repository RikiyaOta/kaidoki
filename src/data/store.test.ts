import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventActiveOn, itemActiveOn } from './store.ts';

const flyer = { valid_from: '2026-11-21', valid_to: '2026-11-23' };

test('商品は valid_dates の日だけ有効', () => {
  assert.equal(itemActiveOn({ valid_dates: ['2026-11-22'] }, '2026-11-22'), true);
  assert.equal(itemActiveOn({ valid_dates: ['2026-11-22'] }, '2026-11-23'), false);
});

test('イベント: dates があればその日だけ、なければチラシの期間中、期間がなければいつでも', () => {
  assert.equal(eventActiveOn({ dates: ['2026-11-22'] }, '2026-11-22', flyer), true);
  assert.equal(eventActiveOn({ dates: ['2026-11-22'] }, '2026-11-21', flyer), false);
  assert.equal(eventActiveOn({ dates: [] }, '2026-11-23', flyer), true);
  assert.equal(eventActiveOn({ dates: [] }, '2026-11-24', flyer), false);
  assert.equal(eventActiveOn({ dates: [] }, '2027-01-01', { valid_from: null, valid_to: null }), true);
});
