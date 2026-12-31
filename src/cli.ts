// kaidoki のコマンド入口。パイプラインの各ステップをコンテナから呼ぶ。
import { log } from './lib/util.ts';
import type { StoreId } from './fetch/types.ts';

const [cmd = 'help', ...args] = process.argv.slice(2);

const commands: Record<string, (args: string[]) => Promise<number>> = {
  /** チラシページを見るだけ（保存しない） */
  async discover(a) {
    const { ADAPTERS, requireStores } = await import('./fetch/stores.ts');
    const { jstDate } = await import('./lib/util.ts');
    requireStores();
    const stores: StoreId[] = a.length ? a : Object.keys(ADAPTERS);
    for (const s of stores) {
      const adapter = ADAPTERS[s];
      if (!adapter) throw new Error(`店のアダプタがない: ${s}`);
      console.log(JSON.stringify(await adapter.discover(jstDate()), null, 2));
    }
    return 0;
  },

  /** 新しいチラシを取得する。新規がなければ終了コード 3 */
  async fetch(a) {
    const { fetchAll } = await import('./fetch/fetch.ts');
    const added = await fetchAll({ stores: a.length ? a : undefined });
    console.log(JSON.stringify(added.map((f) => `${f.store}/${f.flyer_id}`)));
    return added.length ? 0 : 3;
  },

  /** 未抽出のチラシごとに claude ジョブを用意し、ジョブ名を1行ずつ出す */
  async 'prepare-extract'() {
    const { prepareExtract } = await import('./extract/extract.ts');
    for (const j of prepareExtract()) console.log(j);
    return 0;
  },

  async 'ingest-extract'(a) {
    const { ingestExtract } = await import('./extract/extract.ts');
    ingestExtract(a[0]);
    return 0;
  },

  /** 好み判定ジョブを用意する（入力が前回と同じなら何も出さない）。--force で必ず用意 */
  async 'prepare-match'(a) {
    const { prepareMatch } = await import('./match/match.ts');
    const job = prepareMatch({ force: a.includes('--force') });
    if (job) console.log(job);
    return 0;
  },

  async 'ingest-match'(a) {
    const { ingestMatch } = await import('./match/match.ts');
    ingestMatch(a[0]);
    return 0;
  },

  /** サイト用のデータ（data/site/site-data.json）を作る */
  async 'site-data'() {
    const { buildSiteData } = await import('./site/site-data.ts');
    buildSiteData();
    return 0;
  },

  /** サイト用のデータを R2 に置く（uploader コンテナから）。ビルドとデプロイは GitHub Actions */
  async upload() {
    const { upload } = await import('./upload/upload.ts');
    return upload();
  },

  /** 今の Claude の使用量を、API 料金に換算して表示する（通信なし） */
  async 'ai-cost'() {
    const { aiCost } = await import('./compare/cost.ts');
    console.log(aiCost());
    return 0;
  },

  /** 同じチラシを複数のモデルに読ませて比べる（OpenRouter。API キーは標準入力から） */
  async compare(a) {
    const { compareCommand } = await import('./compare/compare.ts');
    return compareCommand(a);
  },

  /** 過去の日の商品一覧で、好み判定のモデルを比べる（OpenRouter。API キーは標準入力から） */
  async 'compare-match'(a) {
    const { compareMatchCommand } = await import('./compare/compare-match.ts');
    return compareMatchCommand(a);
  },

  async help() {
    console.log(`usage: node src/cli.ts <command>
  discover [store...]   チラシページを確認（保存しない）
  fetch [store...]      新しいチラシを取得（新規なしは exit 3）
  prepare-extract       抽出ジョブを用意（data/claude-in/）
  ingest-extract <job>  抽出結果を検証して保存
  prepare-match         好み判定ジョブを用意
  ingest-match <job>    好み判定の結果を保存
  site-data             サイト用データを生成
  upload                サイト用データを R2 に置く
  ai-cost               今の Claude の使用量を API 料金に換算
  compare [options]     チラシを読むモデルを比べる（docs/compare.md）
  compare-match [options]  好み判定のモデルを比べる（docs/compare.md）`);
    return 0;
  },
};

const fn = commands[cmd];
if (!fn) {
  console.error(`unknown command: ${cmd}`);
  process.exit(64);
}
try {
  process.exitCode = await fn(args);
} catch (e) {
  log(`${cmd}: エラー ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  process.exitCode = 1;
}
