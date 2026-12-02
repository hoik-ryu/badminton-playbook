import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { AREAS, FORMATIONS, rectOf } from './areas'
import { judgeQuestion } from './judge'
import { buildTimeline, endState, frameAt, initialScene, questionSteps, sceneBefore } from './scene'
import { afterRally, serverOf, servePositions } from './serve'
import { heightAtNet, NET_H, presetShot, sample, sidePath, TECHNIQUES } from './shots'
import type { LessonAnswer, LessonStage, Score } from './types'

// (CP-011) 교육 단계 엔진 — 기술 궤적(같은 데이터로 위·옆), 복식 서브 규칙, 단계 장면 승계, 판정(서버와 골든 JSON 일치)
const golden = (f: string) => path.resolve(__dirname, '../../../../../backend/tests/golden', f)
const stage = JSON.parse(fs.readFileSync(golden('lesson_sample.json'), 'utf8')) as LessonStage

describe('기술 궤적(C-46)', () => {
  it('[AC-198] 11개 프리셋 모두 기본 장면에서 네트(1.524m)를 넘고, 위·옆 시점이 같은 도착점·같은 시간을 씀', () => {
    for (const t of TECHNIQUES) {
      const s = presetShot(t)
      expect(heightAtNet(s), t).toBeGreaterThan(NET_H)
      const end = sample(s, 1)
      expect(end.x).toBeCloseTo(s.to.x)
      expect(end.y).toBeCloseTo(s.to.y)
      const side = sidePath(s, 20)
      expect(side[side.length - 1]!.d).toBeCloseTo((1 - s.to.y) * 13.4)
      expect(side[0]!.h).toBeCloseTo(s.traj.h0)
    }
  })
  it('[AC-199] 기술마다 특성이 다름: 클리어는 가장 높고, 스매시는 가장 빠르고, 드롭은 네트 앞에 떨어짐', () => {
    const apex = (t: Parameters<typeof presetShot>[0]) => Math.max(...sidePath(presetShot(t)).map((p) => p.h))
    expect(apex('clear')).toBeGreaterThan(apex('lift') - 0.1)
    expect(apex('clear')).toBeGreaterThan(5)
    expect(presetShot('smash').traj.ms).toBeLessThan(presetShot('drive').traj.ms)
    expect(Math.abs(0.5 - presetShot('drop').to.y) * 13.4).toBeLessThan(2)
    expect(Math.abs(0.5 - presetShot('cut_drop').to.y)).toBeLessThan(Math.abs(0.5 - presetShot('drop').to.y))
  })
})

describe('복식 서브 규칙(ASM-040)', () => {
  const s0: Score = { us: 0, them: 0, serving: 'us', usRight: 'me', themRight: 'oppA' }
  it('[AC-203] 0은 짝수 → 오른쪽, 대각선 리시버', () => {
    expect(serverOf(s0)).toEqual({ team: 'us', server: 'me', side: 'right', receiver: 'oppA' })
  })
  it('[AC-203] 서브팀 득점 → 같은 서버가 좌우를 바꿔 계속', () => {
    const s1 = afterRally(s0, 'us')
    expect(s1).toMatchObject({ us: 1, serving: 'us', usRight: 'partner' })
    expect(serverOf(s1)).toMatchObject({ server: 'me', side: 'left' })
    const s2 = afterRally(s1, 'us')
    expect(serverOf(s2)).toMatchObject({ server: 'me', side: 'right' })
  })
  it('[AC-203] 리시브팀 득점 → 서브권 이동, 아무도 좌우를 바꾸지 않음, 새 서버는 점수 짝·홀 쪽 선수', () => {
    const s1 = afterRally(s0, 'them')
    expect(s1).toMatchObject({ them: 1, serving: 'them', usRight: 'me', themRight: 'oppA' })
    expect(serverOf(s1)).toMatchObject({ team: 'them', server: 'oppB', side: 'left', receiver: 'partner' })
    const back = afterRally(s1, 'us')
    expect(back).toMatchObject({ us: 1, serving: 'us', usRight: 'me' })
    expect(serverOf(back)).toMatchObject({ server: 'partner', side: 'left' })
  })
  it('[AC-203] 서브 자리: 서버·리시버는 서비스 코트 앞쪽, 대각선', () => {
    const p = servePositions(s0)
    expect(p.me.x).toBeGreaterThan(0.5) // 우리 오른쪽
    expect(p.oppA.x).toBeLessThan(0.5) // 상대 오른쪽(화면 왼쪽) = 대각선
    expect(p.me.y).toBeLessThan(p.partner.y)
  })
})

describe('단계 장면(FR-028)', () => {
  it('[AC-204] 자동 이동·자동 타격은 그 시각의 실제 위치에서 출발하고, 묶음 순서대로 이어짐', () => {
    const start = initialScene(stage)
    const tl = buildTimeline(start, stage.steps[1]!.actions)
    expect(tl.issues).toEqual([])
    const f0 = frameAt(tl, 0)
    expect(f0.players.me).toEqual(start.players.me)
    const end = endState(tl)
    expect(end.players.me).toEqual({ x: 0.55, y: 0.9 })
    expect(end.shuttle.status).toBe('down')
    // 다음 단계는 이 상태에서 시작(순간이동 없음)
    expect(sceneBefore(stage, 2).players.me).toEqual({ x: 0.55, y: 0.9 })
  })
  it('[AC-203] 점수 설정·랠리 결과(규칙 계산)·서브 자리 이동이 이어져 다음 문제의 점수 상태가 됨', () => {
    const i = stage.steps.findIndex((s) => s.id === 'q-serve')
    const sc = sceneBefore(stage, i).score
    expect(sc).toMatchObject({ us: 1, them: 0, serving: 'us', usRight: 'partner' })
  })
  it('[AC-207] 강조 프리셋·대형 프리셋이 코트 안의 사각형·우리 편 좌표', () => {
    for (const [k, a] of Object.entries(AREAS)) {
      expect(a.rect.x0, k).toBeLessThan(a.rect.x1)
      expect(a.rect.y0, k).toBeLessThan(a.rect.y1)
    }
    expect(rectOf({ area: 'our_serve_right', tone: 'mint' })!.x0).toBe(0.5)
    for (const f of Object.values(FORMATIONS)) expect(Math.min(f.me.y, f.partner.y)).toBeGreaterThanOrEqual(0.5)
  })
})

