// [검증용 샘플] 요청서 14장 연속 랠리 예시. 실제 전술 콘텐츠가 아닙니다.
// 사용자가 지정한 값: 문제 1 초기 배치(상대 A 2·상대 B 8·나 4·파트너 6, 9분할), 상대 B 드롭 → 우리 3, 정답 5,
//   문제 2: 연속, 파트너가 우리 4에서 언더 → 상대 3, 정답 영역 6분할.
// 그 밖의 값(파트너 이동 목표, 질문 시점, 피드백, 최종 대형, 문제 2 정답)은 재생 확인을 위한 [검증용 임시] 값입니다.
import { zoneCenter, zoneNumbers } from '../geometry/zones'
import { SAMPLE_COURSE } from '../product/sync'
import { clone, emptyDoc } from './ops'
import type { AnswerMap, Doc, Grid, Problem } from './types'

const TEMP = '[검증용 임시]'

function answers(grid: Grid, correct: number, correctNote: string): AnswerMap {
  const m: AnswerMap = {}
  for (const z of zoneNumbers(grid)) m[String(z)] = z === correct ? { verdict: 'correct', feedback: correctNote } : { verdict: 'wrong', feedback: `${TEMP} 피드백 — 제작자가 직접 작성하세요` }
  return m
}

export function sampleDoc(): Doc {
  const d = emptyDoc()
  d.meta.title = '[검증용 샘플] 시나리오 모음'
  d.courses.push(clone(SAMPLE_COURSE))
  d.stages.push({ id: 'S-sample', courseId: 'sample', title: '[검증용 샘플] 편집기 기능 확인' })
  d.scenarios.push({ id: 'R-sample', stageId: 'S-sample', title: '[검증용 샘플] 연속 랠리: 드롭 → 언더', kind: 'rally', problemIds: ['Q-sample-1', 'Q-sample-2'], sample: true })
  const o = (n: number) => zoneCenter(n, 'opp', 9)
  const u = (n: number) => zoneCenter(n, 'our', 9)
  const partnerReceive = { x: 0.78, y: 0.615 } // [검증용 임시] 파트너가 드롭을 받으러 가는 지점
  const q1: Problem = {
    id: 'Q-sample-1', scenarioId: 'R-sample', title: '상대 드롭 대응',
    situation: '상대 B가 드롭을 쳐서 셔틀콕을 우리 코트 3번 방향으로 보낸다. 파트너가 받으러 이동한다.',
    prompt: '파트너가 드롭을 받아칠 때 4번에 서 있던 나는 어디로 이동해야 하는가?',
    goal: '', hint: '', link: { mode: 'independent', prevId: null },
    grids: { our: 9, opp: 9, answer: 9 },
    initial: { oppA: o(2), oppB: o(8), me: u(4), partner: u(6), shuttle: { ...o(8), h: 1.0, status: 'ready' } },
    events: [
      { id: 'e-q1-drop', kind: 'shot', withPrev: false, delayMs: 300, durationMs: 1000, hitter: 'oppB', shotType: 'drop', from: null, to: u(3), after: 'receivable' },
      { id: 'e-q1-partner', kind: 'move', withPrev: true, delayMs: 200, durationMs: 700, player: 'partner', to: partnerReceive, note: `${TEMP} 이동 목표` },
    ],
    askAt: { eventId: 'e-q1-partner', progress: 1 }, choiceMoveMs: 600,
    answers: { '6': {}, '9': answers(9, 5, '정답(사용자 지정 5번). 피드백 문구는 [검증용 임시]') },
    recommended: { me: u(5) },
    afterEvents: [], finalMoveMs: 800, branches: null, sample: true,
    final: { oppA: o(2), oppB: o(8), me: u(5), partner: partnerReceive, shuttle: { ...u(3), h: 0.6, status: 'receivable' } },
    notes: `${TEMP} 파트너 이동 목표·질문 시점·피드백·최종 대형(파트너·상대·셔틀)은 재생 확인용 임시값입니다.`,
  }
  const q2: Problem = {
    id: 'Q-sample-2', scenarioId: 'R-sample', title: '파트너의 언더 이후 수비 대형',
    situation: '문제 1의 최종 상태에서 이어진다. 파트너가 우리 코트 4번 위치에서 언더(리프트)로 상대 코트 3번 방향에 보낸다.',
    prompt: '파트너가 언더로 셔틀콕을 보냈을 때 나는 어디로 이동해야 하는가?',
    goal: '', hint: '', link: { mode: 'continued', prevId: 'Q-sample-1' },
    grids: { our: 9, opp: 9, answer: 6 },
    initial: null,
    events: [
      { id: 'e-q2-partner', kind: 'move', withPrev: false, delayMs: 0, durationMs: 700, player: 'partner', to: u(4), note: '파트너가 타구 위치(우리 4번)로 이동 — 사용자 지정 위치' },
      { id: 'e-q2-shuttle', kind: 'shuttle', withPrev: true, delayMs: 0, durationMs: 700, to: { x: u(4).x + 0.04, y: u(4).y - 0.02 }, h: 0.8, status: 'receivable', note: `${TEMP} 셔틀을 파트너 타구 지점으로 옮기는 명시 이벤트` },
      { id: 'e-q2-lift', kind: 'shot', withPrev: false, delayMs: 100, durationMs: 1300, hitter: 'partner', shotType: 'lift', from: null, to: o(3), after: 'receivable' },
    ],
    askAt: { eventId: 'e-q2-lift', progress: 0.35 }, choiceMoveMs: 600,
    answers: { '6': answers(6, 4, `${TEMP} 정답 — 실제 정답이 아닙니다. 제작자가 직접 정하세요`), '9': {} },
    recommended: {}, afterEvents: [], final: null, finalMoveMs: 800, branches: null, sample: true,
    notes: `${TEMP} 셔틀 이동 이벤트·질문 시점(비행 35%)·정답(6분할 4번)·피드백은 재생 확인용 임시값입니다. 나는 문제 1의 9분할 5번 좌표를 그대로 이어받습니다(6분할에서는 3|4 경계).`,
  }
  d.problems[q1.id] = q1
  d.problems[q2.id] = q2
  return d
}
