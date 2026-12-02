import fs from 'node:fs'
import path from 'node:path'

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { TutorialStage } from '../api'
import * as tutorialApi from '../api'
import { LessonGame, type LessonSource } from './LessonGame'
import { judgeQuestion } from './judge'
import { buildTimeline, endState, sceneBefore } from './scene'
import type { LessonStage } from './types'

// (CP-011) SCR-102 단계형 교육 플레이(ST16–ST28) — 예시 스테이지(backend/tests/golden/lesson_sample.json, 모든 단계·문제 유형)
// 테스트 모드(기기 안 판정·기록 없음)로 단계별 화면을 확인하고, 회차 모드는 서버 판정 요청 모양·결과 화면 이동을 확인합니다.
const full = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../../backend/tests/golden/lesson_sample.json'), 'utf8')) as LessonStage
const meta: TutorialStage = {
  id: full.id, course: 'starter', courseName: '왕초보', no: 9, version: 2, title: '예시', minutes: 5, thumbnail: null, guided: false,
  grid: { id: 'grid-2x3', cols: 2, rows: 3 }, passRule: { numerator: 7, denominator: 10 }, situations: [], format: 'scenario-v2',
}
const at = (id: string) => full.steps.findIndex((s) => s.id === id) + 1

function mount(source: LessonSource, lesson: { initial: LessonStage['initial']; steps: LessonStage['steps'] } = full) {
  const router = createMemoryRouter(
    [
      { path: '/tutorial/stages/:id', element: <LessonGame stage={meta} lesson={lesson} source={source} onRestart={() => {}} /> },
      { path: '/tutorial/stages/:id/result', element: <p>결과 화면</p> },
    ],
    { initialEntries: [`/tutorial/stages/${full.id}`] },
  )
  render(<RouterProvider router={router} />)
  return router
}
const scr = () => document.querySelector('[data-scr=SCR-102]')!
const st = () => scr().getAttribute('data-st')
const step = () => scr().getAttribute('data-step')
const test = (id: string): LessonSource => ({ kind: 'test', full, from: at(id) })
const sheet = () => within(screen.getByTestId('bottom-sheet'))

