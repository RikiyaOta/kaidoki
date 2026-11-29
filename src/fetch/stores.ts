import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { StoreAdapter, StoreId, StoreInfo } from './types.ts';

/**
 * 店のアダプタを読み込む。
 * 既定は <リポジトリ>/local/stores/*.ts（gitignore）。KAIDOKI_STORES_DIR で変えられる（テストやサンプル用）。
 * 店の情報を公開リポジトリに置かないための仕組み（docs/stores.md）。
 */
export const STORES_DIR = path.resolve(
  process.env.KAIDOKI_STORES_DIR ?? new URL('../../local/stores', import.meta.url).pathname,
);

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

async function load(dir: string): Promise<Record<StoreId, StoreAdapter>> {
  if (!fs.existsSync(dir)) return {};
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.startsWith('_'))
    .sort();
  const adapters: StoreAdapter[] = [];
  for (const f of files) {
    const mod = (await import(pathToFileURL(path.join(dir, f)).href)) as Partial<StoreAdapter>;
    if (!mod.info || typeof mod.discover !== 'function') {
      throw new Error(`${path.join(dir, f)}: info と discover を export していない`);
    }
    if (!ID_RE.test(mod.info.id)) throw new Error(`${f}: 店の ID が不正（${mod.info.id}）`);
    adapters.push({ info: mod.info, discover: mod.discover });
  }
  adapters.sort((a, b) => (a.info.order ?? 0) - (b.info.order ?? 0) || a.info.id.localeCompare(b.info.id));
  const out: Record<StoreId, StoreAdapter> = {};
  for (const a of adapters) {
    if (out[a.info.id]) throw new Error(`店の ID が重複している: ${a.info.id}`);
    out[a.info.id] = a;
  }
  return out;
}

/** 読み込んだ店のアダプタ（ID => アダプタ）。並び順はサイトの表示順 */
export const ADAPTERS: Record<StoreId, StoreAdapter> = await load(STORES_DIR);

/** 店の情報（ID => 情報） */
export const STORES: Record<StoreId, StoreInfo> = Object.fromEntries(
  Object.entries(ADAPTERS).map(([id, a]) => [id, a.info]),
);

/** 店の情報を引く。読み込んでいない店（アダプタを消した店の古いデータなど）は ID をそのまま名前にする */
export function storeInfo(id: StoreId): StoreInfo {
  return STORES[id] ?? { id, name: id, short: id, theme: 'green', flyer_page: '' };
}

export function requireStores(): void {
  if (Object.keys(ADAPTERS).length === 0) {
    throw new Error(`店のアダプタがない（${STORES_DIR}）。docs/stores.md を見て用意する`);
  }
}
