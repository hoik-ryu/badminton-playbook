// (CP-009) 튜토리얼 시나리오 공통 모듈 — 제품 게임(실제 원근 경기장)과 콘텐츠 편집기(CP-010부터 Studio, features/studio)가 함께 씀(같은 데이터·같은 선택이면 같은 흐름, AC-185).
// 게임 미리보기 엔진(순수 함수). 시나리오 데이터 + 사용자 선택 → 시각별 경기 상태.
// 같은 데이터·같은 선택이면 같은 흐름(결정적). React·DOM에 의존하지 않음 — 향후 제품 연결 시 재사용 가능.
import { meters, zoneCenter } from './zones'
import type {
  Doc, EntityId, GameEvent, Grid, PlayerId, Problem, Pt, ShotType, ShuttleStatus, State, ZoneAnswer,
} from './types'
import { PLAYERS } from './types'

export type Ease = 'linear' | 'inOut' | 'out'
export interface Seg {
  ev: string
  t0: number
  t1: number
  from: Pt
  to: Pt
  ease: Ease
  cut?: number // 이 시각 이후로는 진행하지 않음(질문 뒤 사용자 선택이 '나'를 넘겨받을 때)
  h0?: number
  h1?: number
  arc?: number
  status?: ShuttleStatus // 셔틀: 구간이 끝난 뒤 상태
  flying?: boolean
}
export type Tracks = Record<EntityId, Seg[]>
export interface Issue {
  level: 'error' | 'warning'
  code: string
  message: string
  eventId?: string
}
export interface Item { id: string; t0: number; t1: number; phase: 'pre' | 'after' | 'choice' | 'final' }
export type SampledShuttle = State['shuttle'] & { flying: boolean }
export type Sampled = Record<PlayerId, Pt> & { shuttle: SampledShuttle }

// ── 타구 프리셋(시각 표현용, 물리 시뮬레이션 아님). 높이 단위 m
export const SHOT_PRESET: Record<ShotType, { ms: number; arc: number; endH: number; ease: Ease }> = {
  clear: { ms: 1400, arc: 5.5, endH: 1.6, ease: 'linear' },
  lift: { ms: 1300, arc: 4.8, endH: 1.4, ease: 'linear' },
  drop: { ms: 1000, arc: 0.8, endH: 0.6, ease: 'out' },
  smash: { ms: 450, arc: 0, endH: 0.6, ease: 'linear' },
  drive: { ms: 600, arc: 0.2, endH: 1.0, ease: 'linear' },
  hairpin: { ms: 700, arc: 0.5, endH: 0.4, ease: 'out' },
  push: { ms: 600, arc: 0.1, endH: 0.7, ease: 'linear' },
  serve: { ms: 1000, arc: 1.2, endH: 1.0, ease: 'linear' },
  none: { ms: 300, arc: 0, endH: 1.0, ease: 'linear' },
}
export const MOVE_SPEED = 4 // m/s(기본 이동 시간 계산용)
export const moveMs = (a: Pt, b: Pt) => Math.round(Math.max(300, (meters(a, b) / MOVE_SPEED) * 1000) / 50) * 50
export const HIT_REACH_M = 1.5 // 타구자와 타구 위치가 이보다 멀면 경고
export const JUMP_M = 0.05 // 셔틀 위치 불일치 허용 오차

const easeFn = (e: Ease, p: number) => (e === 'linear' ? p : e === 'out' ? 1 - (1 - p) * (1 - p) : p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2)
const lerp = (a: number, b: number, p: number) => a + (b - a) * p
const lerpPt = (a: Pt, b: Pt, p: number): Pt => ({ x: lerp(a.x, b.x, p), y: lerp(a.y, b.y, p) })

export const emptyTracks = (): Tracks => ({ me: [], partner: [], oppA: [], oppB: [], shuttle: [] })
const cloneTracks = (t: Tracks): Tracks => ({ me: [...t.me], partner: [...t.partner], oppA: [...t.oppA], oppB: [...t.oppB], shuttle: [...t.shuttle] })

/** 묶음 일정: withPrev=false면 앞 묶음의 모든 이벤트가 끝난 뒤 새 묶음 시작, true면 현재 묶음 시작 + 지연 */
export function schedule(events: GameEvent[], offset = 0): Item[] {
  let stepStart = offset
  let stepEnd = offset
  return events.map((ev, i) => {
    if (i > 0 && !ev.withPrev) stepStart = stepEnd
    const t0 = stepStart + Math.max(0, ev.delayMs || 0)
    const t1 = t0 + Math.max(0, ev.durationMs || 0)
    stepEnd = Math.max(stepEnd, t1)
    return { id: ev.id, t0, t1, phase: 'pre' as const }
  })
}

