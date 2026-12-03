// JSON 내보내기/불러오기 · 이전 브라우저 작업 읽기(읽기 전용) · 샘플·이전 작업을 DB 과정으로 명시적 복사
// (CP-012) 브라우저 저장소는 콘텐츠 원본이 아닙니다: 이전 편집기 저장소(STORAGE_KEY)는 읽기만 하고 쓰거나 지우지 않습니다.
import { clone, emptyDoc, uid } from '../model/ops'
import type { Doc, Problem } from '../model/types'
import { assignProductId } from '../product/save'
import { isProductStage, type AnyProductStage } from '../product/sync'
import { SCHEMA_VERSION } from '../model/types'
import { validateDoc, validateProblem } from '../validate/validate'

export const STORAGE_KEY = 'smapsh.scenarioEditor.v1'

/** 이전 편집기 브라우저 저장소(읽기 전용 — 'DB에 없는 이전 작업' 목록용) */
export function loadLocal(): Doc | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const d = JSON.parse(raw) as Doc
    return d.schemaVersion === SCHEMA_VERSION ? d : null
  } catch {
    return null
  }
}

export function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export type ExportKind = 'draft' | 'confirmed'
export interface ExportResult { ok: boolean; data?: Doc & { exportKind: ExportKind; scope: string; dependencyNote?: string; }; errors?: string[] }

/** 연속 문제가 이어받는 선행 문제(독립 문제까지) */
export function dependencyChain(doc: Doc, pid: string): string[] {
  const chain: string[] = []
  const seen = new Set<string>()
  let p = doc.problems[pid]
  while (p && p.link.mode === 'continued' && p.link.prevId && !seen.has(p.id)) {
    seen.add(p.id)
    const prev: Problem | undefined = doc.problems[p.link.prevId]
    if (!prev) break
    chain.unshift(prev.id)
    p = prev
  }
  return chain
}

function subset(doc: Doc, pids: string[]): Doc {
  const d = emptyDoc()
  d.meta = { ...doc.meta, updatedAt: new Date().toISOString() }
  d.courses = clone(doc.courses)
  const scIds = new Set(pids.map((id) => doc.problems[id]!.scenarioId))
  d.scenarios = doc.scenarios.filter((s) => scIds.has(s.id)).map((s) => ({ ...clone(s), problemIds: s.problemIds.filter((x) => pids.includes(x)) }))
  const stIds = new Set(d.scenarios.map((s) => s.stageId))
  d.stages = doc.stages.filter((s) => stIds.has(s.id)).map(clone)
  for (const id of pids) d.problems[id] = clone(doc.problems[id]!)
  return d
}

export type ExportTarget = { kind: 'problem'; id: string } | { kind: 'scenario'; id: string } | { kind: 'stage'; id: string } | { kind: 'all' }
export function exportScope(doc: Doc, scope: ExportTarget, kind: ExportKind): ExportResult {
  let pids: string[]
  let note: string | undefined
  if (scope.kind === 'all') pids = doc.scenarios.flatMap((s) => s.problemIds).filter((id) => doc.problems[id])
  else if (scope.kind === 'stage') pids = doc.scenarios.filter((s) => s.stageId === scope.id).flatMap((s) => s.problemIds).filter((id) => doc.problems[id])
  else if (scope.kind === 'scenario') pids = (doc.scenarios.find((s) => s.id === scope.id)?.problemIds ?? []).filter((id) => doc.problems[id])
  else {
    const chain = dependencyChain(doc, scope.id)
    pids = [...chain, scope.id]
    if (chain.length) note = `연속 문제라 재생에 필요한 선행 문제 ${chain.length}개(${chain.join(', ')})를 함께 넣었습니다`
  }
  const data = subset(doc, pids)
  if (scope.kind === 'stage' && !data.stages.some((x) => x.id === scope.id)) { const st = doc.stages.find((x) => x.id === scope.id); if (st) data.stages.push(clone(st)) }
  if (kind === 'confirmed') {
    const errs = (scope.kind === 'all' ? validateDoc(data) : pids.flatMap((id) => validateProblem(data, data.problems[id]!))).filter((i) => i.level === 'error')
    if (errs.length) return { ok: false, errors: errs.map((e) => `${e.problemId ?? e.scenarioId ?? ''} ${e.message}`) }
  }
  return { ok: true, data: { ...data, exportKind: kind, scope: scope.kind === 'all' ? 'all' : `${scope.kind}:${scope.id}`, ...(note ? { dependencyNote: note } : {}) } }
}

// ── 불러오기
export type Parsed = { kind: 'doc'; doc: Doc } | { kind: 'product'; stages: AnyProductStage[] } | { kind: 'error'; message: string }

