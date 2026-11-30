import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { dataPath, httpGet, jstDate, log, readJson, writeJson } from '../lib/util.ts';
import type { FlyerSource, StoreId } from './types.ts';
import { ADAPTERS, requireStores } from './stores.ts';

export interface SourcesState {
  flyers: Record<string, { store: StoreId; fetched_at: string; image_urls: string[] }>;
}

/** 店ごとの最終チェック結果。サイトの「取得失敗・前回データ」表示に使う */
export interface FetchStatus {
  stores: Record<string, { last_checked: string; ok: boolean; error?: string; last_ok?: string }>;
}

export interface FlyerMeta extends FlyerSource {
  fetched_at: string;
  images: { side: string; file: string; width: number; height: number; tiles: string[] }[];
}

const TILE = 1200;
const OVERLAP = 0.12;

/** 長辺が大きい画像は、重なり付きのタイルに分割する（読み取り精度のため） */
async function makeTiles(file: string): Promise<{ width: number; height: number; tiles: string[] }> {
  const meta = await sharp(file).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (Math.max(width, height) <= 1600) return { width, height, tiles: [] };
  const cols = Math.ceil(width / TILE);
  const rows = Math.ceil(height / TILE);
  const tw = Math.ceil((width / cols) * (1 + OVERLAP));
  const th = Math.ceil((height / rows) * (1 + OVERLAP));
  const tiles: string[] = [];
  const base = file.replace(/\.\w+$/, '');
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const left = Math.min(Math.round((width / cols) * c - (tw - width / cols) / 2), width - tw);
      const top = Math.min(Math.round((height / rows) * r - (th - height / rows) / 2), height - th);
      const out = `${base}.tile-r${r + 1}c${c + 1}.jpg`;
      await sharp(file)
        .extract({
          left: Math.max(0, left),
          top: Math.max(0, top),
          width: Math.min(tw, width),
          height: Math.min(th, height),
        })
        .jpeg({ quality: 92 })
        .toFile(out);
      tiles.push(path.basename(out));
    }
  }
  return { width, height, tiles };
}

async function download(src: FlyerSource, fetchedAt: string): Promise<FlyerMeta> {
  const dir = dataPath('raw', src.store, src.flyer_id);
  fs.mkdirSync(dir, { recursive: true });
  const images: FlyerMeta['images'] = [];
  for (const [i, url] of src.image_urls.entries()) {
    const ext = (url.match(/\.(jpe?g|png)$/i)?.[1] ?? 'jpg').toLowerCase().replace('jpeg', 'jpg');
    const file = path.join(dir, `${String(i + 1).padStart(2, '0')}.${ext}`);
    const buf = Buffer.from(await (await httpGet(url)).arrayBuffer());
    fs.writeFileSync(file, buf);
    const t = await makeTiles(file);
    images.push({ side: src.sides[i] ?? '', file: path.basename(file), ...t });
  }
  const meta: FlyerMeta = { ...src, fetched_at: fetchedAt, images };
  writeJson(path.join(dir, 'flyer.json'), meta);
  return meta;
}

/**
 * 店ごとのチラシページを確認し、未取得のチラシだけ保存する。
 * 戻り値は新しく保存したチラシ（なければ空配列）。
 */
export async function fetchAll(opts: { stores?: StoreId[]; today?: string } = {}): Promise<FlyerMeta[]> {
  requireStores();
  const today = opts.today ?? jstDate();
  const stateFile = dataPath('state', 'sources.json');
  const statusFile = dataPath('state', 'fetch-status.json');
  const state = readJson<SourcesState>(stateFile, { flyers: {} });
  const status = readJson<FetchStatus>(statusFile, { stores: {} });
  const now = new Date().toISOString();
  const added: FlyerMeta[] = [];

  for (const store of opts.stores ?? Object.keys(ADAPTERS)) {
    try {
      const adapter = ADAPTERS[store];
      if (!adapter) throw new Error(`店のアダプタがない: ${store}`);
      const found = await adapter.discover(today);
      log(
        `fetch ${store}: ${found.length} 件のチラシを確認`,
        found.map((f) => f.flyer_id),
      );
      for (const src of found) {
        if (state.flyers[src.flyer_id]) continue;
        const meta = await download(src, now);
        state.flyers[src.flyer_id] = { store, fetched_at: now, image_urls: src.image_urls };
        writeJson(stateFile, state);
        added.push(meta);
        log(`fetch ${store}: 新しいチラシを保存 ${src.flyer_id}（${src.title}）`);
      }
      status.stores[store] = { last_checked: now, ok: true, last_ok: now };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log(`fetch ${store}: 失敗 ${msg}`);
      status.stores[store] = { ...status.stores[store], last_checked: now, ok: false, error: msg };
    }
  }
  writeJson(statusFile, status);
  return added;
}
