import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventActiveOn, itemActiveOn, recurringEventsOn } from './store.ts';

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

const weekly = {
  id: 'store-a',
  recurring_events: [
    {
      id: 'member-monday',
      weekdays: [1],
      type: 'store_discount' as const,
      desc: '会員 10%引き',
      recurrence: '毎週月曜',
      skip_if_flyer_mentions: '10%',
    },
  ],
};

test('決まったお得情報: 曜日が合う日だけ返す', () => {
  // 2026-11-30 は月曜、2026-12-01 は火曜
  const [ev] = recurringEventsOn(weekly, '2026-11-30', []);
  assert.equal(ev?.id, 'store-a-weekly-member-monday');
  assert.equal(ev?.desc, '会員 10%引き');
  assert.equal(ev?.recurrence, '毎週月曜');
  assert.deepEqual(recurringEventsOn(weekly, '2026-12-01', []), []);
  assert.deepEqual(recurringEventsOn({ id: 'store-b' }, '2026-11-30', []), []);
});

test('決まったお得情報: その日のチラシに同じ内容があれば出さない（全角・半角は区別しない）', () => {
  assert.deepEqual(
    recurringEventsOn(weekly, '2026-11-30', [{ desc: '月曜は会員様 全品１０％引き', conditions: null }]),
    [],
  );
  assert.equal(recurringEventsOn(weekly, '2026-11-30', [{ desc: 'ポイント5倍', conditions: null }]).length, 1);
});
