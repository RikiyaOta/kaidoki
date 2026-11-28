// 店のアダプタのサンプル（架空の店）。読み方は example-a と同じ。
import { httpText, jstDate } from '../../src/lib/util.ts';
import type { FlyerSource, StoreInfo } from '../../src/fetch/types.ts';
import { parse } from './example-a.ts';

export const info: StoreInfo = {
  id: 'example-b',
  name: 'あかね屋 本店',
  short: 'あかね屋',
  theme: 'orange',
  flyer_page: 'https://example.com/b/flyers/',
  order: 2,
};

export async function discover(today: string = jstDate()): Promise<FlyerSource[]> {
  return parse(await httpText(info.flyer_page), info, today);
}