function segAt(seg: Seg, t: number) {
  const tt = seg.cut != null ? Math.min(t, seg.cut) : t
  const span = seg.t1 - seg.t0
  const raw = span <= 0 ? 1 : Math.min(1, Math.max(0, (tt - seg.t0) / span))
  const p = easeFn(seg.ease, raw)
  return { pt: lerpPt(seg.from, seg.to, p), raw, p }
}

function lastSeg(segs: Seg[], t: number): Seg | undefined {
  let found: Seg | undefined
  for (const s of segs) if (s.t0 <= t) found = s
  return found
}

export function posAt(tracks: Tracks, base: State, id: PlayerId, t: number): Pt {
  const s = lastSeg(tracks[id], t)
  return s ? segAt(s, t).pt : base[id]
}

export function shuttleAt(tracks: Tracks, base: State, t: number): SampledShuttle {
  const s = lastSeg(tracks.shuttle, t)
  if (!s) return { ...base.shuttle, flying: false }
  const { pt, raw } = segAt(s, t)
  const done = raw >= 1 || (s.cut != null && t >= s.cut && raw >= 1)
  const h0 = s.h0 ?? base.shuttle.h
  const h1 = s.h1 ?? h0
  const arc = s.arc ?? 0
  const h = Math.max(0, lerp(h0, h1, raw) + arc * 4 * raw * (1 - raw))
  const prevStatus = (() => {
    const i = tracks.shuttle.indexOf(s)
    for (let k = i - 1; k >= 0; k--) if (tracks.shuttle[k]!.status) return tracks.shuttle[k]!.status!
    return base.shuttle.status
  })()
  return { ...pt, h: done ? h1 : h, status: done ? (s.status ?? prevStatus) : prevStatus, flying: !done && !!s.flying, hidden: base.shuttle.hidden && !s.flying ? base.shuttle.hidden : false }
}

export function sampleAt(tracks: Tracks, base: State, t: number): Sampled {
  return { me: posAt(tracks, base, 'me', t), partner: posAt(tracks, base, 'partner', t), oppA: posAt(tracks, base, 'oppA', t), oppB: posAt(tracks, base, 'oppB', t), shuttle: shuttleAt(tracks, base, t) }
}

export const toState = (s: Sampled): State => ({ me: s.me, partner: s.partner, oppA: s.oppA, oppB: s.oppB, shuttle: { x: s.shuttle.x, y: s.shuttle.y, h: s.shuttle.h, status: s.shuttle.status, ...(s.shuttle.hidden ? { hidden: true } : {}) } })

