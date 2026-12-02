import { lazy, Suspense, useEffect, useState } from 'react'

import { api, ApiError } from '../lib/api'
import { NotFoundPage } from './NotFoundPage'

// (CP-010, FR-027·C-41·AC-189·AC-195) 튜토리얼 콘텐츠 Studio(/studio/scenarios) — 소유자 전용 PC 내부 도구.
// 이 문은 작게(회원 묶음에 남음) 두고, 소유자 확인(GET /api/studio/access)이 통과한 뒤에만 Studio 본체·스타일을 따로 불러옵니다.
// 소유자가 아니면(비로그인·다른 계정·설정 없음) 없는 주소와 같은 404 화면 — Studio가 있다는 사실을 알리지 않음.
// 서비스 메뉴·탭에는 진입점이 없습니다(주소로만).
const Studio = lazy(() => import('../features/studio/StudioRoot'))

type Gate = 'checking' | 'owner' | 'none' | 'error'

export function StudioPage() {
  const [gate, setGate] = useState<Gate>('checking')
  useEffect(() => {
    let alive = true
    api.get('/api/studio/access').then(
      () => alive && setGate('owner'),
      (e: unknown) => alive && setGate(e instanceof ApiError && e.status !== 0 ? 'none' : 'error'),
    )
    return () => {
      alive = false
    }
  }, [])
  if (gate === 'owner')
    return (
      <Suspense fallback={<p style={{ padding: 24 }}>불러오는 중…</p>}>
        <Studio />
      </Suspense>
    )
  if (gate === 'none')
    return (
      <div className="app-column" data-shell="auth">
        <main className="app-main">
          <NotFoundPage />
        </main>
      </div>
    )
  if (gate === 'error') return <p role="alert" style={{ padding: 24 }}>서버에 연결하지 못했습니다. 새로고침해 주세요.</p>
  return <p aria-busy="true" style={{ padding: 24 }} />
}
