import fs from 'node:fs'
import path from 'node:path'

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LessonStudio } from './LessonStudio'

// (CP-011, AC-209) Studio 교육 단계 편집기: 단계 추가·복제·삭제·순서, 유형별 필요한 항목만, 프리셋, 미리보기(실제 게임 부품), 초안 저장(서버 검사)
const ROOT = path.resolve(__dirname, '../../../../..')
const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'backend/tests/golden/lesson_sample.json'), 'utf8'))
const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'backend/app/modules/tutorial/stage_registry.json'), 'utf8'))
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function serve() {
  const calls: { method: string; url: string; body?: unknown }[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url
    const method = init?.method ?? 'GET'
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.endsWith('/api/studio/content') && method === 'GET')
      return json(200, { source: 'db', contents: { registry: { published: { version: 1, hash: 'r1', body: registry }, draft: null }, [sample.id]: { published: null, draft: { hash: 'd1', baseVersion: null, body: sample } } } })
    if (url.includes('/draft') && method === 'PUT') {
      const body = (calls.at(-1)!.body as { body: { steps: { q?: { prompt: string } }[] } }).body
      if (body.steps.some((s) => s.q?.prompt === '')) return json(422, { error: { code: 'content_invalid', message: '검사 실패', details: { errors: ['step 4: prompt (질문) required'] } } })
      return json(200, { key: sample.id, hash: 'd2', baseVersion: null, registryDraft: false })
    }
    return json(404, { error: { code: 'http_404', message: 'Not Found' } })
  })
  return calls
}
function mount() {
  const router = createMemoryRouter([{ path: '/studio/scenarios', element: <div className="studio-root"><LessonStudio /></div> }], { initialEntries: ['/studio/scenarios'] })
  render(<RouterProvider router={router} />)
}

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Studio 교육 단계 편집기', () => {
  it('[AC-209] DB 초안 스테이지의 단계 목록, 단계 추가·복제·삭제, 실제 게임 부품으로 미리보기', async () => {
    serve()
    mount()
    const list = await screen.findByTestId('step-list')
    expect(within(list).getAllByRole('listitem')).toHaveLength(sample.steps.length)
    expect(screen.getByTestId('lesson-preview').querySelector('[data-scr=SCR-102][data-format=scenario-v2]')).not.toBeNull()
    fireEvent.change(screen.getByTestId('add-step'), { target: { value: 'demo' } })
    expect(within(list).getAllByRole('listitem')).toHaveLength(sample.steps.length + 1)
    expect(within(screen.getByTestId('step-editor')).getByText('시연 캡션')).toBeInTheDocument()
    fireEvent.click(within(within(list).getAllByRole('listitem')[1]!).getByRole('button', { name: '복제' }))
    expect(within(list).getAllByRole('listitem')).toHaveLength(sample.steps.length + 2)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(within(within(list).getAllByRole('listitem')[2]!).getByRole('button', { name: '삭제' }))
    expect(within(list).getAllByRole('listitem')).toHaveLength(sample.steps.length + 1)
    expect(screen.getByText('저장 안 됨')).toBeInTheDocument()
  })

  it('[AC-209] 문제 유형마다 필요한 항목만: 서브는 묻는 것·보기 4개, 순서는 확인 지점, 위치는 칸별 판정', async () => {
    serve()
    mount()
    await screen.findByTestId('step-list')
    const pick = (id: string) => fireEvent.click(document.querySelector(`[data-step="${id}"]`)!)
    pick('q-serve-list')
    const ed = () => within(screen.getByTestId('step-editor'))
    expect(ed().getByText('묻는 것')).toBeInTheDocument()
    expect(ed().queryByTestId('checkpoints-editor')).toBeNull()
    pick('q-seq')
    expect(ed().getByTestId('checkpoints-editor')).toBeInTheDocument()
    expect(ed().queryByText('묻는 것')).toBeNull()
    pick('q-pos')
    expect(ed().getByText('우리 코트 분할')).toBeInTheDocument()
    pick('q-cards')
    expect(ed().getAllByTestId('shot-editor').length).toBe(4) // 궤적 카드마다 기술 프리셋·궤적 값
    expect(ed().getAllByText(/네트 위 \d\.\d\dm/).length).toBeGreaterThan(0)
  })

  it('[AC-209] [AC-192] 초안 저장은 서버 검사 결과를 그대로 보여 주고(실패 이유), 고치면 저장', async () => {
    const calls = serve()
    mount()
    await screen.findByTestId('step-list')
    fireEvent.click(document.querySelector('[data-step="q-tech"]')!)
    fireEvent.change(screen.getByTestId('q-prompt'), { target: { value: '' } })
    fireEvent.click(screen.getByTestId('lesson-save'))
    expect(await screen.findByText('step 4: prompt (질문) required')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('q-prompt'), { target: { value: '이 기술은?' } })
    fireEvent.click(screen.getByTestId('lesson-save'))
    await waitFor(() => expect(screen.getByTestId('lesson-result')).toHaveTextContent('초안을 저장했습니다'))
    const put = calls.filter((c) => c.method === 'PUT').at(-1)!
    expect(put.url).toContain(`/api/studio/content/${sample.id}/draft`)
    expect((put.body as { body: { format: string } }).body.format).toBe('scenario-v2')
    expect(calls.some((c) => c.method === 'POST')).toBe(false) // 공개 요청 없음
  })
})