/** 이벤트를 트랙에 붙입니다. 출발점은 항상 그 시각의 실제 상태(선수 순간이동 없음). 문제는 issues로 돌려줌 */
export function applyEvents(tracks: Tracks, base: State, events: GameEvent[], offset: number, phase: Item['phase'], skipMeFrom: number | null = null) {
  const items = schedule(events, offset).map((it) => ({ ...it, phase }))
  const issues: Issue[] = []
  const order = items.map((it, i) => ({ it, ev: events[i]!, i })).sort((a, b) => a.it.t0 - b.it.t0 || a.i - b.i)
  for (const { it, ev } of order) {
    if (ev.durationMs <= 0 || !Number.isFinite(ev.durationMs) || ev.durationMs > 20000) issues.push({ level: 'error', code: 'bad_duration', message: '재생 시간은 0보다 크고 20초 이하여야 합니다', eventId: ev.id })
    if (ev.delayMs < 0 || !Number.isFinite(ev.delayMs)) issues.push({ level: 'error', code: 'bad_delay', message: '시작 지연은 0 이상이어야 합니다', eventId: ev.id })
    if (ev.kind === 'move') {
      if (skipMeFrom != null && ev.player === 'me' && it.t0 >= skipMeFrom) continue // 사용자 선택이 '나'를 넘겨받음(검증에서 충돌로 표시)
      if (!ev.to) { issues.push({ level: 'error', code: 'move_to_missing', message: `${ev.player} 이동 도착 위치가 없습니다`, eventId: ev.id }); continue }
      const segs = tracks[ev.player]
      const last = segs[segs.length - 1]
      if (last && last.t1 > it.t0 && (last.cut == null || last.cut > it.t0)) issues.push({ level: 'error', code: 'move_overlap', message: '같은 선수의 이동 이벤트가 동시에 겹칩니다', eventId: ev.id })
      const from = posAt(tracks, base, ev.player, it.t0)
      segs.push({ ev: ev.id, t0: it.t0, t1: it.t1, from, to: ev.to, ease: 'inOut' })
    } else if (ev.kind === 'shuttle') {
      const cur = shuttleAt(tracks, base, it.t0)
      tracks.shuttle.push({ ev: ev.id, t0: it.t0, t1: it.t1, from: { x: cur.x, y: cur.y }, to: ev.to ?? { x: cur.x, y: cur.y }, ease: 'inOut', h0: cur.h, h1: ev.h, arc: 0, status: ev.status })
    } else {
      const cur = shuttleAt(tracks, base, it.t0)
      if (!ev.hitter) issues.push({ level: 'error', code: 'shot_hitter_missing', message: '타구자가 없습니다', eventId: ev.id })
      if (!ev.shotType) issues.push({ level: 'warning', code: 'shot_type_missing', message: '타구 종류가 없습니다(재생은 드라이브 모양으로 표시)', eventId: ev.id })
      if (cur.flying) issues.push({ level: 'error', code: 'shot_while_flying', message: '셔틀이 아직 날아가는 중에 타구합니다', eventId: ev.id })
      if (cur.status === 'down') issues.push({ level: 'error', code: 'shot_from_down', message: '바닥에 떨어진 셔틀을 설명 없이 다시 칩니다(셔틀 상태 변경 이벤트 필요)', eventId: ev.id })
      const from = ev.from ?? { x: cur.x, y: cur.y }
      if (ev.from && meters(ev.from, cur) > JUMP_M) issues.push({ level: 'warning', code: 'shuttle_jump', message: `셔틀 출발 위치가 현재 셔틀 위치와 ${meters(ev.from, cur).toFixed(2)}m 다릅니다(순간이동)`, eventId: ev.id })
      if (ev.hitter) {
        const hp = posAt(tracks, base, ev.hitter, it.t0)
        const d = meters(hp, from)
        if (d > HIT_REACH_M) issues.push({ level: 'warning', code: 'hitter_far', message: `타구자 위치와 타구 위치가 ${d.toFixed(1)}m 떨어져 있습니다`, eventId: ev.id })
      }
      if (!ev.to) { issues.push({ level: 'error', code: 'shot_to_missing', message: '셔틀 도착 위치가 없습니다', eventId: ev.id }); continue }
      if (ev.shotType === 'none') continue
      const pr = SHOT_PRESET[ev.shotType ?? 'drive']
      const last = tracks.shuttle[tracks.shuttle.length - 1]
      if (last && last.t1 > it.t0) issues.push({ level: 'error', code: 'shuttle_overlap', message: '셔틀 이동이 동시에 겹칩니다', eventId: ev.id })
      tracks.shuttle.push({
        ev: ev.id, t0: it.t0, t1: it.t1, from, to: ev.to, ease: pr.ease, flying: true,
        h0: cur.h, h1: ev.after === 'grounded' ? 0 : ev.endH ?? pr.endH, arc: ev.arc ?? pr.arc,
        status: ev.after === 'grounded' ? 'down' : 'receivable',
      })
    }
  }
  const end = items.reduce((m, it) => Math.max(m, it.t1), offset)
  return { items, issues, end }
}

// ── 문제 단위 계획
export const answersOf = (p: Problem, g: Grid = p.grids.answer) => p.answers[String(g) as '6' | '9'] ?? {}
export const zoneAnswer = (p: Problem, zone: number, g: Grid = p.grids.answer): ZoneAnswer | undefined => answersOf(p, g)[String(zone)]
export const choiceTarget = (p: Problem, zone: number): Pt => zoneAnswer(p, zone)?.target ?? zoneCenter(zone, 'our', p.grids.answer)
export const correctZones = (p: Problem) => Object.entries(answersOf(p)).filter(([, a]) => a.verdict === 'correct').map(([z]) => Number(z)).sort((a, b) => a - b)
/** 대표 선택(첫 정답) — 편집 화면 경로 표시·최종 대형이 없을 때의 끝 상태 계산용 */
export const representativeChoice = (p: Problem): number | null => correctZones(p)[0] ?? null

export interface Plan {
  pid: string
  start: State
  tracks: Tracks
  items: Item[]
  askTime: number | null
  preEnd: number
  choice: number | null
  choiceTarget: Pt | null
  tFeedback: number | null
  afterEnd: number | null
  end: number
  finalState: State
  frozen: State | null
  issues: Issue[]
}

export function askTimeOf(p: Problem, items: Item[], preEnd: number): number | null {
  if (!p.askAt) return null
  if (p.askAt.eventId == null) return preEnd
  const it = items.find((x) => x.id === p.askAt!.eventId)
  if (!it) return null
  const pr = Math.min(1, Math.max(0, p.askAt.progress))
  return it.t0 + (it.t1 - it.t0) * pr
}

