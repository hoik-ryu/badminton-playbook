import { render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import starter2 from '../../../../backend/app/modules/tutorial/content/starter-2-v1.json'
import { setPersona } from '../auth/devPersona'
import { updateDb } from '../../lib/mock/db'
import { routes } from '../../routes/router'
import * as tutorialApi from './api'

// SCR-103 결과 화면 상태 증거(B3): ST2 저장 중 → ST1 통과, ST7 미통과, ST4 저장 실패 — AC-092(첫 시도 정답만 점수, 70% 이상 통과).
// 자세한 흐름 검사는 pages/StageResultPage.test.tsx. 여기서는 상태·통과 기준만 짧게 확인합니다.
type Content = { situations: { answer: number; allow: number[] }[] }
const cellOf = (c: Content, n: number, ok: boolean) => {
  const s = c.situations[n - 1]!
  return ok ? s.answer : [1, 2, 3, 4, 5, 6].find((x) => x !== s.answer && !s.allow.includes(x))!
}
async function play(plan: boolean[]) {
  const { runId } = await tutorialApi.startTutorialRun('starter-2-v1')
  let score = 0
  const wrong: { no: number; kind: 'allow' | 'wrong' }[] = []
  for (const [i, ok] of plan.entries()) {
    const j = await tutorialApi.judgeTutorialSituation(runId, i + 1, cellOf(starter2, i + 1, ok))
    score += j.points
    if (j.firstVerdict !== 'correct') wrong.push({ no: i + 1, kind: 'wrong' })
  }
  const run = { runId, stageId: 'starter-2-v1', score, total: plan.length, wrong }
  const router = createMemoryRouter(routes, { initialEntries: [{ pathname: '/tutorial/stages/starter-2-v1/result', search: `?run=${runId}`, state: { run } }] })
  render(<RouterProvider router={router} />)
}
const st = () => document.querySelector('[data-scr=SCR-103]')!

beforeEach(() => {
  window.localStorage.clear()
  setPersona('member')
  updateDb((db) => void (db.tutorialProgress = { 'u-member': {} }))
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('SCR-103 result states', () => {
  it('[AC-092] [SCR-103-ST2] [SCR-103-ST1] 4/5(70% 이상) → 저장 중 표시 뒤 통과', async () => {
    await play([true, true, true, true, false])
    expect(await screen.findByText('기록 저장 중')).toBeInTheDocument()
    expect(st()).toHaveAttribute('data-st', 'SCR-103-ST2')
    await waitFor(() => expect(st()).toHaveAttribute('data-st', 'SCR-103-ST1'))
    expect(screen.getByTestId('score')).toHaveTextContent('통과 기준: 5개 중 4개(70%)')
  })
  it('[AC-092] [SCR-103-ST7] 3/5(70% 미만) → 미통과·남은 점수 안내', async () => {
    await play([true, true, true, false, false])
    await waitFor(() => expect(st()).toHaveAttribute('data-st', 'SCR-103-ST7'))
    expect(screen.getByTestId('score')).toHaveTextContent('통과까지 1점 남았어요')
  })
  it('[SCR-103-ST4] 저장 실패는 성공처럼 보이지 않고 다시 저장을 안내', async () => {
    updateDb((db) => void (db.failNextTutorialSave = true))
    await play([true, true, true, true, true])
    await waitFor(() => expect(st()).toHaveAttribute('data-st', 'SCR-103-ST4'))
    expect(screen.getByRole('button', { name: '다시 저장' })).toBeInTheDocument()
  })
})
