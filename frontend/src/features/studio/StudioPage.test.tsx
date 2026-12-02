import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { StudioPage } from '../../pages/StudioPage'
import { routes } from '../../routes/router'
import { setPersona } from '../auth/devPersona'

// (CP-010) Studio 문(/studio/scenarios) — AC-189(소유자만, 그 밖은 없는 주소와 같은 404 화면), AC-195(지연 로딩·메뉴 진입점 없음),
// AC-188(r21: 같은 원본 = Studio API의 DB 콘텐츠를 불러와 과정·스테이지·문제가 보임)
const DIR = path.resolve(__dirname, '../../../../backend/app/modules/tutorial')
const registry = JSON.parse(readFileSync(path.join(DIR, 'stage_registry.json'), 'utf8'))
const files = readdirSync(path.join(DIR, 'content')).filter((f) => f.endsWith('.json'))
const contents: Record<string, unknown> = { registry: { published: { version: 1, hash: 'r1', body: registry }, draft: null } }
for (const f of files) {
  const body = JSON.parse(readFileSync(path.join(DIR, 'content', f), 'utf8'))
  contents[body.id] = { published: { version: 1, hash: `h-${body.id}`, body }, draft: null }
}
const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function serve(owner: boolean) {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url
    calls.push(url)
    if (!owner && url.includes('/api/studio')) return json(404, { error: { code: 'http_404', message: 'Not Found', details: null } })
    if (url.endsWith('/api/studio/access')) return json(200, { owner: true, name: '소유자' })
    if (url.endsWith('/api/studio/content')) return json(200, { source: 'db', contents })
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

  it('[AC-189] [AC-195] [AC-188] owner: Studio loads lazily in its own style scope and shows courses·stages from the DB content', async () => {
    serve(true)
    renderStudio()
    await waitFor(() => expect(document.querySelector('.studio-root[data-studio]')).not.toBeNull(), { timeout: 5000 })
    expect(await screen.findByText('Studio 콘텐츠로 시작합니다', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByText(/DB 콘텐츠\(Studio\)/)).toBeInTheDocument()
    expect(screen.getAllByText(/왕초급/).length).toBeGreaterThan(0)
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
