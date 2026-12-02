import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { setPersona } from '../../auth/devPersona'
import { routes } from '../../../routes/router'
import { ApiError } from '../../../lib/api'
import * as tutorialApi from '../api'
import type { TutorialStage } from '../api'
import type { Problem, State } from '../scenario/types'
import { zoneCenter } from '../scenario/zones'
import { ScenarioGame, type ScenarioSource } from './ScenarioGame'
import { choicePlan, formationRings, localJudge, prePlan, revealOf, toCourt } from './scenarioPlay'

// (CP-009) 시나리오 형식 실제 게임 재생 — AC-185(편집기와 같은 엔진으로 원근 경기장 재생·복수 정답·근접·영역별 피드백·대형·연속 문제),
// AC-187(로컬 테스트 모드: 회차·진행 기록 없음). 화면 상태 SCR-102-ST13(재생)·ST14(대형 정리)·ST15(테스트 모드)
const zc = (n: number, g: 6 | 9) => zoneCenter(n, 'our', g)
const state = (over: Partial<State> = {}): State => ({
  me: { x: 0.25, y: 0.75 },
  partner: { x: 0.75, y: 0.75 },
  oppA: { x: 0.3, y: 0.2 },
  oppB: { x: 0.7, y: 0.2 },
  shuttle: { x: 0.7, y: 0.18, h: 2.2, status: 'ready' },
  ...over,
})
const ans9: Problem['answers']['9'] = Object.fromEntries(Array.from({ length: 9 }, (_, k) => [String(k + 1), { verdict: 'wrong' as const, feedback: `${k + 1}번은 아님` }]))
ans9['5'] = { verdict: 'correct', feedback: '가운데로', formation: { partner: zc(3, 9) } }
ans9['4'] = { verdict: 'correct', feedback: '그대로도 좋음' }
ans9['6'] = { verdict: 'near', feedback: '조금 왼쪽' }
const p1: Problem = {
  id: 'p1', scenarioId: '', title: '드롭 대응', situation: '상대 드롭', prompt: '어디로?', goal: '', hint: '', link: { mode: 'independent', prevId: null },
  grids: { our: 9, opp: 9, answer: 9 }, initial: state(),
  events: [
    { id: 'e1', kind: 'shot', withPrev: false, delayMs: 300, durationMs: 1000, hitter: 'oppB', shotType: 'drop', from: null, to: zc(3, 9), after: 'receivable' },
    { id: 'e2', kind: 'move', withPrev: true, delayMs: 200, durationMs: 700, player: 'partner', to: { x: 0.78, y: 0.615 } },
  ],
  askAt: { eventId: 'e2', progress: 1 }, choiceMoveMs: 600, answers: { '6': {}, '9': ans9 }, recommended: { me: zc(5, 9) }, afterEvents: [],
  final: state({ me: zc(5, 9), partner: { x: 0.78, y: 0.615 }, shuttle: { ...zc(3, 9), h: 0.6, status: 'receivable' } }), finalMoveMs: 800, branches: null,
}
const ans6: Problem['answers']['6'] = Object.fromEntries(Array.from({ length: 6 }, (_, k) => [String(k + 1), { verdict: 'wrong' as const, feedback: '아님' }]))
ans6['4'] = { verdict: 'correct', feedback: '오른쪽 수비' }
const p2: Problem = {
  ...p1, id: 'p2', title: '언더 뒤', situation: '파트너 언더', link: { mode: 'continued', prevId: 'p1' }, grids: { our: 9, opp: 9, answer: 6 }, initial: null,
  events: [{ id: 'f1', kind: 'shot', withPrev: false, delayMs: 0, durationMs: 1200, hitter: 'partner', shotType: 'lift', from: null, to: { x: 0.5, y: 0.1 }, after: 'receivable' }],
  askAt: null, answers: { '6': ans6, '9': {} }, recommended: {}, final: null,
}
const stage: TutorialStage = {
  id: 'starter-9-v1', course: 'starter', courseName: '왕초급', no: 9, version: 1, title: '시나리오', minutes: 3, thumbnail: null, guided: false,
  grid: { id: 'grid-2x3', cols: 2, rows: 3 }, passRule: { numerator: 7, denominator: 10 }, situations: [], format: 'scenario-v1',
}

