import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { scoreItems, similarity } from './score.ts';
import type { ExtractedItem } from '../validate/validate.ts';

const item = (o: Partial<ExtractedItem> & { name: string }): ExtractedItem => ({
  brand: null,
  origin: null,
  is_domestic: null,
  spec: null,
  size: null,
  price: null,
  price_tax_incl: null,
  price_text: null,
  valid_dates: ['2026-11-21'],
  time_window: null,
  limit: null,
  conditions: null,
  discount_type: 'price',
  tags: [],
  category: 'その他',
  excluded_stores: [],
  side: '表面',
  ...o,
});
const daikon = item({
  name: '大根',
  origin: '千葉産',
  is_domestic: true,
  price: 199,
  price_tax_incl: 214,
  category: '野菜',
});
const beef = item({
  name: '牛バラ肉',
  origin: 'アメリカ産',
  is_domestic: false,
  price: 158,
  price_tax_incl: 170,
  category: '肉',
});
const tofu = item({ name: '絹ごし豆腐', price: 68, price_tax_incl: 73, category: '日配' });

test('採点: 同じなら満点、表記揺れは同じ商品とみなす', () => {
  const s = scoreItems([daikon, beef, tofu], [{ ...tofu, name: '絹ごし とうふ' }, beef, daikon]);
  assert.deepEqual(
    [s.matched, s.missed, s.extra, s.price_ok, s.origin_ok, s.dates_ok, s.domestic_leaks],
    [3, 0, 0, 3, 3, 3, 0],
  );
  assert.ok(similarity('ﾊﾞﾅﾅ', 'バナナ') === 1);
});

test('採点: 漏れ・余分・価格・日付の違いを数える', () => {
  const s = scoreItems(
    [daikon, beef],
    [{ ...daikon, price: 139, valid_dates: ['2026-11-22'] }, item({ name: 'みかん', price: 380 })],
  );
  assert.deepEqual([s.matched, s.missed, s.extra, s.price_ok, s.dates_ok], [1, 1, 1, 0, 0]);
  assert.equal(s.diffs.length, 4);
});

test('採点: 外国産を国産と読み違えたら、国産ルールのすり抜けとして数える', () => {
  assert.equal(scoreItems([beef], [{ ...beef, origin: '国産', is_domestic: true }]).domestic_leaks, 1);
  assert.equal(scoreItems([daikon], [{ ...daikon, is_domestic: false }]).domestic_leaks, 0);
});

test('採点: 日ごとに価格が違う同じ商品を取り違えない', () => {
  const day2 = { ...daikon, price: 99, price_tax_incl: 106, valid_dates: ['2026-11-22'] };
  const s = scoreItems([daikon, day2], [day2, daikon]);
  assert.deepEqual([s.matched, s.price_ok, s.dates_ok], [2, 2, 2]);
});