export function resolveInitial(doc: Doc, pid: string, seen: Set<string> = new Set()): State | null {
  const p = doc.problems[pid]
  if (!p || seen.has(pid)) return null
  if (p.link.mode === 'continued') {
    const prev = p.link.prevId ? doc.problems[p.link.prevId] : undefined
    if (!prev) return null
    seen.add(pid)
    return finalStateOf(doc, prev.id, seen)
  }
  return p.initial
}

export function finalStateOf(doc: Doc, pid: string, seen: Set<string> = new Set()): State | null {
  const p = doc.problems[pid]
  if (!p) return null
  if (p.final) return p.final
  const plan = planProblem(doc, pid, representativeChoice(p), seen)
  return plan ? plan.finalState : null
}

export function planProblem(doc: Doc, pid: string, choice: number | null, seen: Set<string> = new Set()): Plan | null {
  const p = doc.problems[pid]
  if (!p) return null
  const start = resolveInitial(doc, pid, new Set(seen))
  if (!start) return null
  const tracks = emptyTracks()
  const pre = applyEvents(tracks, start, p.events, 0, 'pre')
  const issues = [...pre.issues]
  const items: Item[] = [...pre.items]
  const askTime = askTimeOf(p, pre.items, pre.end)
  if (choice == null || askTime == null) {
    const end = askTime ?? pre.end
    const st = toState(sampleAt(tracks, start, end))
    return { pid, start, tracks, items, askTime, preEnd: pre.end, choice: null, choiceTarget: null, tFeedback: null, afterEnd: null, end, finalState: p.final ?? st, frozen: askTime != null ? st : null, issues }
  }
  const frozen = toState(sampleAt(tracks, start, askTime))
  // 질문 뒤: '나'는 사용자 선택이 넘겨받음 — 질문 시각 이후 예약된 '나' 이동은 버리고, 진행 중이던 이동은 그 자리에서 멈춤
  const t2 = rebuildWithoutMeAfter(p, start, askTime)
  const target = choiceTarget(p, choice)
  const meFrom = posAt(t2.tracks, start, 'me', askTime)
  t2.tracks.me.push({ ev: '__choice', t0: askTime, t1: askTime + p.choiceMoveMs, from: meFrom, to: target, ease: 'inOut' })
  items.push({ id: '__choice', t0: askTime, t1: askTime + p.choiceMoveMs, phase: 'choice' })
  const tFeedback = Math.max(askTime + p.choiceMoveMs, t2.preEnd)
  const after = applyEvents(t2.tracks, start, p.afterEvents, tFeedback, 'after')
  issues.push(...after.issues)
  items.push(...after.items)
  let end = after.end
  if (p.final) {
    const tf = after.end
    let moved = false
    for (const id of PLAYERS) {
      const cur = posAt(t2.tracks, start, id, tf)
      if (meters(cur, p.final[id]) > 0.001) { t2.tracks[id].push({ ev: '__final', t0: tf, t1: tf + p.finalMoveMs, from: cur, to: p.final[id], ease: 'inOut' }); moved = true }
    }
    const cs = shuttleAt(t2.tracks, start, tf)
    const fs = p.final.shuttle
    if (meters(cs, fs) > 0.001 || Math.abs(cs.h - fs.h) > 0.001 || cs.status !== fs.status) {
      t2.tracks.shuttle.push({ ev: '__final', t0: tf, t1: tf + p.finalMoveMs, from: { x: cs.x, y: cs.y }, to: { x: fs.x, y: fs.y }, ease: 'inOut', h0: cs.h, h1: fs.h, arc: 0, status: fs.status })
      moved = true
    }
    if (moved) { items.push({ id: '__final', t0: tf, t1: tf + p.finalMoveMs, phase: 'final' }); end = tf + p.finalMoveMs }
  }
  const finalState = p.final ?? toState(sampleAt(t2.tracks, start, end))
  return { pid, start, tracks: t2.tracks, items, askTime, preEnd: t2.preEnd, choice, choiceTarget: target, tFeedback, afterEnd: after.end, end, finalState, frozen, issues }
}

function rebuildWithoutMeAfter(p: Problem, start: State, askTime: number) {
  const tracks = emptyTracks()
  const r = applyEvents(tracks, start, p.events, 0, 'pre', askTime)
  for (const s of tracks.me) if (s.t0 < askTime && s.t1 > askTime) s.cut = askTime
  return { tracks, preEnd: r.end }
}

export { cloneTracks }
