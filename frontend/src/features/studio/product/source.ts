// (CP-010) Studio 콘텐츠 읽기: 같은 출처의 Studio API(DB 초안·공개본). 별도 편집기 서버·파일 직접 읽기 없음
import { applyMeta, loadStudioSnapshot } from './save'
import type { ProductSnapshot } from './sync'

export async function loadProductSnapshot(): Promise<{ snap: ProductSnapshot; live: boolean }> {
  return { snap: await loadStudioSnapshot(), live: true }
}
export { applyMeta }
