import { planProblem, posAt, representativeChoice, shuttleAt, type Plan } from '../engine/engine'
import { meters, sideOf, zoneCenter, zoneOf } from '../geometry/zones'
import type { Doc, EntityId, GameEvent, Grid, PlayerId, Problem, Pt, ShotType, State } from '../model/types'
import { isOurPlayer, PLAYERS } from '../model/types'

export type Phase = 'A' | 'B' | 'C' | 'D'
export const PHASE_LABEL: Record<Phase, string> = { A: '초기 배치', B: '타구·이동', C: '정답 설정', D: '최종 대형' }

export interface UI {
  pid: string | null
  phase: Phase
  entity: EntityId | null
  eventId: string | null
  zone: number | null
  cMode: 'zones' | 'recommended' | 'zoneFormation' | 'target'
  dMode: 'final' | 'after'
  pickFrom: boolean // 선택한 타구의 출발 위치를 코트 클릭으로 지정
  scrub: number | null
  snap: boolean
  mode: 'edit' | 'play'
  scope: 'problem' | 'rally'
  showAnswers: boolean
  lastShot: ShotType
}

export const initialUI = (pid: string | null): UI => ({
  pid, phase: 'A', entity: 'me', eventId: null, zone: null, cMode: 'zones', dMode: 'final', pickFrom: false,
  scrub: null, snap: false, mode: 'edit', scope: 'rally', showAnswers: false, lastShot: 'clear',
})

export interface Ctx {
  doc: Doc
  p: Problem
  ui: UI
  setUi: (patch: Partial<UI>) => void
  /** 현재 문제를 고침(문서 복제본에서 실행, 되돌리기 기록) */
  edit: (fn: (p: Problem, d: Doc) => void) => void
  renameProblem: (from: string, to: string) => void
  unlink: (pid: string) => void
  linkPrev: (pid: string) => void
  addContinuedAfter: (pid: string) => void
  plan: Plan | null // 선택 없음(질문 시점까지)
  rep: Plan | null // 대표 정답 선택으로 끝까지
  start: State | null
}

export const makePlans = (doc: Doc, pid: string) => {
  const p = doc.problems[pid]!
  const plan = planProblem(doc, pid, null)
  const rc = representativeChoice(p)
  const rep = rc != null ? planProblem(doc, pid, rc) : null
  return { plan, rep, start: plan?.start ?? null }
}

/** 영역 맞추기(선택 사항): 그 코트의 배치 분할 영역 중앙으로 */
export function snapPt(pt: Pt, p: Problem, on: boolean, grid?: Grid): Pt {
  if (!on) return pt
  const side = sideOf(pt)
  const g = grid ?? (side === 'our' ? p.grids.our : p.grids.opp)
  return zoneCenter(zoneOf(pt, side, g), side, g)
}

export const sideOk = (id: PlayerId, pt: Pt) => (isOurPlayer(id) ? pt.y >= 0.5 : pt.y <= 0.5)

/** 타구자 추정: 그 시각 셔틀에 가장 가까운 선수(편집 기본값일 뿐, 제작자가 바꿈) */
export function nearestPlayer(plan: Plan | null, t: number): PlayerId | null {
  if (!plan) return null
  const sh = shuttleAt(plan.tracks, plan.start, t)
  let best: PlayerId | null = null
  let d = Infinity
  for (const id of PLAYERS) {
    const dd = meters(posAt(plan.tracks, plan.start, id, t), sh)
    if (dd < d) { d = dd; best = id }
  }
  return best
}

export const listOf = (p: Problem, key: 'events' | 'afterEvents'): GameEvent[] => p[key]
export const findEvent = (p: Problem, id: string | null) => (id ? [...p.events, ...p.afterEvents].find((e) => e.id === id) ?? null : null)
export const listKeyOf = (p: Problem, id: string) => (p.events.some((e) => e.id === id) ? 'events' : 'afterEvents')
