import { defineConfig } from 'astro/config';
import path from 'node:path';

// data/site/site-data.json を読み、data/dist に静的サイトを出力する
const dataDir = path.resolve(process.env.KAIDOKI_DATA ?? path.join(import.meta.dirname, '..', 'data'));

export default defineConfig({
  output: 'static',
  outDir: path.join(dataDir, 'dist'),
  trailingSlash: 'ignore',
  build: { format: 'directory', inlineStylesheets: 'always' },
  devToolbar: { enabled: false },
  // 読み取り専用のコンテナでもビルドできるよう、キャッシュは書ける場所へ
  ...(process.env.KAIDOKI_CACHE ? { cacheDir: path.join(process.env.KAIDOKI_CACHE, 'astro') } : {}),
  vite: {
    ...(process.env.KAIDOKI_CACHE ? { cacheDir: path.join(process.env.KAIDOKI_CACHE, 'vite') } : {}),
    define: { 'import.meta.env.KAIDOKI_DATA': JSON.stringify(dataDir) },
  },
});