beforeEach(() => {
  // 움직임 줄이기 → 재생이 바로 끝 장면(엔진 계산은 그대로)
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('SCR-102 단계형 교육', () => {
  it('[SCR-102-ST16] [AC-196] [AC-208] 설명은 코트 없이 카드·그림·항목, 판정 없이 다음 단계로', () => {
    mount(test('s-explain'))
    expect(st()).toBe('SCR-102-ST16')
    expect(screen.getByRole('heading', { name: '드롭 알아보기' })).toBeInTheDocument()
    expect(document.querySelector('[data-cmp=CMP-046]')).toBeNull()
    expect(document.querySelector('[data-cmp=CMP-062]')).not.toBeNull()
    fireEvent.click(sheet().getByRole('button', { name: /다음/ }))
    expect(step()).toBe('s-demo')
  })

  it('[SCR-102-ST17] [AC-197] [AC-198] 시연: 시점 전환(경기장·옆·위+옆)·재생 막대, 끝나도 자동으로 넘어가지 않음', async () => {
    mount(test('s-demo'))
    expect(st()).toBe('SCR-102-ST17')
    expect(screen.getByTestId('playback-bar')).toBeInTheDocument()
    expect(document.querySelector('[data-cmp=CMP-046]')).not.toBeNull()
    expect(screen.getByTestId('shot-path')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: '옆에서' }))
    expect(document.querySelector('[data-view=side]')).not.toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: '위+옆' }))
    expect(document.querySelector('[data-view=top-flat]')).not.toBeNull()
    expect(sheet().getByText('드롭')).toBeInTheDocument()
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(step()).toBe('s-demo') // 자동 진행 없음
    fireEvent.click(screen.getByRole('button', { name: '재생 속도 1배' }))
    expect(screen.getByRole('button', { name: '재생 속도 0.5배' })).toBeInTheDocument()
    // 이전(설명) 단계로는 처음 지나온 경우에만 — 테스트 모드 시작 단계라 이전 없음
    expect(sheet().queryByRole('button', { name: '이전' })).toBeNull()
  })

  it('[SCR-102-ST18] [AC-199] 비교: 겹쳐 재생 + 네트 위 높이·시간·떨어지는 곳 표', () => {
    mount(test('s-compare'))
    expect(st()).toBe('SCR-102-ST18')
    const table = within(screen.getByRole('table'))
    expect(table.getByText('드롭')).toBeInTheDocument()
    expect(table.getByText('하이클리어')).toBeInTheDocument()
    expect(table.getByText('네트 앞(전위)')).toBeInTheDocument()
    expect(screen.getAllByTestId('side-shot')).toHaveLength(2)
  })

  it('[SCR-102-ST19] [AC-200] [AC-204] 기술 판별: 상대 타격 재생 뒤 보기, 누르면 판정·해설', () => {
    mount(test('q-tech'))
    expect(st()).toBe('SCR-102-ST19')
    expect(screen.getByText('상대가 친 기술은 무엇일까요?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: /드롭/ }))
    const j = screen.getByTestId('judge')
    expect(j).toHaveAttribute('data-kind', 'wrong')
    expect(within(j).getByRole('button', { name: '설명 다시 보기' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /스매시/ })).toContainElement(screen.getByLabelText('정답'))
  })

  it('[SCR-102-ST20] [AC-201] [AC-212] 궤적 카드: 카드 안 궤적, 판정 전 기술 이름 없음 → 고르면 공개', () => {
    mount(test('q-cards'))
    expect(st()).toBe('SCR-102-ST20')
    expect(document.querySelector('[data-cmp=CMP-046]')).toBeNull()
    expect(screen.getByTestId('card-name-A')).toHaveTextContent('')
    expect(screen.getAllByTestId('side-shot')).toHaveLength(4)
    fireEvent.click(screen.getByTestId('card-C'))
    expect(screen.getByTestId('judge')).toHaveAttribute('data-kind', 'correct')
    expect(screen.getByTestId('card-name-A')).toHaveTextContent('하이클리어')
    expect(screen.getByTestId('card-name-C')).toHaveTextContent('드롭')
  })

  it('[SCR-102-ST21] [AC-200] 여러 개: 빠뜨림 = 거의 맞음(다시 고르기), 정답 아닌 보기 = 오답(보기별 표시)', () => {
    mount(test('q-multi'))
    expect(st()).toBe('SCR-102-ST21')
    fireEvent.click(screen.getByRole('checkbox', { name: /하이클리어/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /드롭/ }))
    fireEvent.click(screen.getByRole('button', { name: '선택 완료 (2개)' }))
    expect(screen.getByTestId('judge')).toHaveAttribute('data-kind', 'near')
    expect(screen.getByText('빠진 정답이 있어요 · 0점')).toBeInTheDocument()
    expect(screen.queryByLabelText('빠뜨린 정답')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '다시 고르기' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /헤어핀/ }))
    fireEvent.click(screen.getByRole('button', { name: '선택 완료 (3개)' }))
    expect(screen.getByText('정답이 아닌 보기를 골랐어요 · 0점')).toBeInTheDocument()
    expect(screen.getByLabelText('빠뜨린 정답')).toBeInTheDocument()
    expect(screen.getByText(/헤어핀은 네트 앞/)).toBeInTheDocument()
  })

  it('[SCR-102-ST22] [AC-207] IN/OUT: 큰 두 버튼, 유효 범위 강조', () => {
    mount(test('q-inout'))
    expect(st()).toBe('SCR-102-ST22')
    expect(screen.getAllByTestId('court-highlight').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('radio', { name: 'IN' }))
    expect(screen.getByTestId('judge')).toHaveAttribute('data-kind', 'correct')
  })

  it('[SCR-102-ST23] [AC-203] 서브 판정: 점수판, 코트에서 서버 → 왼쪽/오른쪽, 정답이면 서비스 코트 강조', () => {
    mount(test('q-serve'))
    expect(st()).toBe('SCR-102-ST23')
    expect(within(screen.getByTestId('scoreboard')).getByText('1')).toBeInTheDocument()
    fireEvent.click(document.querySelector('[data-pick=me]')!)
    fireEvent.click(screen.getByRole('radio', { name: '왼쪽' }))
    expect(screen.getByTestId('judge')).toHaveAttribute('data-kind', 'correct')
    expect(screen.getByText('왼쪽 서비스 코트')).toBeInTheDocument()
  })

  it('[SCR-102-ST23] [AC-203] 서브 판정(보기 4개): 상대 서브 중 득점 → 서브권만 가져오고 위치는 그대로', () => {
    mount(test('q-serve-list'))
    fireEvent.click(screen.getByRole('radio', { name: '파트너 · 왼쪽' }))
    expect(screen.getByTestId('judge')).toHaveAttribute('data-kind', 'wrong')
    expect(screen.getByRole('radio', { name: /나 · 오른쪽/ })).toContainElement(screen.getByLabelText('정답'))
  })

  it('[SCR-102-ST24] [AC-202] 선수 고르기: 코트 위 선수를 눌러 답함', () => {
    mount(test('q-player'))
    expect(st()).toBe('SCR-102-ST24')
    fireEvent.click(document.querySelector('[data-pick=partner]')!)
    expect(screen.getByTestId('judge')).toHaveAttribute('data-kind', 'correct')
  })

  it('[AC-185] 위치 고르기(기존 칸 선택 유지): 칸을 누르면 판정, 근접은 거의 맞음', () => {
    mount(test('q-pos'))
    expect(document.querySelector('[data-cmp=CMP-046]')).toHaveAttribute('data-mode', 'choose')
    fireEvent.click(document.querySelector('polygon.sc-hit[aria-label^="3번"]')!)
    expect(screen.getByTestId('judge')).toHaveAttribute('data-kind', 'near')
  })

  it('[SCR-102-ST25] [AC-205] 순서대로 판단: 지점마다 판정·해설 → 다음 지점, 한 번이라도 틀리면 문제 0점', () => {
    mount(test('q-seq'))
    expect(st()).toBe('SCR-102-ST25')
    expect(screen.getByTestId('checkpoints').querySelectorAll('li')).toHaveLength(3)
    fireEvent.click(screen.getByRole('radio', { name: '앞으로' }))
    expect(screen.getByText('네트 앞을 지켜요.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /다음 지점/ }))
    fireEvent.click(screen.getByRole('radio', { name: '좌우(수비)' }))
    expect(screen.getByText('높은 공이 오면 공격이에요.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /다음 지점/ }))
    fireEvent.click(screen.getByRole('radio', { name: '네트 앞 준비' }))
    expect(screen.getByText('세부 2/3 맞음 · 문제 0점')).toBeInTheDocument()
    expect(screen.getByTestId('lesson-score')).toHaveTextContent('0점')
  })

  it('[SCR-102-ST26] [AC-208] 코트 없는 규칙 문제', () => {
    mount(test('q-rule'))
    expect(st()).toBe('SCR-102-ST26')
    expect(document.querySelector('[data-cmp=CMP-046]')).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: '반칙' }))
    expect(screen.getByTestId('judge')).toHaveAttribute('data-kind', 'correct')
  })

  it('[SCR-102-ST28] [AC-207] 대형 카드: 위 평면 코트, 판정 뒤 대형 이름 공개', () => {
    mount(test('q-form'))
    expect(st()).toBe('SCR-102-ST28')
    expect(screen.getAllByTestId('flat-dot').length).toBe(8)
    fireEvent.click(screen.getByRole('radio', { name: 'B 대형' }))
    expect(screen.getByTestId('judge')).toHaveAttribute('data-kind', 'correct')
    expect(screen.getByRole('radio', { name: '좌우' })).toBeInTheDocument()
  })

  it('[SCR-102-ST27] [AC-206] 학습 완료 요약 → 테스트 끝(기록 없음)', () => {
    mount(test('s-summary'))
    expect(st()).toBe('SCR-102-ST27')
    expect(screen.getByText('오늘 배운 것')).toBeInTheDocument()
    fireEvent.click(sheet().getByRole('button', { name: /테스트 끝/ }))
    expect(screen.getByTestId('test-done')).toBeInTheDocument()
  })

  it('[AC-206] 오답 → 설명 다시 보기 → 문제로 돌아가기(다시 풀기 · 0점)', () => {
    mount({ kind: 'test', full, from: 1 })
    fireEvent.click(sheet().getByRole('button', { name: /다음/ })) // 설명 → 시연
    fireEvent.click(sheet().getByRole('button', { name: /다음/ })) // 시연 → 비교
    fireEvent.click(sheet().getByRole('button', { name: /다음/ })) // 비교 → 기술 판별
    fireEvent.click(screen.getByRole('radio', { name: /드롭/ }))
    fireEvent.click(screen.getByRole('button', { name: '설명 다시 보기' }))
    expect(step()).toBe('s-demo')
    fireEvent.click(sheet().getByRole('button', { name: /문제로 돌아가기/ }))
    expect(step()).toBe('q-tech')
    expect(screen.getByText('다시 풀기 · 0점')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: /스매시/ }))
    expect(screen.getByText('정답(다시 풀기 · 0점)')).toBeInTheDocument()
  })
})

