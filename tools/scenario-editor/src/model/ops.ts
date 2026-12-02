// 문서 조작(순수 함수: 새 문서를 돌려줌). 참조가 깨지지 않게 삭제·연결 해제·복제는 승계 상태를 스냅숏으로 보존합니다.
import { finalStateOf, moveMs, resolveInitial, SHOT_PRESET } from '../engine/engine'
import { zoneCenter } from '../geometry/zones'
import type { Doc, GameEvent, Grid, MoveEvent, PlayerId, Problem, Pt, Scenario, ShotEvent, ShotType, State } from './types'
import { SCHEMA_VERSION } from './types'

let counter = 0
export const uid = (prefix: string) => `${prefix}-${Date.now().toString(36).slice(-4)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 4)}`
export const clone = <T,>(v: T): T => structuredClone(v)

export const DEFAULT_COURSES = [
  { id: 'intro', name: '입문자', defaultGrid: 6 as Grid },
  { id: 'starter', name: '왕초급', defaultGrid: 9 as Grid },
  { id: 'basic', name: '초급', defaultGrid: 9 as Grid },
]

/** 새 독립 문제의 기본 배치(9분할 기준: 상대 2·8, 우리 4·6 — 위치는 제작자가 바로 바꿈) */
export function defaultState(): State {
  return {
    oppA: zoneCenter(2, 'opp', 9), oppB: zoneCenter(8, 'opp', 9),
    me: zoneCenter(4, 'our', 9), partner: zoneCenter(6, 'our', 9),
    shuttle: { ...zoneCenter(8, 'opp', 9), h: 1.0, status: 'ready' },
  }
}

export function emptyDoc(): Doc {
  return { schemaVersion: SCHEMA_VERSION, meta: { title: '시나리오 모음', updatedAt: new Date().toISOString() }, courses: clone(DEFAULT_COURSES), stages: [], scenarios: [], problems: {} }
}

export function newProblem(scenarioId: string, grid: Grid): Problem {
  return {
    id: uid('P'), scenarioId, title: '새 문제', situation: '', prompt: '', goal: '', hint: '',
    link: { mode: 'independent', prevId: null },
    grids: { our: grid, opp: grid, answer: grid },
    initial: defaultState(), events: [], askAt: { eventId: null, progress: 1 }, choiceMoveMs: 600,
    answers: { '6': {}, '9': {} }, recommended: {}, afterEvents: [], final: null, finalMoveMs: 800, branches: null,
  }
}

export function newShot(hitter: PlayerId | null, to: Pt | null, type: ShotType = 'clear', withPrev = false): ShotEvent {
  return { id: uid('e'), kind: 'shot', withPrev, delayMs: 0, durationMs: SHOT_PRESET[type].ms, hitter, shotType: type, from: null, to, after: 'receivable' }
}
export function newMove(player: PlayerId, from: Pt, to: Pt, withPrev = true): MoveEvent {
  return { id: uid('e'), kind: 'move', withPrev, delayMs: 0, durationMs: moveMs(from, to), player, to }
}

const courseGrid = (doc: Doc, scenarioId: string): Grid => {
  const sc = doc.scenarios.find((s) => s.id === scenarioId)
  const st = sc && doc.stages.find((s) => s.id === sc.stageId)
  return doc.courses.find((c) => c.id === st?.courseId)?.defaultGrid ?? 9
}

export function addStage(doc: Doc, courseId: string, title = '새 스테이지') {
  const d = clone(doc)
  const st = { id: uid('S'), courseId, title }
  d.stages.push(st)
  return { doc: d, id: st.id }
}

export function addScenario(doc: Doc, stageId: string, title = '새 랠리', kind: Scenario['kind'] = 'rally') {
  const d = clone(doc)
  const sc: Scenario = { id: uid('R'), stageId, title, kind, problemIds: [] }
  d.scenarios.push(sc)
  return { doc: d, id: sc.id }
}

export function addProblem(doc: Doc, scenarioId: string, afterId?: string | null) {
  const d = clone(doc)
  const p = newProblem(scenarioId, courseGrid(d, scenarioId))
  d.problems[p.id] = p
  const sc = d.scenarios.find((s) => s.id === scenarioId)!
  const i = afterId ? sc.problemIds.indexOf(afterId) : -1
  sc.problemIds.splice(i >= 0 ? i + 1 : sc.problemIds.length, 0, p.id)
  return { doc: d, id: p.id }
}

