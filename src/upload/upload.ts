import fs from 'node:fs';
import { dataPath, log } from '../lib/util.ts';
import { signRequest } from './sigv4.ts';

/**
 * data/site/site-data.json を R2 のバケット（既定 kaidoki-data）に置く。
 * サイトのビルドとデプロイは GitHub Actions が行う（.github/workflows/deploy.yml）。
 *
 * 認証情報は、コンテナの /run/secrets/r2_credentials（ホストでは local/r2.json。chmod 600）から読む。
 *   { "account_id": "...", "access_key_id": "...", "secret_access_key": "...", "bucket": "kaidoki-data" }
 * このキーは kaidoki-data のオブジェクトの読み書きしかできない（docs/operations.md）。
 */
export interface R2Credentials {
  account_id: string;
  access_key_id: string;
  secret_access_key: string;
  bucket?: string;
}

export const SITE_DATA_KEY = 'site-data.json';

export function loadCredentials(file = process.env.KAIDOKI_R2_CREDENTIALS ?? '/run/secrets/r2_credentials'): R2Credentials | null {
  if (!fs.existsSync(file)) return null;
  const c = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<R2Credentials>;
  for (const k of ['account_id', 'access_key_id', 'secret_access_key'] as const) {
    if (!c[k]) throw new Error(`R2 の認証情報に ${k} がない`);
  }
  return c as R2Credentials;
}

export async function upload(): Promise<number> {
  const creds = loadCredentials();
  if (!creds) {
    log('upload: R2 の認証情報がない（local/r2.json）。アップロードをスキップ');
    return 1;
  }
  const file = dataPath('site', 'site-data.json');
  if (!fs.existsSync(file)) {
    log('upload: data/site/site-data.json がない（先に site-data）');
    return 1;
  }
  const body = fs.readFileSync(file);
  const bucket = creds.bucket ?? 'kaidoki-data';
  const url = new URL(`https://${creds.account_id}.r2.cloudflarestorage.com/${bucket}/${SITE_DATA_KEY}`);
  const headers = signRequest({
    method: 'PUT',
    url,
    body,
    headers: { 'content-type': 'application/json' },
    credentials: { accessKeyId: creds.access_key_id, secretAccessKey: creds.secret_access_key },
  });
  delete headers.host; // fetch が付ける
  const res = await fetch(url, { method: 'PUT', headers, body });
  if (!res.ok) {
    // 応答の本文は R2 のエラーコードだけなので、そのままログに出してよい
    log(`upload: 失敗 HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    return 1;
  }
  log(`upload: ${bucket}/${SITE_DATA_KEY} を更新（${body.length} バイト）`);
  return 0;
}