beforeEach(() => {
  window.localStorage.clear()
  setPersona('admin')
  // 움직임 줄이기 → 재생 구간이 바로 끝남(엔진 계산 결과는 그대로)
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function renderGame(source: ScenarioSource) {
  const router = createMemoryRouter(
    [
      { path: '/tutorial/stages/:stageId', element: <ScenarioGame stage={stage} source={source} onRestart={() => {}} /> },
      { path: '/tutorial/stages/:stageId/result', element: <p data-testid="result">결과</p> },
      { path: '/tutorial', element: <p>홈</p> },
    ],
    { initialEntries: [`/tutorial/stages/${stage.id}`] },
  )
  render(<RouterProvider router={router} />)
  return router
}
const scr = () => document.querySelector('[data-scr=SCR-102]')!
const st = (s: string) => waitFor(() => expect(scr()).toHaveAttribute('data-st', s))
const pick = (n: number) => fireEvent.click([...document.querySelectorAll('polygon.sc-hit')].find((x) => x.getAttribute('aria-label')!.startsWith(`${n}번 칸`))!)
const meImg = () => document.querySelector('img[data-player=me]') as HTMLImageElement

describe('scenario play math (shared engine, perspective court units)', () => {
  it('[AC-185] normalized → court units (61 × 134, net 67), meters → units', () => {
    expect(toCourt({ x: 0.5, y: 0.5 })).toEqual([30.5, 67])
    expect(toCourt({ x: 1, y: 1 })).toEqual([61, 134])
  })
  it('[AC-185] pre plan stops at the ask point; choice plan moves me to the zone center (or target)', () => {
    const pre = prePlan(p1, p1.initial!)!
    expect(pre.askTime).toBe(900) // e2 끝(같은 묶음 시작 0 + 지연 200 + 700)
    const plan = choicePlan(p1, p1.initial!, revealOf(p1, 5))!
    expect(plan.choiceTarget).toEqual(zc(5, 9))
    expect(plan.finalState.me).toEqual(zc(5, 9))
  })
  it('[AC-185] [AC-096] multi-correct / near / wrong verdicts (judging and points without rendering) and per-zone formation (else recommended)', () => {
    expect(localJudge(p1, 1, 4, undefined, 1)).toMatchObject({ verdict: 'correct', points: 1, scenario: { correct: [4, 5], near: [6] } })
    expect(localJudge(p1, 1, 6, undefined, 1)).toMatchObject({ verdict: 'allow', points: 0 })
    expect(localJudge(p1, 1, 1, undefined, 1)).toMatchObject({ verdict: 'wrong', reason: '1번은 아님', answer: 4 })
    expect(localJudge(p1, 1, 4, 'wrong', 1).points).toBe(0) // 재도전 정답 0점
    expect(formationRings(revealOf(p1, 5).formation)).toEqual([toCourt(zc(3, 9))])
    expect(revealOf(p1, 4).formation).toEqual({ me: zc(5, 9) })
  })
})

describe('SCR-102 scenario game', () => {
  it('[SCR-102-ST13][SCR-102-ST14][SCR-102-ST15][AC-185][AC-187][AC-111] test mode: replay → choose → judged with formation → wrap → continued problem from final; no server judging', async () => {
    const judge = vi.spyOn(tutorialApi, 'judgeTutorialSituation')
    const save = vi.spyOn(tutorialApi, 'completeTutorialRun')
    renderGame({ kind: 'test', problems: [p1, p2], from: 1 })
    expect(screen.getByTestId('test-badge')).toHaveTextContent('테스트 모드 · 기록 저장 안 함')
    await st('SCR-102-ST1')
    expect(document.querySelector('[data-cmp=CMP-046]')).toHaveAttribute('data-grid', 'grid-3x3') // 9분할 답
    pick(5)
    await st('SCR-102-ST7')
    expect(screen.getAllByTestId('formation-ring')).toHaveLength(1)
    expect(screen.getByTestId('bottom-sheet')).toHaveTextContent('가운데로')
    fireEvent.click(screen.getByRole('button', { name: '다음 상황' }))
    await waitFor(() => expect(scr()).toHaveAttribute('data-problem', 'p2'))
    await st('SCR-102-ST1')
    // 연속 문제: 앞 문제 대표 최종 대형(나 = 5번 칸 중심)에서 순간이동 없이 시작 → 질문 시점에도 그 자리
    const before = meImg().style.left
    expect(document.querySelector('[data-cmp=CMP-046]')).toHaveAttribute('data-grid', 'grid-2x3') // 6분할 답
    pick(1)
    await st('SCR-102-ST9')
    expect(before).not.toBe('')
    fireEvent.click(screen.getByRole('button', { name: '테스트 끝내기' }))
    await waitFor(() => expect(screen.getByTestId('test-done')).toHaveTextContent('1 / 2점'))
    expect(judge).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it('[SCR-102-ST10][AC-185] wrong → correct-move replay → retry from the start of the problem', async () => {
    renderGame({ kind: 'test', problems: [p1], from: 1 })
    await st('SCR-102-ST1')
    pick(1)
    await st('SCR-102-ST9')
    fireEvent.click(screen.getByRole('button', { name: /올바른 움직임 보기/ }))
    await st('SCR-102-ST10')
    expect(screen.getByTestId('bottom-sheet')).toHaveTextContent('정답은 4·5번 칸이에요')
    fireEvent.click(screen.getByRole('button', { name: /다시 도전/ }))
    await st('SCR-102-ST1')
    pick(4)
    await st('SCR-102-ST7')
    expect(screen.getByTestId('bottom-sheet')).toHaveTextContent('재도전')
  })

  it('[AC-185] normal mode: server judging per problem and result handoff', async () => {
    const judge = vi.spyOn(tutorialApi, 'judgeTutorialSituation').mockImplementation(async (_r, no, cell) => localJudge([p1, p2][no - 1]!, no, cell, undefined, no))
    const { scenarioId: _a, answers: _b, recommended: _c, afterEvents: _d, final: _e, branches: _f, ...pub1 } = p1
    const router = renderGame({ kind: 'run', runId: 'run-1', problems: [pub1] })
    expect(screen.queryByTestId('test-badge')).toBeNull()
    await st('SCR-102-ST1')
    pick(6)
    await st('SCR-102-ST8')
    expect(judge).toHaveBeenCalledWith('run-1', 1, 6)
    fireEvent.click(screen.getByRole('button', { name: '결과 보기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/tutorial/stages/${stage.id}/result`))
    expect(router.state.location.state).toMatchObject({ run: { runId: 'run-1', score: 0, total: 1, wrong: [{ no: 1, kind: 'allow' }] } })
  })

  it('[AC-193] [SCR-102-ST4] a new content version during play → notice and restart, no score', async () => {
    const restart = vi.fn()
    vi.spyOn(tutorialApi, 'judgeTutorialSituation').mockRejectedValue(new ApiError(409, { code: 'content_changed', message: '콘텐츠가 새 버전으로 바뀌었어요. 처음부터 다시 해 주세요' }))
    const { scenarioId: _a, answers: _b, recommended: _c, afterEvents: _d, final: _e, branches: _f, ...pub1 } = p1
    const router = createMemoryRouter(
      [{ path: '/tutorial/stages/:stageId', element: <ScenarioGame stage={stage} source={{ kind: 'run', runId: 'run-9', problems: [pub1] }} onRestart={restart} /> }],
      { initialEntries: [`/tutorial/stages/${stage.id}`] },
    )
    render(<RouterProvider router={router} />)
    await st('SCR-102-ST1')
    pick(5)
    await st('SCR-102-ST4')
    expect(screen.getByRole('alert')).toHaveTextContent('콘텐츠가 새 버전으로 바뀌었어요. 처음부터 다시 해 주세요.')
    expect(scr().querySelector('header')!.textContent).toContain('0점')
    fireEvent.click(screen.getByRole('button', { name: '처음부터 다시 하기' }))
    expect(restart).toHaveBeenCalled()
  })

  it('[AC-095] [SCR-102-ST2] stage loading shows ST2 and, after 3 seconds, "준비 중입니다…" without a blank screen', async () => {
    vi.spyOn(tutorialApi, 'getTutorialStage').mockImplementation(() => new Promise(() => {}))
    setPersona('member')
    const r = createMemoryRouter(routes, { initialEntries: ['/tutorial/stages/starter-1-v1'] })
    render(<RouterProvider router={r} />)
    await waitFor(() => expect(document.querySelector('[data-scr=SCR-102]')).toHaveAttribute('data-st', 'SCR-102-ST2'))
    await waitFor(() => expect(screen.getByLabelText('준비 중입니다…')).toBeInTheDocument(), { timeout: 4500 })
  }, 8000)

  it('[SCR-102-ST15][AC-187] test mode refuses legacy-format stages and non-local servers', async () => {
    const r1 = createMemoryRouter(routes, { initialEntries: ['/tutorial/stages/starter-2-v1?test=1'] })
    const { unmount } = render(<RouterProvider router={r1} />)
    await waitFor(() => expect(screen.getByText('테스트 모드는 시나리오 형식만 지원해요')).toBeInTheDocument())
    unmount()
    vi.spyOn(tutorialApi, 'getStudioPreview').mockResolvedValue(null) // 소유자가 아님(404)
    const r2 = createMemoryRouter(routes, { initialEntries: ['/tutorial/stages/starter-2-v1?test=1'] })
    render(<RouterProvider router={r2} />)
    await waitFor(() => expect(screen.getByText('테스트 모드를 쓸 수 없어요')).toBeInTheDocument())
  })
})
