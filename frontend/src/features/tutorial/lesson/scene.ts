// (CP-011, FR-028·AC-204) 단계 장면 계산(순수 함수 — 게임·Studio 미리보기가 함께 씀, 같은 데이터면 같은 흐름).
// 단계에 들어가면 그 단계의 동작(배치·자동 이동·자동 타격·셔틀·점수·서브권·서브 위치·대기)을 순서대로 재생합니다.
// 순서 규칙(CP-009와 같음): withPrev=false면 앞 묶음이 모두 끝난 뒤 시작, true면 앞 동작과 같은 묶음(묶음 시작 + 지연).
// 단계 사이 상태(선수·셔틀·점수)는 이어집니다(순간이동 없음 — 이동은 항상 그 시각의 실제 위치에서 출발).
import { sample } from './shots'
import { afterRally, servePositions } from './serve'
import type { Action, LessonStage, PlayerId, Players, Pt, Score, ShotSpec, ShuttleStatus, Step } from './types'

export const PLAYER_IDS: PlayerId[] = ['me', 'partner', 'oppA', 'oppB']
export interface ShuttleNow { x: number; y: number; h: number; status: ShuttleStatus }
export interface SceneState { players: Players; shuttle: ShuttleNow; score: Score | null }

interface PSeg { t0: number; t1: number; from: Pt; to: Pt }
interface SSeg { t0: number; t1: number; kind: 'shot'; shot: ShotSpec; after: 'receivable' | 'grounded' }
interface MSeg { t0: number; t1: number; kind: 'move'; from: ShuttleNow; to: ShuttleNow }
export interface Timeline {
  start: SceneState
  players: Record<PlayerId, PSeg[]>
  shuttle: (SSeg | MSeg)[]
  scores: { t: number; score: Score }[]
  shots: { t0: number; t1: number; shot: ShotSpec; hitter: PlayerId | null }[]
  end: number
}

const inOut = (p: number) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2)
const lerp = (a: number, b: number, p: number) => a + (b - a) * p
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

export const durationOf = (a: Action): number => {
  switch (a.t) {
    case 'shot': return Math.max(1, a.shot.traj.ms)
    case 'score': case 'rally': return 0
    default: return Math.max(0, a.ms)
  }
}

function posAt(segs: PSeg[], base: Pt, t: number): Pt {
  let s: PSeg | undefined
  for (const x of segs) if (x.t0 <= t) s = x
  if (!s) return base
  const span = s.t1 - s.t0
  const p = span <= 0 ? 1 : inOut(clamp01((t - s.t0) / span))
  return { x: lerp(s.from.x, s.to.x, p), y: lerp(s.from.y, s.to.y, p) }
}

function shuttleAt(tl: Pick<Timeline, 'shuttle' | 'start'>, t: number): ShuttleNow & { flying: boolean; shot: ShotSpec | null; p: number } {
  let s: SSeg | MSeg | undefined
  for (const x of tl.shuttle) if (x.t0 <= t) s = x
  if (!s) return { ...tl.start.shuttle, flying: false, shot: null, p: 0 }
  const span = s.t1 - s.t0
  const k = span <= 0 ? 1 : clamp01((t - s.t0) / span)
  if (s.kind === 'move') {
    const p = inOut(k)
    return { x: lerp(s.from.x, s.to.x, p), y: lerp(s.from.y, s.to.y, p), h: lerp(s.from.h, s.to.h, p), status: k >= 1 ? s.to.status : s.from.status, flying: false, shot: null, p: k }
  }
  const q = sample(s.shot, k)
  const done = k >= 1
  return {
    x: q.x, y: q.y, h: done ? (s.after === 'grounded' ? 0 : s.shot.traj.h1) : q.h,
    status: done ? (s.after === 'grounded' ? 'down' : 'receivable') : 'receivable', flying: !done, shot: s.shot, p: k,
  }
}

function scoreAt(tl: Pick<Timeline, 'scores' | 'start'>, t: number): Score | null {
  let s = tl.start.score
  for (const x of tl.scores) if (x.t <= t) s = x.score
  return s
}