describe('회차 모드(서버 판정)', () => {
  it('[AC-200] [AC-212] 판정은 {situation, answer}로 서버에 묻고, 마지막 단계 뒤 결과 화면에 문제별 결과를 넘김', async () => {
    // 공개 단계만(정답 없음) — 서버 판정은 같은 규칙의 judgeQuestion 결과로 흉내
    const lesson = { initial: full.initial, steps: full.steps.filter((s) => ['s-explain', 'q-tech', 'q-multi', 's-summary'].includes(s.id)) }
    const pub = { ...lesson, steps: lesson.steps.map((s) => (s.q ? { ...s, q: { ...s.q, answer: [], feedback: { correct: '', wrong: '', near: '' }, after: [] } } : s)) }
    const calls: unknown[] = []
    vi.spyOn(tutorialApi, 'judgeLessonQuestion').mockImplementation(async (_run, situation, answer) => {
      calls.push({ situation, answer })
      const s = lesson.steps.filter((x) => x.q)[situation - 1]!
      const i = full.steps.findIndex((x) => x.id === s.id)
      const r = judgeQuestion(s.q!, answer, endState(buildTimeline(sceneBefore(full, i), s.actions)).score)
      const v = r.verdict === 'near' ? 'allow' : r.verdict
      return { situation, verdict: v, firstVerdict: v, points: v === 'correct' ? 1 : 0, judged: situation, lesson: r }
    })
    const router = mount({ kind: 'run', runId: 'r1' }, pub)
    fireEvent.click(sheet().getByRole('button', { name: /다음/ }))
    fireEvent.click(screen.getByRole('radio', { name: /스매시/ }))
    await waitFor(() => expect(screen.getByTestId('judge')).toHaveAttribute('data-kind', 'correct'))
    fireEvent.click(screen.getByRole('button', { name: /다음 문제/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /하이클리어/ }))
    fireEvent.click(screen.getByRole('button', { name: '선택 완료 (1개)' }))
    await waitFor(() => expect(screen.getByTestId('judge')).toHaveAttribute('data-kind', 'near'))
    fireEvent.click(screen.getByRole('button', { name: '넘어가기' }))
    expect(calls).toEqual([{ situation: 1, answer: { choices: ['smash'] } }, { situation: 2, answer: { choices: ['clear'] } }])
    fireEvent.click(sheet().getByRole('button', { name: /결과 보기/ }))
    await waitFor(() => expect(screen.getByText('결과 화면')).toBeInTheDocument())
    const run = (router.state.location.state as { run: { score: number; total: number; details: unknown[] } }).run
    expect(run).toMatchObject({ score: 1, total: 2, details: [{ no: 1, kind: 'correct' }, { no: 2, kind: 'near' }] })
  })
})

