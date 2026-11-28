// 店のアダプタのサンプル（架空の店）。読み方は example-a と同じ。
import { httpText, jstDate } from '../../src/lib/util.ts';
import type { FlyerSource, StoreInfo } from '../../src/fetch/types.ts';
import { parse } from './example-a.ts';

export const info: StoreInfo = {
  id: 'example-c',
  name: 'あおぞらコープ 北店',
  short: 'あおぞらコープ',
  theme: 'blue',
  flyer_page: 'https://example.com/c/flyers/',
  order: 3,
};

export async function discover(today: string = jstDate()): Promise<FlyerSource[]> {
  return parse(await httpText(info.flyer_page), info, today);
}