/** 동작 목록 → 시간표. 문제는 issues로(재생은 계속) */
export function buildTimeline(start: SceneState, actions: Action[]): Timeline & { issues: string[] } {
  const tl: Timeline = { start, players: { me: [], partner: [], oppA: [], oppB: [] }, shuttle: [], scores: [], shots: [], end: 0 }
  const issues: string[] = []
  let gStart = 0, gEnd = 0
  actions.forEach((a, i) => {
    if (i > 0 && !a.withPrev) gStart = gEnd
    const t0 = gStart + Math.max(0, a.delayMs ?? 0)
    const t1 = t0 + durationOf(a)
    gEnd = Math.max(gEnd, t1)
    const pos = (p: PlayerId) => posAt(tl.players[p], start.players[p], t0)
    const moveTo = (p: PlayerId, to: Pt) => tl.players[p].push({ t0, t1, from: pos(p), to })
    switch (a.t) {
      case 'setup':
        for (const p of PLAYER_IDS) if (a.players[p]) moveTo(p, a.players[p]!)
        break
      case 'move':
        moveTo(a.player, a.to)
        break
      case 'servePos': {
        const sc = scoreAt(tl, t0)
        if (!sc) { issues.push(`${i + 1}번 동작: 점수판이 없어 서브 위치를 계산할 수 없습니다`); break }
        const sp = servePositions(sc)
        for (const p of PLAYER_IDS) moveTo(p, sp[p])
        break
      }
      case 'shot': {
        const cur = shuttleAt(tl, t0)
        if (cur.flying) issues.push(`${i + 1}번 동작: 셔틀이 날아가는 중에 다시 칩니다`)
        tl.shuttle.push({ t0, t1, kind: 'shot', shot: a.shot, after: a.after })
        tl.shots.push({ t0, t1, shot: a.shot, hitter: a.hitter })
        break
      }
      case 'shuttle': {
        const cur = shuttleAt(tl, t0)
        tl.shuttle.push({ t0, t1, kind: 'move', from: { x: cur.x, y: cur.y, h: cur.h, status: cur.status }, to: { x: a.at.x, y: a.at.y, h: a.h, status: a.status } })
        break
      }
      case 'score':
        tl.scores.push({ t: t0, score: a.score })
        break
      case 'rally': {
        const sc = scoreAt(tl, t0)
        if (!sc) { issues.push(`${i + 1}번 동작: 점수판이 없어 랠리 결과를 반영할 수 없습니다`); break }
        tl.scores.push({ t: t0, score: afterRally(sc, a.winner) })
        break
      }
      case 'wait':
        break
    }
  })
  tl.end = gEnd
  return { ...tl, issues }
}

export interface Frame extends SceneState { flying: boolean; shot: ShotSpec | null }
export function frameAt(tl: Timeline, t: number): Frame {
  const players = Object.fromEntries(PLAYER_IDS.map((p) => [p, posAt(tl.players[p], tl.start.players[p], t)])) as unknown as Players
  const sh = shuttleAt(tl, t)
  return { players, shuttle: { x: sh.x, y: sh.y, h: sh.h, status: sh.status }, score: scoreAt(tl, t), flying: sh.flying, shot: sh.shot }
}
export const endState = (tl: Timeline): SceneState => { const f = frameAt(tl, tl.end); return { players: f.players, shuttle: f.shuttle, score: f.score } }

/** 지금 보여 줄 궤적선: 진행 중이거나 마지막으로 친 타격 */
export function pathShotAt(tl: Timeline, t: number): ShotSpec | null {
  let s: ShotSpec | null = null
  for (const x of tl.shots) if (x.t0 <= t) s = x.shot
  return s
}

export const initialScene = (stage: Pick<LessonStage, 'initial'>): SceneState => ({ players: stage.initial.players, shuttle: stage.initial.shuttle, score: stage.initial.score })

/** 한 단계가 끝난 뒤 상태(판정 뒤 재생·순차 지점 동작 포함). Studio '여기서부터 재생'·테스트 모드 시작 위치 계산용 */
export function afterStep(start: SceneState, step: Step): SceneState {
  let s = endState(buildTimeline(start, step.actions))
  for (const cp of step.q?.checkpoints ?? []) s = endState(buildTimeline(s, cp.actions))
  if (step.q?.after?.length) s = endState(buildTimeline(s, step.q.after))
  return s
}
/** index 단계에 들어가기 직전 상태 */
export function sceneBefore(stage: LessonStage, index: number): SceneState {
  let s = initialScene(stage)
  for (let i = 0; i < index && i < stage.steps.length; i++) s = afterStep(s, stage.steps[i]!)
  return s
}

/** 채점 문제 단계 번호(1부터) — 서버 회차의 상황 번호와 같음 */
export const questionSteps = (stage: Pick<LessonStage, 'steps'>) => stage.steps.map((s, i) => ({ s, i })).filter((x) => x.s.kind === 'question')