export function parseImport(text: string): Parsed {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return { kind: 'error', message: 'JSON 형식이 아닙니다' } }
  const o = raw as Record<string, unknown>
  if (o && typeof o === 'object' && 'schemaVersion' in o) {
    if (o.schemaVersion !== SCHEMA_VERSION) return { kind: 'error', message: `지원하지 않는 스키마 버전입니다(${String(o.schemaVersion)}, 지원: ${SCHEMA_VERSION})` }
    const d = o as unknown as Doc
    if (!Array.isArray(d.stages) || !Array.isArray(d.scenarios) || typeof d.problems !== 'object') return { kind: 'error', message: '시나리오 문서 구조가 아닙니다' }
    const doc: Doc = { schemaVersion: SCHEMA_VERSION, meta: d.meta ?? { title: '불러온 시나리오', updatedAt: new Date().toISOString() }, courses: d.courses?.length ? d.courses : emptyDoc().courses, stages: d.stages, scenarios: d.scenarios, problems: d.problems }
    return { kind: 'doc', doc }
  }
  const list = Array.isArray(raw) ? raw : [raw]
  if (list.length && list.every(isProductStage)) return { kind: 'product', stages: list }
  return { kind: 'error', message: '알 수 없는 형식입니다(시나리오 JSON 또는 기존 튜토리얼 콘텐츠 JSON만 지원)' }
}

/** 불러온 문서를 현재 문서에 추가: ID가 겹치면 새 ID로 바꿈(현재 데이터는 덮어쓰지 않음) */
export function mergeDocs(cur: Doc, inc: Doc): Doc {
  const d = clone(cur)
  const map = new Map<string, string>()
  const fresh = (id: string, prefix: string, exists: (x: string) => boolean) => {
    const n = exists(id) ? uid(prefix) : id
    map.set(id, n)
    return n
  }
  for (const c of inc.courses) if (!d.courses.some((x) => x.id === c.id)) d.courses.push(clone(c))
  for (const st of inc.stages) d.stages.push({ ...clone(st), id: fresh(st.id, 'S', (x) => d.stages.some((s) => s.id === x)) })
  for (const pid of Object.keys(inc.problems)) fresh(pid, 'P', (x) => !!d.problems[x])
  for (const sc of inc.scenarios) {
    const nid = fresh(sc.id, 'R', (x) => d.scenarios.some((s) => s.id === x))
    d.scenarios.push({ ...clone(sc), id: nid, stageId: map.get(sc.stageId) ?? sc.stageId, problemIds: sc.problemIds.map((x) => map.get(x) ?? x) })
  }
  const originKeys = new Set(Object.values(d.problems).filter((p) => p.origin).map((p) => `${p.origin!.stageId}#${p.origin!.situationNo}`))
  for (const p of Object.values(inc.problems)) {
    const q = clone(p)
    // 이미 있는 제품 문제의 사본은 '신규'로(같은 제품 문제가 둘이 되지 않게)
    if (q.origin && originKeys.has(`${q.origin.stageId}#${q.origin.situationNo}`)) { q.source = `${q.origin.stageId} situation ${q.origin.situationNo} 불러온 사본`; q.title = `${q.title} (불러온 사본)`; delete q.origin }
    q.id = map.get(p.id) ?? p.id
    q.scenarioId = map.get(p.scenarioId) ?? p.scenarioId
    if (q.link.prevId) q.link.prevId = map.get(q.link.prevId) ?? q.link.prevId
    d.problems[q.id] = q
  }
  return d
}


/** 다른 문서(샘플·이전 브라우저 작업·불러온 파일)의 스테이지 하나를 DB 과정의 새 스테이지로 복사(명시적 작업).
 * 제품 매핑·출처·샘플 표시는 떼고, 새 DB 키(<과정>-<다음 순번>-v1)를 붙임 — 저장 전까지 DB에 없음 */
export function copyStageTo(cur: Doc, src: Doc, stageId: string, courseId: string, taken: { course: string; no: number }[] = []): { doc: Doc; stageId: string | null } {
  const st = src.stages.find((s) => s.id === stageId)
  if (!st) return { doc: cur, stageId: null }
  const sub = emptyDoc()
  sub.courses = []
  const { product: _p, ...rest } = clone(st)
  void _p
  sub.stages = [{ ...rest, courseId }]
  sub.scenarios = src.scenarios.filter((s) => s.stageId === stageId).map((s) => {
    const { sample: _s, productSet: _ps, ...r } = clone(s)
    void _s
    void _ps
    return r
  })
  for (const sc of sub.scenarios) for (const id of sc.problemIds) {
    const p = src.problems[id]
    if (!p) continue
    const { origin: _o, sample: _sm, ...q } = clone(p)
    void _o
    void _sm
    sub.problems[id] = q as Problem
  }
  const merged = mergeDocs(cur, sub)
  const nid = merged.stages[merged.stages.length - 1]!.id
  const out = assignProductId(merged, nid, taken)
  return { doc: out, stageId: out.stages[out.stages.length - 1]!.id }
}
