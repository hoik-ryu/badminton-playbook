import { render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { setPersona } from '../../auth/devPersona'
import { routes } from '../../../routes/router'
import * as tutorialApi from '../api'

// (CP-011) SCR-103-ST8 단계형 결과: 문제 점수(정답·거의 맞음·오답)와 세부 판정(순서 지점별·빠뜨림)을 구분해 표시(AC-200·205)
const run = {
  runId: 'r-lesson',
  stageId: 'starter-2-v1',
  score: 1,
  total: 3,
  wrong: [{ no: 2, kind: 'allow' as const }, { no: 3, kind: 'wrong' as const }],
  details: [
    { no: 1, title: '기술 판별', kind: 'correct' as const },
    { no: 2, title: '후위 기술', kind: 'near' as const },
    { no: 3, title: '서브 후 3구', kind: 'wrong' as const, checkpoints: [true, false, true] },
  ],
}

beforeEach(() => {
  window.localStorage.clear()
  setPersona('member')
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
  vi.spyOn(tutorialApi, 'completeTutorialRun').mockResolvedValue({ passed: false, best: 1, firstPassedAt: null, run: { score: 1, total: 3, passed: false, wrong: run.wrong } })
  vi.spyOn(tutorialApi, 'getTutorialRun').mockResolvedValue({
    runId: run.runId, stageId: run.stageId, run: { score: 1, total: 3, passed: false, wrong: run.wrong }, review: [],
    lessonReview: [
      { no: 2, kind: 'allow', title: '후위 기술', prompt: '모두 고르세요', answer: ['하이클리어', '드롭', '스매시'], correctReason: '후위 높은 타점 기술', reviewStepId: null },
      { no: 3, kind: 'wrong', title: '서브 후 3구', prompt: '순서대로', answer: ['앞으로 → 앞뒤 → 네트 앞'], correctReason: '공격 대형', reviewStepId: null },
    ],
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('SCR-103 단계형 결과', () => {
  it('[SCR-103-ST8] [AC-200] [AC-205] 문제별 결과와 세부 판정(순서 지점·빠뜨림)·정답 해설을 구분해 보여 줌', async () => {
    const router = createMemoryRouter(routes, { initialEntries: [{ pathname: `/tutorial/stages/${run.stageId}/result`, search: `?run=${run.runId}`, state: { run } }] })
    render(<RouterProvider router={router} />)
    await waitFor(() => expect(document.querySelector('[data-scr=SCR-103]')).toHaveAttribute('data-st', 'SCR-103-ST8'))
    const d = within(screen.getByTestId('details'))
    expect(d.getByText('문제별 결과 · 정답 1/3')).toBeInTheDocument()
    expect(d.getByText('정답 · 1점')).toBeInTheDocument()
    expect(d.getByText('거의 맞음 · 0점')).toBeInTheDocument()
    expect(d.getByText('오답 · 0점')).toBeInTheDocument()
    expect(d.getByTestId('detail-checkpoints')).toHaveTextContent('2/3단계 맞음')
    expect(d.getByLabelText('2단계 틀림')).toBeInTheDocument()
    await waitFor(() => expect(d.getByText(/정답: 하이클리어, 드롭, 스매시/)).toBeInTheDocument())
    expect(screen.getByText(/첫 시도 정답만 점수/)).toBeInTheDocument()
  })
})
