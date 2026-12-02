// 제품 콘텐츠 읽기(읽기 전용). 개발 서버면 최신 파일, 아니면 빌드 시점 스냅숏
import bundled from 'virtual:product-content'

import type { ProductSnapshot } from './sync'

export const bundledSnapshot = bundled as ProductSnapshot

export async function loadProductSnapshot(): Promise<{ snap: ProductSnapshot; live: boolean }> {
  try {
    const r = await fetch('/__product-content', { cache: 'no-store' })
    if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) return { snap: (await r.json()) as ProductSnapshot, live: true }
  } catch { /* 정적 빌드 등: 스냅숏 사용 */ }
  return { snap: bundledSnapshot, live: false }
}
