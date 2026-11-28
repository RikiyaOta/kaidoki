import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signRequest } from './sigv4.ts';

// AWS の公式ドキュメントの例（S3 の GET Object、Range ヘッダー付き）と同じ署名になることを確かめる
// https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
test('SigV4: AWS の例と同じ署名になる', () => {
  const h = signRequest({
    method: 'GET',
    url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
    body: '',
    headers: { range: 'bytes=0-9' },
    credentials: { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' },
    region: 'us-east-1',
    now: new Date('2013-05-24T00:00:00Z'),
  });
  assert.equal(
    h.authorization,
    'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
      'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
      'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
  );
});
