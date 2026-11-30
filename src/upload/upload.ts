import fs from 'node:fs';
import { dataPath, log } from '../lib/util.ts';
import { PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';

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

export function loadCredentials(
  file = process.env.KAIDOKI_R2_CREDENTIALS ?? '/run/secrets/r2_credentials',
): R2Credentials | null {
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
  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${creds.account_id}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: creds.access_key_id, secretAccessKey: creds.secret_access_key },
    // R2 は SDK 既定のチェックサム（CRC32 など）の一部に対応していないので、必要なときだけ付ける
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  try {
    await client.send(
      new PutObjectCommand({ Bucket: bucket, Key: SITE_DATA_KEY, Body: body, ContentType: 'application/json' }),
    );
  } catch (e) {
    // R2 のエラーはコードと HTTP ステータスだけをログに出す（認証情報は含まれない）
    if (e instanceof S3ServiceException) {
      log(`upload: 失敗 HTTP ${e.$metadata.httpStatusCode ?? '?'} ${e.name}`);
      return 1;
    }
    throw e;
  } finally {
    client.destroy();
  }
  log(`upload: ${bucket}/${SITE_DATA_KEY} を更新（${body.length} バイト）`);
  return 0;
}