/** 연속 문제 추가: 이전 문제 최종 상태를 참조로 승계(initial=null), 분할은 이전 문제와 같게 시작 */
export function addContinued(doc: Doc, prevId: string) {
  const prev = doc.problems[prevId]!
  const r = addProblem(doc, prev.scenarioId, prevId)
  const p = r.doc.problems[r.id]!
  p.link = { mode: 'continued', prevId }
  p.initial = null
  p.grids = clone(prev.grids)
  p.title = `${prev.title} → 이어서`
  // 기존에 prev를 잇던 다음 문제가 있으면 새 문제 뒤로 연결을 옮겨 랠리가 끊기지 않게 함
  for (const q of Object.values(r.doc.problems)) if (q.id !== p.id && q.link.mode === 'continued' && q.link.prevId === prevId) q.link.prevId = p.id
  return r
}

/** 승계 상태를 스냅숏으로 굳혀 독립 문제로 바꿈(데이터 유실 없음) */
function detach(doc: Doc, q: Problem) {
  q.initial = resolveInitial(doc, q.id) ?? q.initial ?? null
  q.link = { mode: 'independent', prevId: null }
}

export function unlinkProblem(doc: Doc, pid: string) {
  const d = clone(doc)
  detach(doc, d.problems[pid]!)
  return d
}

export function linkToPrevious(doc: Doc, pid: string) {
  const d = clone(doc)
  const p = d.problems[pid]!
  const sc = d.scenarios.find((s) => s.id === p.scenarioId)!
  const i = sc.problemIds.indexOf(pid)
  if (i <= 0) return d
  p.link = { mode: 'continued', prevId: sc.problemIds[i - 1]! }
  p.initial = null
  return d
}

export const dependentsOf = (doc: Doc, pid: string) => Object.values(doc.problems).filter((q) => q.link.mode === 'continued' && q.link.prevId === pid).map((q) => q.id)

/** 제품 문제를 지우면 키를 기록 — 다시 가져와도 되살리지 않음(제품 반영 때 '삭제'로 식별) */
function markDeleted(d: Doc, p: Problem | undefined) {
  if (!p?.origin) return
  const key = `${p.origin.stageId}#${p.origin.situationNo}`
  d.meta.productSync ??= { at: '', readAt: '', deleted: [] }
  if (!d.meta.productSync.deleted.includes(key)) d.meta.productSync.deleted.push(key)
}

export function deleteProblem(doc: Doc, pid: string) {
  const d = clone(doc)
  markDeleted(d, d.problems[pid])
  for (const qid of dependentsOf(doc, pid)) detach(doc, d.problems[qid]!)
  const p = d.problems[pid]
  if (p) {
    const sc = d.scenarios.find((s) => s.id === p.scenarioId)
    if (sc) sc.problemIds = sc.problemIds.filter((x) => x !== pid)
    delete d.problems[pid]
  }
  return d
}

/** 복제: 같은 랠리 바로 뒤에, 독립 문제로(승계 상태는 스냅숏) — 같은 이전 문제를 둘이 잇는 분기를 만들지 않음 */
export function duplicateProblem(doc: Doc, pid: string) {
  const src = doc.problems[pid]!
  const d = clone(doc)
  const p = clone(src)
  p.id = uid('P')
  p.title = `${src.title} (복제)`
  if (p.link.mode === 'continued') { p.initial = resolveInitial(doc, pid); p.link = { mode: 'independent', prevId: null } }
  if (p.origin) { p.source = `${p.origin.stageId} situation ${p.origin.situationNo}에서 복제`; delete p.origin } // 복제본은 '신규'(같은 제품 문제가 둘이 되지 않게)
  const remap = new Map<string, string>()
  for (const ev of [...p.events, ...p.afterEvents]) { const n = uid('e'); remap.set(ev.id, n); ev.id = n }
  if (p.askAt?.eventId) p.askAt.eventId = remap.get(p.askAt.eventId) ?? null
  d.problems[p.id] = p
  const sc = d.scenarios.find((s) => s.id === p.scenarioId)!
  sc.problemIds.splice(sc.problemIds.indexOf(pid) + 1, 0, p.id)
  return { doc: d, id: p.id }
}

export function moveProblem(doc: Doc, pid: string, dir: -1 | 1) {
  const d = clone(doc)
  const sc = d.scenarios.find((s) => s.problemIds.includes(pid))!
  const i = sc.problemIds.indexOf(pid)
  const j = i + dir
  if (j < 0 || j >= sc.problemIds.length) return d
  ;[sc.problemIds[i], sc.problemIds[j]] = [sc.problemIds[j]!, sc.problemIds[i]!]
  return d
}

