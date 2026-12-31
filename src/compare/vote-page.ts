import type { Votes } from './compare-match.ts';

export interface VoteItem {
  id: string;
  store: string;
  name: string;
  detail: string;
  price: string;
  note: string;
}

export interface VoteTopic {
  day: string;
  options: string[];
}

/**
 * 投票画面（1つの HTML ファイル。通信しない）。
 * 商品名などはチラシやモデルから来た信頼しない文字列なので、必ず textContent で入れる。
 */
export function renderVotePage(items: VoteItem[], topics: VoteTopic[], votes: Votes): string {
  const data = JSON.stringify({ items, topics, votes }).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>好み判定の投票</title>
<style>
  body { font: 16px/1.6 system-ui, sans-serif; max-width: 640px; margin: 0 auto; padding: 16px 16px 96px; background: #faf6ee; color: #2e2721; }
  h1 { font-size: 22px; margin: 8px 0; }
  h2 { font-size: 18px; margin: 32px 0 8px; }
  .card { background: #fff; border: 1px solid #e3dac9; border-radius: 12px; padding: 12px 14px; margin: 10px 0; }
  .card.done { background: #f3f7ef; }
  .name { font-weight: 700; overflow-wrap: anywhere; }
  .sub { font-size: 14px; color: #6a5d50; overflow-wrap: anywhere; }
  .buttons { display: flex; gap: 8px; margin-top: 8px; }
  .buttons.column { flex-direction: column; }
  button { font: inherit; flex: 1; min-height: 44px; padding: 6px 10px; border: 1px solid #b9ab97; border-radius: 8px; background: #fff; color: inherit; cursor: pointer; }
  .column button { text-align: left; }
  button[aria-pressed="true"] { background: #2f6b3a; border-color: #2f6b3a; color: #fff; }
  button:focus-visible { outline: 3px solid #c96a1b; outline-offset: 2px; }
  footer { position: fixed; inset: auto 0 0; background: #fff; border-top: 1px solid #e3dac9; padding: 10px 16px; display: flex; gap: 12px; align-items: center; justify-content: center; }
  footer button { flex: none; background: #2f6b3a; color: #fff; border-color: #2f6b3a; }
</style>
</head>
<body>
<h1>どれを買いたい？</h1>
<p>AI が選んだ商品です。どの AI が選んだかは出していません。値段と中身だけで決めてください。</p>
<h2>商品</h2>
<div id="items"></div>
<h2>一行トピック</h2>
<p>その日の買い物の役に立つものを、1つ選んでください。</p>
<div id="topics"></div>
<footer><span id="left" role="status"></span><button id="save" type="button">保存</button></footer>
<script id="data" type="application/json">${data}</script>
<script>
const { items, topics, votes } = JSON.parse(document.getElementById('data').textContent);
const KEY = 'kaidoki-votes';
try {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  Object.assign(votes.items, saved.items);
  Object.assign(votes.topics, saved.topics);
} catch {}
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const topicDone = (t) => t.options.every((o) => votes.topics[t.day]?.options.includes(o));
const refresh = [];
function update() {
  try { localStorage.setItem(KEY, JSON.stringify(votes)); } catch {}
  for (const f of refresh) f();
  const left = items.filter((i) => !votes.items[i.id]).length + topics.filter((t) => !topicDone(t)).length;
  document.getElementById('left').textContent = left ? '残り ' + left + ' 件' : 'すべて投票しました';
}
function choices(card, column, list, current, choose) {
  const box = el('div', column ? 'buttons column' : 'buttons');
  const buttons = list.map(([value, label]) => {
    const b = el('button', '', label);
    b.type = 'button';
    b.onclick = () => { choose(value); update(); };
    box.append(b);
    return [value, b];
  });
  card.append(box);
  refresh.push(() => {
    const c = current();
    card.classList.toggle('done', c !== undefined);
    for (const [value, b] of buttons) b.setAttribute('aria-pressed', String(value === c));
  });
}
for (const i of items) {
  const card = el('div', 'card');
  card.append(el('div', 'name', i.name + '　' + i.price));
  card.append(el('div', 'sub', [i.store, i.detail, i.note].filter(Boolean).join(' ／ ')));
  choices(card, false, [['want', '買いたい'], ['ok', 'どちらでも'], ['no', 'いらない']],
    () => votes.items[i.id], (v) => { votes.items[i.id] = v; });
  document.getElementById('items').append(card);
}
for (const t of topics) {
  const card = el('div', 'card');
  card.append(el('div', 'name', t.day));
  choices(card, true, [...t.options.map((o) => [o, o]), [null, 'どれもよくない']],
    () => (topicDone(t) ? votes.topics[t.day].picked : undefined),
    (v) => { votes.topics[t.day] = { picked: v, options: t.options }; });
  document.getElementById('topics').append(card);
}
document.getElementById('save').onclick = () => {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(votes, null, 2)], { type: 'application/json' }));
  a.download = 'kaidoki-votes.json';
  a.click();
};
update();
</script>
</body>
</html>
`;
}
