import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { StudioPage } from '../../pages/StudioPage'
import { routes } from '../../routes/router'
import { setPersona } from '../auth/devPersona'
import type { Overview } from './content/api'
import { STORAGE_KEY } from './io/io'
import { sampleDoc } from './model/sample'
import { publishedOverview } from './test/fixtures'

// (CP-010) Studio 문(/studio/scenarios) — AC-189(소유자만, 그 밖은 없는 주소와 같은 404 화면), AC-195(지연 로딩·메뉴 진입점 없음),
// AC-188(같은 원본 = Studio API의 DB 콘텐츠). (CP-012) AC-213(DB 단일 원본)·AC-214(빈 DB = 빈 상태)·AC-219(브라우저 데이터 자동 적용 없음)
const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function serve(owner: boolean, overview: Overview = publishedOverview()) {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url
    calls.push(url)
    if (!owner && url.includes('/api/studio')) return json(404, { error: { code: 'http_404', message: 'Not Found', details: null } })
    if (url.endsWith('/api/studio/access')) return json(200, { owner: true, name: '소유자' })
    if (url.endsWith('/api/studio/content')) return json(200, overview)
    return json(404, { error: { code: 'http_404', message: 'Not Found', details: null } })
  })
  return calls
}
const renderStudio = () => {
  const router = createMemoryRouter([{ path: '/studio/scenarios', element: <StudioPage /> }], { initialEntries: ['/studio/scenarios'] })
  render(<RouterProvider router={router} />)
}

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Studio gate', () => {
  it('[AC-189] non-owner (or signed out, or no owner configured) sees the same 404 page as an unknown address; Studio code is not loaded', async () => {
    const calls = serve(false)
    renderStudio()
    expect(await screen.findByText('페이지를 찾을 수 없습니다')).toBeInTheDocument()
    expect(document.querySelector('.studio-root')).toBeNull()
    expect(calls.filter((u) => u.includes('/api/studio'))).toEqual(['/api/studio/access']) // 콘텐츠 요청 없음
  })

  it('[AC-189] [AC-195] [AC-188] [AC-213] owner: Studio loads lazily in its own style scope and shows courses·stages from the DB content only', async () => {
    serve(true)
    renderStudio()
    await waitFor(() => expect(document.querySelector('.studio-root[data-studio]')).not.toBeNull(), { timeout: 5000 })
    const tree = await screen.findByTestId('tree', {}, { timeout: 5000 })
    await waitFor(() => expect(within(tree).getAllByTestId('tree-stage')).toHaveLength(8))
    expect(screen.getAllByText(/왕초급/).length).toBeGreaterThan(0)
    expect(within(tree).queryByText('검증용 샘플')).toBeNull() // 샘플은 DB 과정에 섞이지 않음
    expect(screen.getByTestId('save-status')).toHaveTextContent('브라우저 임시 보관(복구용)')
    // 관리 영역(왼쪽 패널 아래): 첫 스테이지, DB 상태 그대로
    expect(screen.getByTestId('content-panel').dataset.status).toBe('published')
  })

  it('[AC-214] empty DB → empty state (no JSON fallback), courses can be created from 과정 관리', async () => {
    serve(true, { source: 'empty', contents: {} })
    renderStudio()
    expect(await screen.findByTestId('empty-db', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.queryAllByTestId('tree-stage')).toHaveLength(0)
    fireEvent.click(screen.getByTestId('open-courses'))
    expect(screen.getByTestId('course-add')).toBeInTheDocument()
  })

  it('[AC-219] browser data is never applied automatically: recovery is listed for explicit apply, old editor storage is kept and offered for copy', async () => {
    const legacy = sampleDoc()
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(legacy))
    const o = publishedOverview()
    const body = structuredClone(o.contents['starter-1-v1']!.published!.body) as { title: string }
    window.localStorage.setItem('smapsh-studio-recovery-v2:scenario', JSON.stringify({ 'starter-1-v1': { key: 'starter-1-v1', body: { ...body, format: 'scenario-v1', rallies: [], problems: [], title: '복구본 제목' }, base: { version: 1, draftHash: null }, at: '2026-12-03T00:00:00Z', title: '복구본 제목' } }))
    serve(true, o)
    renderStudio()
    const list = await screen.findByTestId('recovery-list', {}, { timeout: 5000 })
    expect(list).toHaveTextContent('자동으로 적용하지 않았습니다')
    await waitFor(() => expect(screen.getAllByTestId('tree-stage')).toHaveLength(8))
    expect(screen.queryByText(/복구본 제목/, { selector: '.tree *' })).toBeNull()
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(JSON.stringify(legacy)) // 이전 저장소는 지우거나 고치지 않음
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(within(list).getByRole('button', { name: /적용/ }))
    await waitFor(() => expect(screen.getAllByText(/복구본 제목/).length).toBeGreaterThan(0))
    expect(screen.getByTestId('content-panel').dataset.status).toContain('unsaved')
    fireEvent.click(screen.getByTestId('open-works'))
    expect(screen.getByTestId('works-legacy')).toBeInTheDocument()
    expect(screen.getByTestId('works-sample')).toBeInTheDocument()
  })

  it('[AC-195] no Studio entry point in the service menus', async () => {
    setPersona('admin')
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }))
    for (const at of ['/tutorial', '/ops', '/me']) {
      const router = createMemoryRouter(routes, { initialEntries: [at] })
      const { unmount } = render(<RouterProvider router={router} />)
      await waitFor(() => expect(document.querySelector('[data-shell]')).not.toBeNull())
      expect(document.querySelector('a[href*="studio"]')).toBeNull()
      expect(document.body.textContent).not.toContain('Studio')
      unmount()
    }
  })
})