export function duplicateScenario(doc: Doc, sid: string) {
  const d = clone(doc)
  const src = d.scenarios.find((s) => s.id === sid)!
  const sc: Scenario = { ...clone(src), id: uid('R'), title: `${src.title} (복제)`, problemIds: [], productSet: false }
  const map = new Map<string, string>()
  for (const pid of src.problemIds) map.set(pid, uid('P'))
  for (const pid of src.problemIds) {
    const p = clone(d.problems[pid]!)
    p.id = map.get(pid)!
    p.scenarioId = sc.id
    if (p.link.prevId) p.link.prevId = map.get(p.link.prevId) ?? null
    if (p.origin) { p.source = `${p.origin.stageId} situation ${p.origin.situationNo}에서 복제`; delete p.origin }
    if (p.link.mode === 'continued' && !p.link.prevId) { p.initial = resolveInitial(doc, pid); p.link = { mode: 'independent', prevId: null } }
    d.problems[p.id] = p
    sc.problemIds.push(p.id)
  }
  d.scenarios.splice(d.scenarios.indexOf(src) + 1, 0, sc)
  return { doc: d, id: sc.id }
}

export function deleteScenario(doc: Doc, sid: string) {
  let d = clone(doc)
  const sc = d.scenarios.find((s) => s.id === sid)
  if (!sc) return d
  // 다른 랠리에서 이 랠리 문제를 잇는 경우 스냅숏으로 분리
  for (const pid of sc.problemIds) for (const qid of dependentsOf(d, pid)) if (!sc.problemIds.includes(qid)) detach(doc, d.problems[qid]!)
  for (const pid of sc.problemIds) { markDeleted(d, d.problems[pid]); delete d.problems[pid] }
  d = { ...d, scenarios: d.scenarios.filter((s) => s.id !== sid) }
  return d
}

export function deleteStage(doc: Doc, stageId: string) {
  let d = doc
  for (const sc of doc.scenarios.filter((s) => s.stageId === stageId)) d = deleteScenario(d, sc.id)
  d = clone(d)
  d.stages = d.stages.filter((s) => s.id !== stageId)
  return d
}

/** 이전 문제의 실제 최종 상태(승계 미리보기용) */
export const inheritedState = (doc: Doc, pid: string) => {
  const p = doc.problems[pid]
  return p?.link.prevId ? finalStateOf(doc, p.link.prevId) : null
}

export const allEvents = (p: Problem): GameEvent[] => [...p.events, ...p.afterEvents]

/** 문제 ID 변경: 랠리 목록·연결 참조를 함께 바꿈 */
export function renameProblem(doc: Doc, from: string, to: string) {
  if (!doc.problems[from] || doc.problems[to]) return doc
  const d = clone(doc)
  const p = d.problems[from]!
  delete d.problems[from]
  p.id = to
  d.problems[to] = p
  for (const sc of d.scenarios) sc.problemIds = sc.problemIds.map((x) => (x === from ? to : x))
  for (const q of Object.values(d.problems)) if (q.link.prevId === from) q.link.prevId = to
  return d
}

/** 다른 랠리로 복사(독립 문제를 연속 랠리로 재구성할 때): 승계 상태는 스냅숏, 제품 출처 표시는 떼고 '신규'로 */
export function copyToScenario(doc: Doc, pid: string, targetScenarioId: string) {
  const src = doc.problems[pid]!
  const d = clone(doc)
  const p = clone(src)
  p.id = uid('P')
  p.scenarioId = targetScenarioId
  if (p.link.mode === 'continued') p.initial = resolveInitial(doc, pid)
  p.link = { mode: 'independent', prevId: null }
  if (p.origin) { p.source = `${p.origin.stageId} situation ${p.origin.situationNo}에서 복사`; delete p.origin }
  const remap = new Map<string, string>()
  for (const ev of [...p.events, ...p.afterEvents]) { const n = uid('e'); remap.set(ev.id, n); ev.id = n }
  if (p.askAt?.eventId) p.askAt.eventId = remap.get(p.askAt.eventId) ?? null
  d.problems[p.id] = p
  d.scenarios.find((s) => s.id === targetScenarioId)!.problemIds.push(p.id)
  return { doc: d, id: p.id }
}
