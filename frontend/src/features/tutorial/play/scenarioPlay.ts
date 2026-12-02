// (CP-009, AC-185) 시나리오 형식 스테이지를 실제 원근 경기장에서 재생하기 위한 순수 계산(렌더링과 분리, NFR-009).
// 재생은 편집기와 같은 공통 엔진(../scenario/engine)으로 계산하고, 여기서는
//  ① 공개 문제(+ 판정 뒤 공개 데이터)를 엔진 입력 문서로 만들고 ② 정규화 좌표를 경기장 좌표계로 바꿉니다.
// 좌표 변환(ASM-035): 정규화(x 0–1 가로, y 0–1 세로, 네트 0.5, 위 = 상대 편) → 코트 단위(가로 0–61 × 세로 0–134, 네트 67)
//   → StadiumCourt가 courtProjection.project로 원근 위치를 계산. 정규화 좌표를 화면 픽셀로 직접 쓰지 않습니다.
// 높이: 엔진 m → 코트 단위(1단위 = 0.1m, 가로 6.1m = 61단위)
import type { Judgement, PublicProblem, ScenarioReveal, Verdict } from '../api'
import type { Pt as CourtPt } from '../court/cells'
import { answersOf, planProblem, type Plan, type Sampled } from '../scenario/engine'
import type { Doc, Formation, Problem, Pt, State, ZoneAnswer } from '../scenario/types'
import { zoneCenter } from '../scenario/zones'

export const COURT_UNITS = { w: 61, l: 134, perMeter: 10 } as const

export const toCourt = (p: Pt): [number, number] => [p.x * COURT_UNITS.w, p.y * COURT_UNITS.l]
export const fromCourt = ([x, y]: CourtPt): Pt => ({ x: x / COURT_UNITS.w, y: y / COURT_UNITS.l })

/** 엔진 샘플 → 경기장 그리기 입력(상대 A = 첫 번째 상대 그림, 상대 B = 두 번째). 숨긴 셔틀은 그리지 않음 */
export function courtView(s: Sampled) {
  return {
    me: toCourt(s.me),
    partner: toCourt(s.partner),
    opponents: [toCourt(s.oppA), toCourt(s.oppB)],
    shuttle: s.shuttle.hidden ? undefined : { at: toCourt(s.shuttle), h: s.shuttle.h * COURT_UNITS.perMeter },
  }
}

/** 답 분할(6·9) → 경기장 열 수(행은 3) */
export const colsOf = (p: Pick<Problem, 'grids'>) => (p.grids.answer === 6 ? 2 : 3)

/** 엔진 입력용 문제: 공개 데이터 + 시작 상태 + (판정 뒤) 고른 칸의 공개 데이터. 시작 상태를 직접 넣으므로 독립 문제로 계산 */
export function toProblem(pub: PublicProblem, start: State, answer?: { zone: number; a: ZoneAnswer }, reveal?: Pick<ScenarioReveal, 'formation' | 'afterEvents' | 'final'>): Problem {
  const g = String(pub.grids.answer) as '6' | '9'
  const answers: Problem['answers'] = { '6': {}, '9': {} }
  if (answer) answers[g][String(answer.zone)] = answer.a
  return {
    ...structuredClone(pub),
    scenarioId: '',
    link: { mode: 'independent', prevId: null },
    initial: structuredClone(start),
    // 질문 시점이 없으면 모든 이벤트가 끝난 뒤 질문(선택 없이는 다음으로 갈 수 없으므로)
    askAt: pub.askAt ?? { eventId: null, progress: 1 },
    answers,
    recommended: reveal?.formation ?? {},
    afterEvents: reveal?.afterEvents ?? [],
    final: reveal?.final ?? null,
    branches: null,
  }
}

const docOf = (p: Problem): Doc => ({ schemaVersion: 1, meta: { title: '', updatedAt: '' }, courses: [], stages: [], scenarios: [], problems: { [p.id]: p } })

/** 질문 전 재생 계획(선택 없음) */
export function prePlan(pub: PublicProblem, start: State): Plan | null {
  return planProblem(docOf(toProblem(pub, start)), pub.id, null)
}

/** 선택 뒤 재생 계획: 고른 칸으로 이동 → 후속 이벤트 → 대표 최종 대형 */
export function choicePlan(pub: PublicProblem, start: State, rv: ScenarioReveal): Plan | null {
  const a: ZoneAnswer = { verdict: rv.verdict, feedback: rv.feedback, target: rv.target, formation: rv.formation }
  return planProblem(docOf(toProblem(pub, start, { zone: rv.zone, a }, rv)), pub.id, rv.zone)
}

/** 올바른 움직임 보기: 첫 정답 칸으로 이동(목표점은 서버가 준 정답 이동 위치) */
export function correctPlan(pub: PublicProblem, start: State, j: Judgement): Plan | null {
  const zone = j.scenario?.correct[0] ?? j.answer
  const a: ZoneAnswer = { verdict: 'correct', feedback: j.correctReason, target: fromCourt(j.correctMove.me) }
  return planProblem(docOf(toProblem(pub, start, { zone, a })), pub.id, zone)
}

/** 대응(또는 권장) 대형 → 점선 원 위치(우리 편 선수만, ST14) */
export const formationRings = (f: Formation | undefined): CourtPt[] => (['me', 'partner'] as const).flatMap((id) => (f?.[id] ? [toCourt(f[id])] : []))

// ── 로컬 테스트 모드(AC-187): 스테이지 원본(판정 데이터 포함)으로 기기 안에서 서버와 같은 규칙으로 판정. 회차·진행 기록 없음

const zonesWith = (p: Problem, v: string) => Object.entries(answersOf(p)).filter(([, a]) => a.verdict === v).map(([z]) => Number(z)).sort((a, b) => a - b)

/** 서버 reveal과 같은 공개 데이터(고른 칸 피드백·목표점·대형, 정답·근접 칸, 후속 이벤트, 대표 최종 대형) */
export function revealOf(p: Problem, zone: number): ScenarioReveal {
  const a = answersOf(p)[String(zone)]
  const v = a?.verdict
  return {
    zone, verdict: v === 'correct' || v === 'near' ? v : 'wrong', feedback: a?.feedback ?? '', target: a?.target ?? null,
    formation: (a?.formation && Object.keys(a.formation).length ? a.formation : p.recommended) ?? {},
    correct: zonesWith(p, 'correct'), near: zonesWith(p, 'near'), afterEvents: p.afterEvents ?? [], final: p.final ?? null,
  }
}

/** 테스트 모드 판정(서버 응답과 같은 모양). 첫 판정은 호출하는 쪽이 기억(firstVerdict) */
export function localJudge(p: Problem, no: number, zone: number, first: Verdict | undefined, judged: number): Judgement {
  const rv = revealOf(p, zone)
  const verdict: Verdict = rv.verdict === 'near' ? 'allow' : rv.verdict
  const firstVerdict = first ?? verdict
  const best = rv.correct[0] ?? zone
  const target = (n: number) => toCourt(answersOf(p)[String(n)]?.target ?? zoneCenter(n, 'our', p.grids.answer))
  const mv = (n: number) => ({ cell: n, me: target(n), partnerCell: 0, partner: [0, 0] as [number, number] })
  return {
    situation: no, verdict, firstVerdict, points: firstVerdict === 'correct' ? 1 : 0, answer: best, allow: rv.near, landing: null, landingCell: null,
    move: mv(zone), correctMove: mv(best), reason: rv.feedback, correctReason: revealOf(p, best).feedback, judged, scenario: rv,
  }
}