/** 偽の OpenRouter と架空のチラシで、コマンドを最初から最後まで動かす */
async function setup() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'kaidoki-compare-'));
  const id = 'example-a-20261121-test';
  const raw = path.join(data, 'raw/example-a', id);
  fs.mkdirSync(raw, { recursive: true });
  await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#fff' } })
    .jpeg()
    .toFile(`${raw}/01.jpg`);
  await sharp({ create: { width: 1100, height: 1000, channels: 3, background: '#fff' } })
    .jpeg()
    .toFile(`${raw}/t1.jpg`);
  const write = (f: string, v: unknown) => {
    fs.mkdirSync(path.dirname(path.join(data, f)), { recursive: true });
    fs.writeFileSync(path.join(data, f), JSON.stringify(v));
  };
  write(`raw/example-a/${id}/flyer.json`, {
    store: 'example-a',
    flyer_id: id,
    title: 'テスト',
    source_url: '',
    image_urls: [],
    sides: ['表面'],
    period_hint: { from: '2026-11-21', to: '2026-11-23' },
    store_scope_note: '',
    fetched_at: new Date().toISOString(),
    images: [{ side: '表面', file: '01.jpg', width: 2000, height: 1000, tiles: ['t1.jpg'] }],
  });
  write(`extracted/example-a/${id}.json`, { items: [daikon, beef] });
  write('claude-out/extract--example-a--x.json', {
    total_cost_usd: 0.4,
    usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 7 },
  });
  write('claude-out/match--2026-11-21.json', { total_cost_usd: 0.1, usage: { input_tokens: 50, output_tokens: 3 } });

  const requests: { model: string; messages: { content: { type: string }[] }[]; provider: object }[] = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/models') {
      const m = (mid: string, price: string) => ({
        id: mid,
        pricing: { prompt: price, completion: price },
        architecture: { input_modalities: ['text', 'image'] },
      });
      res.end(JSON.stringify({ data: [m('t/good', '0.0000001'), m('t/bad', '0.0000001'), m('t/pricey', '0.001')] }));
      return;
    }
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const r = JSON.parse(body) as (typeof requests)[number];
      requests.push(r);
      assert.equal(req.headers.authorization, 'Bearer test-key');
      const out = {
        flyer: { valid_from: '2026-11-21', valid_to: '2026-11-23', store_scope_note: '' },
        items: [daikon, { ...beef, is_domestic: true }],
        events: [],
      };
      const text = r.model === 't/good' ? JSON.stringify(out) : '{"items": "壊れた出力"}';
      const send = (o: object) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      res.write(': OPENROUTER PROCESSING\n\n');
      send({ choices: [{ delta: { content: text.slice(0, 9) } }] });
      send({ choices: [{ delta: { content: text.slice(9) }, finish_reason: 'stop' }] });
      send({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 200, cost: 0.002 } });
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const cli = (args: string[], stdin = 'test-key') =>
    new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
      const p = spawn(process.execPath, [new URL('../cli.ts', import.meta.url).pathname, ...args], {
        env: {
          ...process.env,
          KAIDOKI_DATA: data,
          KAIDOKI_LOGS: path.join(data, 'logs'),
          KAIDOKI_STORES_DIR: new URL('../../examples/stores', import.meta.url).pathname,
          KAIDOKI_OPENROUTER_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        },
      });
      let [out, err] = ['', ''];
      p.stdout.on('data', (c) => (out += c));
      p.stderr.on('data', (c) => (err += c));
      p.on('close', (code) => resolve({ code, out, err }));
      p.stdin.end(stdin);
    });
  const close = () => {
    server.close();
    fs.rmSync(data, { recursive: true, force: true });
  };
  return { data, id, requests, cli, close };
}

test('compare と ai-cost を、偽の API で通しで動かす', async (t) => {
  const s = await setup();
  t.after(s.close);

  const cost = await s.cli(['ai-cost']);
  assert.match(cost.out, /\| チラシの読み取り \| 1 \| 100 \| 7 \| \$0\.4000 /);
  assert.match(cost.out, /\| 合計 \| 2 \| 150 \| 10 \| \$0\.5000 /);

  // 良いモデルは採点され、壊れた出力は失敗になり、高いモデルは予算の上限で送られない
  const args = ['compare', '--models', 't/good,t/bad,t/pricey', '--max-usd', '0.05'];
  const r = await s.cli(args);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\| t\/good \| 1\/1 \| 100% \| 0 \| 100% \| 50% \| 100% \| 1 \|.*\$0\.0020/);
  assert.match(r.out, /\| t\/bad \| 0\/1 \|/);
  assert.match(r.out, /\| t\/pricey \| 未実行 \|/);
  assert.match(r.err, /t\/pricey .*予算の上限のため送らない/);
  assert.deepEqual(s.requests.map((q) => q.model).sort(), ['t/bad', 't/good']);
  assert.equal(s.requests[0].messages[0].content.filter((c) => c.type === 'image_url').length, 2);
  assert.deepEqual(s.requests[0].provider, { require_parameters: true, data_collection: 'deny' });
  assert.doesNotMatch(r.out + r.err, /test-key/);

  // 2回目は、成功したものを送り直さない
  await s.cli(args);
  assert.equal(s.requests.filter((q) => q.model === 't/good').length, 1);

  // 基準を直して --report すると、送らずに採点が変わる
  const before = s.requests.length;
  fs.writeFileSync(
    path.join(s.data, `compare/truth/${s.id}.json`),
    JSON.stringify([daikon, { ...beef, is_domestic: true }]),
  );
  const again = await s.cli(['compare', '--models', 't/good', '--report'], '');
  assert.match(again.out, /\| t\/good \| 1\/1 \| 100% \| 0 \| 100% \| 100% \| 100% \| 0 \|/);
  assert.equal(s.requests.length, before);

  const noKey = await s.cli(['compare', '--models', 't/good'], '');
  assert.equal(noKey.code, 1);
  assert.match(noKey.err, /OPENROUTER_API_KEY が未登録/);
});
