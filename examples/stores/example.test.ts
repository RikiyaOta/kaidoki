import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { info, parse } from './example-a.ts';

const fx = (name: string) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

test('サンプルの店: 見出しと画像のある枠だけをチラシとして拾う', () => {
  const flyers = parse(fx('example-a.html'), info, '2026-11-20');
  assert.equal(flyers.length, 1);
  const [f] = flyers;
  assert.equal(f.store, 'example-a');
  assert.deepEqual(f.image_urls, [
    'https://example.com/uploads/2026/11/flyer-omote.jpg',
    'https://example.com/uploads/2026/11/flyer-ura.jpg',
  ]);
  assert.deepEqual(f.sides, ['表面', '裏面']);
  assert.deepEqual(f.period_hint, { from: '2026-11-21', to: '2026-11-23' });
  assert.match(f.flyer_id, /^example-a-20261121-[0-9a-f]{8}$/);
});