// ── 판정 골든(FE ↔ BE): 입력·결과를 파일로 고정하고 서버 테스트(test_tutorial_lesson.py)가 같은 파일과 비교 ──
type Case = { step: string; answer: LessonAnswer; first?: boolean[] }
const CASES: Case[] = [
  { step: 'q-tech', answer: { choices: ['smash'] } },
  { step: 'q-tech', answer: { choices: ['drop'] } },
  { step: 'q-cards', answer: { choices: ['C'] } },
  { step: 'q-cards', answer: { choices: ['A'] } },
  { step: 'q-multi', answer: { choices: ['clear', 'drop', 'smash'] } },
  { step: 'q-multi', answer: { choices: ['clear', 'drop'] } },
  { step: 'q-multi', answer: { choices: ['clear', 'hairpin'] } },
  { step: 'q-inout', answer: { choices: ['in'] } },
  { step: 'q-rule', answer: { choices: ['ok'] } },
  { step: 'q-serve', answer: { server: 'me', side: 'left' } },
  { step: 'q-serve', answer: { server: 'partner', side: 'left' } },
  { step: 'q-serve-list', answer: { server: 'me', side: 'right' } },
  { step: 'q-serve-list', answer: { server: 'partner', side: 'left' } },
  { step: 'q-player', answer: { player: 'partner' } },
  { step: 'q-player', answer: { player: 'me' } },
  { step: 'q-pos', answer: { zone: 1 } },
  { step: 'q-pos', answer: { zone: 3 } },
  { step: 'q-pos', answer: { zone: 6 } },
  { step: 'q-form', answer: { choices: ['defense'] } },
  { step: 'q-form', answer: { choices: ['attack'] } },
  { step: 'q-seq', answer: { checkpoint: 0, choices: ['front'] }, first: [] },
  { step: 'q-seq', answer: { checkpoint: 1, choices: ['defense'] }, first: [true] },
  { step: 'q-seq', answer: { checkpoint: 2, choices: ['net'] }, first: [true, true] },
  { step: 'q-seq', answer: { checkpoint: 2, choices: ['net'] }, first: [true, false] },
]
function run() {
  return CASES.map((c) => {
    const i = stage.steps.findIndex((s) => s.id === c.step)
    const st = stage.steps[i]!
    const score = endState(buildTimeline(sceneBefore(stage, i), st.actions)).score
    return { ...c, expected: judgeQuestion(st.q!, c.answer, score, c.first) }
  })
}

describe('판정 골든(C-45)', () => {
  it('[AC-200] [AC-203] [AC-205] 모든 문제 유형 판정이 골든 파일과 같음(서버와 같은 규칙)', () => {
    const out = run()
    const file = golden('lesson_judge.json')
    if (process.env.UPDATE_GOLDEN === '1') fs.writeFileSync(file, JSON.stringify(out, null, 1) + '\n')
    expect(out).toEqual(JSON.parse(fs.readFileSync(file, 'utf8')))
  })
  it('[AC-200] 복수 선택: 빠뜨림 = 근접(빠진 보기 숨김·정답 비공개), 정답 아닌 보기 = 오답(보기별 표시)', () => {
    const r = run()
    const near = r[5]!.expected
    expect(near.verdict).toBe('near')
    expect(near.marks).toEqual({ clear: 'correct', drop: 'correct' })
    expect(near.correct).toEqual([])
    const wrong = r[6]!.expected
    expect(wrong.verdict).toBe('wrong')
    expect(wrong.marks).toMatchObject({ hairpin: 'wrong', drop: 'missed', smash: 'missed' })
    expect(wrong.feedback).toContain('헤어핀은 네트 앞')
  })
  it('[AC-205] 순서 판단: 지점마다 판정, 마지막 지점에서 모든 지점 첫 시도 정답일 때만 문제 정답', () => {
    const r = run()
    expect(r[20]!.expected.checkpoint).toMatchObject({ index: 0, verdict: 'correct', last: false, allFirst: null })
    expect(r[21]!.expected.checkpoint).toMatchObject({ verdict: 'wrong' })
    expect(r[22]!.expected.verdict).toBe('correct')
    expect(r[23]!.expected).toMatchObject({ verdict: 'wrong', checkpoint: { verdict: 'correct', allFirst: false } })
  })
  it('[AC-201] 판정 뒤에만 궤적 카드의 기술 이름이 공개됨', () => {
    expect(run()[2]!.expected.techniques).toEqual({ A: 'clear', B: 'smash', C: 'drop', D: 'drive' })
  })
  it('채점 문제 수 = 문제 단계 수(회차 상황 수)', () => {
    expect(questionSteps(stage)).toHaveLength(11)
  })
})