describe('모바일 표시(AC-211)', () => {
  it('[AC-211] 누를 수 있는 요소는 44px 이상 규격, 아래 시트는 화면 높이의 56%까지만(본문이 가려지지 않음), 가로로 넘치지 않는 배치', () => {
    for (const id of ['s-demo', 'q-cards', 'q-multi', 'q-serve', 'q-seq']) {
      const { unmount } = render(<RouterProvider router={createMemoryRouter([{ path: '/', element: <LessonGame stage={meta} lesson={full} source={test(id)} onRestart={() => {}} /> }])} />)
      const sheetEl = screen.getByTestId('bottom-sheet')
      expect(sheetEl.className).toContain('max-h-[56dvh]')
      expect(sheetEl.className).toContain('overflow-y-auto')
      expect(scr().className).toContain('overflow-hidden')
      // 보기·재생·이동 버튼: 높이 규격(h-11=44px 이상 · h-12 · h-14 · h-16 · min-h-12 · 카드 비율)
      const buttons = [...scr().querySelectorAll('button:not(.sc-pick)')].filter((b) => !b.closest('[data-cmp=CMP-046]'))
      for (const b of buttons) expect(b.className, `${id}: ${b.textContent}`).toMatch(/(^|\s)(h-11|h-12|h-14|h-16|min-h-12|size-12|aspect-\[5\/4\])(\s|$)/)
      unmount()
    }
  })
})
