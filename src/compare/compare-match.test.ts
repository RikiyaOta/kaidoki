import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { isUnwanted, wrongPrices } from './compare-match.ts';
import type { Item } from '../extract/extract.ts';
import { addDays, jstDate } from '../lib/util.ts';

const it = (o: Partial<Item>) => ({ price: null, price_tax_incl: null, price_text: null, ...o }) as Item;

test('一行トピックの値段を、その日の商品とイベントに照らす', () => {
  const items = [it({ price: 199, price_tax_incl: 214 }), it({ price_text: '2点で500円' })];
  assert.deepEqual(wrongPrices('大根199円、税込214円、2点500円', items, []), []);
  assert.deepEqual(wrongPrices('大根１９９円、みかん1,280円', items, []), [1280]);
  assert.deepEqual(wrongPrices('100円台の野菜、2000円以上で5%引き、50円引き', items, []), []);
  assert.deepEqual(wrongPrices('300円セール', items, ['- 店: 300円セール']), []);
});

test('要らない分類を見分ける', () => {
  assert.ok(isUnwanted({ category: '酒', name: 'ビール' }));
  assert.ok(isUnwanted({ category: '加工食品', name: '冷凍うどん' }));
  assert.ok(!isUnwanted({ category: '野菜', name: '大根' }));
});

test('compare-match を、偽の API で通しで動かす', async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'kaidoki-match-'));
  const today = jstDate();
  const write = (f: string, v: unknown) => {
    fs.mkdirSync(path.dirname(path.join(data, f)), { recursive: true });
    fs.writeFileSync(path.join(data, f), JSON.stringify(v));
  };
  const read = (f: string) => fs.readFileSync(path.join(data, f), 'utf8');
  const F = 'example-a-test';
  const item = (n: number, o: object) => ({
    id: `${F}-${n}`,
    store: 'example-a',
    flyer_id: F,
    brand: null,
    origin: '千葉産',
    is_domestic: true,
    spec: null,
    size: null,
    price: 100 * n,
    price_tax_incl: 108 * n,
    price_text: null,
    valid_dates: [today],
    time_window: null,
    limit: null,
    conditions: null,
    tags: [],
    category: '野菜',
    ...o,
  });
  const flyer = (id: string, fetched: string, items: object[]) => ({
    flyer: {
      store: 'example-a',
      flyer_id: id,
      valid_from: today,
      valid_to: today,
      fetched_at: fetched,
      source_url: '',
    },
    items,
    events: [],
  });
  write(
    `extracted/example-a/${F}.json`,
    flyer(F, `${today}T00:00:00+09:00`, [
      item(1, { name: '大根</script><b>' }),
      item(2, { name: 'ビール', category: '酒' }),
      item(3, { name: '外国の肉', category: '肉', is_domestic: false }),
    ]),
  );
  // まだ取得していなかったはずのチラシは、入力に入れない
  write(
    'extracted/example-a/future.json',
    flyer('future', `${addDays(today, 1)}T09:00:00+09:00`, [item(9, { name: '未来の商品' })]),
  );
  write(`recommendations/${today}.json`, {
    recommendations: [{ item_id: `${F}-1`, score: 5 }],
    headlines: [{ date: today, text: '今の記録のトピック' }],
  });
  write(`claude-out/match--${today}.json`, { total_cost_usd: 0.1, duration_ms: 30_000 });

  const requests: { model: string; messages: { content: { text: string }[] }[]; response_format: object }[] = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/models') {
      const m = (id: string, p: string) => ({ id, pricing: { prompt: p, completion: p } });
      res.end(JSON.stringify({ data: [m('t/a', '0.0000001'), m('t/bad', '0.0000001'), m('t/pricey', '0.001')] }));
      return;
    }
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const r = JSON.parse(body) as (typeof requests)[number];
      requests.push(r);
      const rec = (n: number, score: number) => ({ item_id: `${F}-${n}`, score, reason: 'x' });
      const out = {
        // 2 は酒、3 は外国産（一覧にない扱い）、1 点数範囲外は t/bad だけ
        recommendations: r.model === 't/a' ? [rec(1, 4), rec(2, 5), rec(3, 5)] : [rec(1, 9)],
        headlines: [{ date: today, text: '大根が777円' }],
      };
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(out) }, finish_reason: 'stop' }] })}\n\n`,
      );
      res.end(
        `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 9, completion_tokens: 9, cost: 0.002 } })}\n\n`,
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.close();
    fs.rmSync(data, { recursive: true, force: true });
  });
  const cli = (args: string[]) =>
    new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
      const p = spawn(process.execPath, [new URL('../cli.ts', import.meta.url).pathname, 'compare-match', ...args], {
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
      p.stdin.on('error', () => {}); // --report は標準入力を読まずに終わる
      p.stdin.end('test-key');
    });

  const args = ['--models', 't/a,t/bad,t/pricey', '--max-usd', '0.05'];
  const r = await cli(args);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\| 今の Claude（記録） \| 1\/1 \| 未投票 .*30秒 \| \$0\.1000 \/ \$3\.00 \|/);
  // 酒を1件薦め、一覧にない ID が1件、値段違いが1件
  assert.match(
    r.out,
    /\| t\/a \| 1\/1 \| 未投票 \| - \| 未投票 \| 1 \| 1 \| 1\/7日、値段違い 1 \|.*\$0\.0020 \/ \$0\.0600/,
  );
  assert.match(r.out, /\| t\/bad \| 0\/1 \|/);
  assert.match(r.out, /\| t\/pricey \| 未実行 \|/);
  assert.match(r.err, /t\/pricey .*予算の上限のため送らない/);
  const prompt = requests[0].messages[0].content[0].text;
  assert.match(prompt, /大根/);
  assert.doesNotMatch(prompt, /未来の商品|外国の肉/);
  assert.doesNotMatch(JSON.stringify(requests[0].response_format), /minimum|maximum/);

  // 投票画面にモデル名を出さず、チラシの文字列で HTML を壊されない
  const page = read('compare/match/vote.html');
  assert.doesNotMatch(page, /t\/a|Claude/);
  assert.equal(page.match(/<\/script>/g)?.length, 2);

  // 成功したものは送り直さない
  await cli(args);
  assert.equal(requests.filter((q) => q.model === 't/a').length, 1);

  // 後からチラシが増えても、最初の入力のまま採点する
  write(
    'extracted/example-a/late.json',
    flyer('late', `${today}T00:00:00+09:00`, [item(8, { name: '後から来た商品' })]),
  );

  // 投票すると、送らずに採点に反映される
  const before = requests.length;
  write('compare/match/votes.json', {
    items: { [`${F}-1`]: 'want', [`${F}-2`]: 'no' },
    topics: { [today]: { picked: '今の記録のトピック', options: ['今の記録のトピック', '大根が777円'] } },
  });
  const v = await cli(['--models', 't/a', '--report']);
  assert.match(v.out, /\| 今の Claude（記録） \| 1\/1 \| 1\/1（100%） \| 0 \| 1\/1 \|/);
  assert.match(v.out, /\| t\/a \| 1\/1 \| 1\/2（50%） \| 1 \| 0\/1 \|/);
  assert.doesNotMatch(v.out, /未投票が/);
  assert.equal(requests.length, before);
});
