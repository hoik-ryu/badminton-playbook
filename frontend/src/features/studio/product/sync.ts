// 제품 튜토리얼 콘텐츠 → 편집기 단방향 가져오기(읽기 전용). 제품 파일은 절대 쓰지 않습니다.
// 원본: backend/app/modules/tutorial/stage_registry.json + content/<stage_id>.json (DB 아님 — 서버가 파일을 읽어 내려줌)
// ID는 제품 식별자에서 결정적으로 만들어(prod:<stage>#<no>) 다시 가져와도 같은 문제가 반복 생성되지 않습니다.
import { SHOT_PRESET } from '../engine/engine'
import { zoneCenter, zoneNumbers } from '../geometry/zones'
import { clone } from '../model/ops'
import { applyStageFile, buildStageFile, fileSig } from './save'
import type { AnswerMap, Course, Doc, Grid, Problem, Pt, ShotEvent, State } from '../model/types'

// ── 제품 원본 형식(backend/app/modules/tutorial/content.py StageContent · registry)
export interface ProductSituation {
  no: number
  description: string
  question: string
  start: { me: [number, number]; partner: [number, number]; opponents: [number, number][] }
  shuttle: { from: [number, number]; stop: [number, number]; landing: [number, number]; landingCell: number } | null
  answer: number
  allow: number[]
  partnerCell: number
  partnerByCell?: Record<string, number>
  targets?: Record<string, [number, number]>
  explanation: { correct: string; better?: string | null; wrong: string; wrongByCell?: Record<string, string> }
}
export interface ProductStage { id: string; course: string; no: number; version: number; title: string; minutes: number; thumbnail?: string | null; situations: ProductSituation[] }
export interface ProductCourse { id: string; name: string; order: number; grid: string; released: boolean; guided: boolean; description: string | null; icon?: string | null }
export interface ProductRegistry { passNumerator?: number; passDenominator?: number; courses: ProductCourse[]; stages: { id: string; course: string; no: number; situations: number }[] }
/** (CP-009) 시나리오 형식 스테이지 파일(편집기가 저장한 원본 — 문제·랠리를 그대로 담음) */
export interface ScenarioStageFile { id: string; course: string; no: number; version: number; title: string; minutes: number; thumbnail: string | null; format: 'scenario-v1'; rallies: { id: string; title: string; kind?: string; problemIds: string[] }[]; problems: (Omit<Problem, 'scenarioId'> & { scenarioId?: string })[] }
export type AnyProductStage = ProductStage | ScenarioStageFile
export const isScenarioFile = (s: AnyProductStage): s is ScenarioStageFile => (s as ScenarioStageFile).format === 'scenario-v1'
/** stages: 기존 형식·시나리오 형식 모두(키마다 초안이 있으면 초안). hashes: 서버 콘텐츠 지문, meta: 공개 버전·초안 여부(Studio API로 읽었을 때) */
export interface ProductSnapshot { readAt: string; source: string; registry: ProductRegistry | null; stages: AnyProductStage[]; hashes?: Record<string, string | null>; meta?: Record<string, { version: number | null; draft: boolean; draftHash: string | null; publishedHash: string | null }> }

const W = 61
const L = 134
const n = (v: [number, number]): Pt => ({ x: Math.round((v[0] / W) * 1e4) / 1e4, y: Math.round((v[1] / L) * 1e4) / 1e4 })
export const gridOf = (g: string | undefined): Grid | null => (g === 'grid-2x3' ? 6 : g === 'grid-3x3' ? 9 : null)
export const problemKey = (stageId: string, no: number) => `${stageId}#${no}`
export const productProblemId = (stageId: string, no: number) => `prod:${stageId}#${no}`
export const productStageId = (stageId: string) => `prod:${stageId}`
export const productSetId = (stageId: string) => `prod:${stageId}:set`

// ── 지문(편집 여부·제품 변경 판단). 문제 내용만(출처 기록·소속 랠리 제외), 키 정렬
function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`
}
export function problemHash(p: Problem): string {
  const { origin: _o, scenarioId: _s, ...rest } = p
  void _o; void _s
  const str = stable(rest)
  let h1 = 0x811c9dc5, h2 = 0x01000193
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519) }
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0'))
}
export const stageHash = (s: ProductStage) => { const p = { title: s.title, version: s.version, minutes: s.minutes, situations: s.situations } as unknown as Problem; return problemHash(p) }

/** 제품 상황 1개 → 편집기 문제(원본에 있는 정보만, 없는 정보는 비우고 review에 기록) */
export function convertSituation(stage: ProductStage, s: ProductSituation, grid: Grid, now: string): Problem {
  const id = productProblemId(stage.id, s.no)
  const opp = s.start.opponents
  const initial: State = {
    me: n(s.start.me), partner: n(s.start.partner), oppA: n(opp[0]!), oppB: n(opp[1]!),
    shuttle: s.shuttle ? { ...n(s.shuttle.from), h: 1.0, status: 'ready' } : { ...n(opp[1]!), h: 0, status: 'ready', hidden: true },
  }
  const review: string[] = []
  const events: ShotEvent[] = []
  let askAt: Problem['askAt'] = { eventId: null, progress: 1 }
  if (s.shuttle) {
    const ev: ShotEvent = { id: `${id}:shot`, kind: 'shot', withPrev: false, delayMs: 0, durationMs: SHOT_PRESET.drive.ms + 500, hitter: null, shotType: null, from: null, to: n(s.shuttle.landing), after: 'grounded', note: '제품 원본: 출발(from)·멈춤(stop)·도착(landing) 좌표만 있음 — 타구자·타구 종류 없음' }
    events.push(ev)
    const a = n(s.shuttle.from), b = n(s.shuttle.landing), c = n(s.shuttle.stop)
    const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2
    const prog = len2 > 0 ? Math.min(1, Math.max(0, ((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y)) / len2)) : 1
    askAt = { eventId: ev.id, progress: Math.round(prog * 100) / 100 }
    review.push('타구자 없음(원본에 필드 없음)', '타구 종류 없음(설명 문장에만 암시)', '재생 시간·궤적은 기본값(원본은 코드 상수)', '질문 시점은 원본 멈춤 지점을 비행 경로에 투영한 근사값')
  } else review.push('셔틀 없음(입문자 안내형) — 셔틀은 숨김')
  const answers: AnswerMap = {}
  for (const z of zoneNumbers(grid)) {
    const verdict = z === s.answer ? 'correct' : s.allow.includes(z) ? 'near' : 'wrong'
    const fb = verdict === 'correct' ? s.explanation.correct : verdict === 'near' ? s.explanation.better ?? s.explanation.correct : s.explanation.wrongByCell?.[String(z)] ?? s.explanation.wrong
    const target = s.targets?.[String(z)]
    const pc = s.partnerByCell?.[String(z)]
    answers[String(z)] = { verdict, feedback: fb, ...(target ? { target: n(target) } : {}), ...(pc ? { formation: { partner: zoneCenter(pc, 'our', grid) } } : {}) }
  }
  if (!Object.keys(s.explanation.wrongByCell ?? {}).length) review.push('칸별 오답 피드백 없음 — 공통 오답 문구를 모든 오답 칸에 씀')
  review.push('상대 이동 없음(원본에 없음)', '대표 최종 대형 없음(원본은 독립 문제)')
  return {
    id, scenarioId: productSetId(stage.id), title: `상황 ${s.no} · ${s.description}`, situation: s.description, prompt: s.question,
    goal: stage.title, hint: '', link: { mode: 'independent', prevId: null }, grids: { our: grid, opp: grid, answer: grid },
    initial, events, askAt, choiceMoveMs: 600,
    answers: grid === 6 ? { '6': answers, '9': {} } : { '6': {}, '9': answers },
    recommended: { partner: zoneCenter(s.partnerCell, 'our', grid) },
    afterEvents: [], final: null, finalMoveMs: 800, branches: null,
    source: `${stage.id} situation ${s.no}`,
    origin: { kind: 'product', course: stage.course, stageId: stage.id, situationNo: s.no, baseHash: '', importedAt: now, review },
  }
}

export function convertWithHash(stage: ProductStage, s: ProductSituation, grid: Grid, now: string): Problem {
  const p = convertSituation(stage, s, grid, now)
  p.origin!.baseHash = problemHash(p)
  return p
}

// ── 문제 상태
export type ProblemStatus = 'product' | 'edited' | 'new' | 'removed'
export function problemStatus(p: Problem): ProblemStatus {
  if (!p.origin) return 'new'
  if (p.origin.removedInProduct) return 'removed'
  return problemHash(p) === p.origin.baseHash ? 'product' : 'edited'
}
export const STATUS_LABEL: Record<ProblemStatus, string> = { product: '제품 원본', edited: '수정됨', new: '신규', removed: '제품에서 삭제됨' }

// ── 기존 로컬 데이터 정리(데이터 손실 없음): 검증용 샘플을 별도 '검증용 샘플' 과정으로 분리
export const SAMPLE_COURSE: Course = { id: 'sample', name: '검증용 샘플', defaultGrid: 9, kind: 'sample', order: 99 }
export function migrate(doc: Doc): Doc {
  const d = clone(doc)
  const sampleStages = d.stages.filter((st) => st.courseId !== 'sample' && (st.id === 'S-sample' || (d.scenarios.some((s) => s.stageId === st.id) && d.scenarios.filter((s) => s.stageId === st.id).every((s) => s.sample))))
  if (sampleStages.length || !d.courses.some((c) => c.id === 'sample')) {
    if (!d.courses.some((c) => c.id === 'sample')) d.courses.push(clone(SAMPLE_COURSE))
    for (const st of sampleStages) st.courseId = 'sample'
  }
  return d
}

// ── 가져오기
export interface Conflict { key: string; problemId: string; title: string; stageId: string; situationNo: number; productNew: Problem }
export interface SyncReport {
  coursesAdded: string[]
  coursesUpdated: string[]
  stagesAdded: string[]
  problemsAdded: string[]
  problemsUpdated: string[] // 제품이 바뀌었고 편집하지 않은 문제 → 자동 갱신
  unchanged: number
  conflicts: Conflict[] // 제품도 바뀌고 편집본도 있음 → 사용자가 선택
  removedInProduct: string[] // 편집기에는 있으나 제품에서 사라짐(지우지 않고 표시만)
  skippedDeleted: string[] // 편집기에서 지운 제품 문제(되살리지 않음)
  missingFiles: string[] // 등록부에는 있으나 콘텐츠 파일 없음
  stageConflicts?: string[] // (CP-009) 시나리오 형식: 제품 파일도 바뀌고 편집기에도 저장 안 된 변경 → 편집본 유지(덮어쓰지 않음)
}

export function syncProduct(doc: Doc, snap: ProductSnapshot): { doc: Doc; report: SyncReport } {
  const d = migrate(doc)
  const now = new Date().toISOString()
  const r: SyncReport = { coursesAdded: [], coursesUpdated: [], stagesAdded: [], problemsAdded: [], problemsUpdated: [], unchanged: 0, conflicts: [], removedInProduct: [], skippedDeleted: [], missingFiles: [], stageConflicts: [] }
  const deleted = new Set(d.meta.productSync?.deleted ?? [])
  const reg = snap.registry
  const regCourses: ProductCourse[] = reg?.courses ?? [...new Set(snap.stages.map((s) => s.course))].map((id, i) => ({ id, name: id, order: i + 1, grid: '', released: true, guided: false, description: null }))
  // 과정: 제품 순서대로 맨 앞에, 메타데이터만 갱신(사용자 데이터는 건드리지 않음)
  for (const pc of regCourses) {
    let c = d.courses.find((x) => x.id === pc.id)
    const g = gridOf(pc.grid)
    const meta: Partial<Course> = { name: pc.name, kind: 'product', order: pc.order, released: pc.released, productGrid: pc.grid, guided: pc.guided, description: pc.description, ...(g ? { defaultGrid: g } : {}) }
    if (!c) { c = { id: pc.id, name: pc.name, defaultGrid: g ?? 9, ...meta } as Course; d.courses.push(c); r.coursesAdded.push(pc.id) }
    else if (Object.entries(meta).some(([k, v]) => (c as unknown as Record<string, unknown>)[k] !== v)) { Object.assign(c, meta); r.coursesUpdated.push(pc.id) }
  }
  d.courses.sort((a, b) => (a.order ?? (a.kind === 'sample' ? 99 : 50)) - (b.order ?? (b.kind === 'sample' ? 99 : 50)))
  // 스테이지: 등록부 순서(과정 순서 → 스테이지 번호)
  const regStages = reg?.stages ?? snap.stages.map((s) => ({ id: s.id, course: s.course, no: s.no, situations: isScenarioFile(s) ? s.problems.length : s.situations.length }))
  for (const rs of regStages) {
    const ps = snap.stages.find((s) => s.id === rs.id)
    if (!ps) { r.missingFiles.push(rs.id); continue }
    if (isScenarioFile(ps)) { syncScenarioStage(d, ps, snap.hashes?.[ps.id], r); continue }
    const course = regCourses.find((c) => c.id === ps.course)
    const grid = gridOf(course?.grid) ?? 9
    const sid = productStageId(ps.id)
    let st = d.stages.find((x) => x.id === sid)
    const pmeta = { id: ps.id, no: ps.no, version: ps.version, minutes: ps.minutes, thumbnail: ps.thumbnail ?? null, contentHash: stageHash(ps) }
    if (!st) {
      st = { id: sid, courseId: ps.course, title: `${ps.no}. ${ps.title}`, product: pmeta }
      d.stages.push(st)
      r.stagesAdded.push(ps.id)
    } else st.product = pmeta
    let set = d.scenarios.find((x) => x.id === productSetId(ps.id))
    if (!set) { set = { id: productSetId(ps.id), stageId: sid, title: `제품 문제 (${ps.id})`, kind: 'set', problemIds: [], productSet: true }; d.scenarios.push(set) }
    const seen = new Set<string>()
    for (const s of ps.situations) {
      const key = problemKey(ps.id, s.no)
      seen.add(key)
      const fresh = convertWithHash(ps, s, grid, now)
      const cur = Object.values(d.problems).find((p) => p.origin?.stageId === ps.id && p.origin.situationNo === s.no)
      if (!cur) {
        if (deleted.has(key)) { r.skippedDeleted.push(key); continue }
        if (d.problems[fresh.id]) fresh.id = `${fresh.id}~${Date.now().toString(36)}`
        d.problems[fresh.id] = fresh
        const target = d.scenarios.find((x) => x.id === productSetId(ps.id))!
        target.problemIds.push(fresh.id)
        r.problemsAdded.push(key)
        continue
      }
      if (cur.origin!.removedInProduct) cur.origin!.removedInProduct = false
      if (fresh.origin!.baseHash === cur.origin!.baseHash) { r.unchanged++; continue }
      if (problemHash(cur) === cur.origin!.baseHash) {
        // 편집하지 않은 원본 → 제품 변경을 그대로 반영(소속 랠리·연결은 유지)
        const keep = { id: cur.id, scenarioId: cur.scenarioId, link: cur.link, initial: cur.link.mode === 'continued' ? null : fresh.initial }
        d.problems[cur.id] = { ...fresh, ...keep, origin: { ...fresh.origin!, baseHash: '' } }
        d.problems[cur.id]!.origin!.baseHash = problemHash(d.problems[cur.id]!)
        r.problemsUpdated.push(key)
      } else r.conflicts.push({ key, problemId: cur.id, title: cur.title, stageId: ps.id, situationNo: s.no, productNew: fresh })
    }
    for (const p of Object.values(d.problems)) if (p.origin?.stageId === ps.id && !seen.has(problemKey(ps.id, p.origin.situationNo)) && !p.origin.removedInProduct) { p.origin.removedInProduct = true; r.removedInProduct.push(problemKey(ps.id, p.origin.situationNo)) }
  }
  // 스테이지 순서: 과정 순서 → 제품 스테이지(번호순) → 편집기에서 만든 스테이지(만든 순서)
  const corder = new Map(d.courses.map((c, i) => [c.id, i]))
  d.stages = d.stages.map((x, i) => ({ x, i })).sort((a, b) => (corder.get(a.x.courseId) ?? 999) - (corder.get(b.x.courseId) ?? 999) || (a.x.product ? 0 : 1) - (b.x.product ? 0 : 1) || (a.x.product?.no ?? 0) - (b.x.product?.no ?? 0) || a.i - b.i).map(({ x }) => x)
  d.meta.productSync = { at: now, readAt: snap.readAt, deleted: [...deleted] }
  return { doc: d, report: r }
}

/** (CP-009) 시나리오 형식 스테이지: 문제·랠리를 그대로 가져옴. 편집기에 저장 안 된 변경이 있고 제품도 바뀌었으면 편집본 유지(충돌 보고) */
function syncScenarioStage(d: Doc, ps: ScenarioStageFile, hash: string | null | undefined, r: SyncReport) {
  const sid = productStageId(ps.id)
  const st = d.stages.find((x) => x.id === sid)
  const sig = fileSig(ps)
  if (st?.product && ((hash && st.product.fileHash === hash) || st.product.savedSig === sig)) {
    if (hash && st.product.fileHash !== hash) st.product.fileHash = hash
    r.unchanged += ps.problems.length
    return
  }
  if (st) {
    const built = buildStageFile(d, sid).file
    const edited = st.product?.savedSig
      ? !built || fileSig(built) !== st.product.savedSig
      : d.scenarios.filter((s) => s.stageId === sid).flatMap((s) => s.problemIds).some((id) => { const p = d.problems[id]; return !!p && problemStatus(p) !== 'product' })
    if (edited) { r.stageConflicts!.push(ps.id); return }
  }
  const nd = applyStageFile(d, ps, hash)
  d.stages = nd.stages
  d.scenarios = nd.scenarios
  d.problems = nd.problems
  if (st) r.problemsUpdated.push(...ps.problems.map((_, i) => problemKey(ps.id, i + 1)))
  else { r.stagesAdded.push(ps.id); r.problemsAdded.push(...ps.problems.map((_, i) => problemKey(ps.id, i + 1))) }
}

export type ConflictChoice = 'keep' | 'product' | 'both'
/** 충돌 해결: keep = 편집본 유지(원본 지문만 새 제품 기준으로), product = 제품 원본으로 교체(편집본은 같은 랠리에 사본 보관), both = 둘 다(제품 원본을 새 문제로 추가) */
export function resolveConflicts(doc: Doc, conflicts: Conflict[], choices: Record<string, ConflictChoice>): Doc {
  const d = clone(doc)
  for (const c of conflicts) {
    const cur = d.problems[c.problemId]
    if (!cur) continue
    const ch = choices[c.key] ?? 'keep'
    const fresh = clone(c.productNew)
    if (ch === 'keep') { cur.origin = { ...cur.origin!, baseHash: fresh.origin!.baseHash, review: fresh.origin!.review }; continue }
    const sc = d.scenarios.find((s) => s.id === cur.scenarioId)
    if (ch === 'product') {
      const backup = clone(cur)
      backup.id = `${cur.id}~편집본${Date.now().toString(36)}`
      backup.title = `${cur.title} (편집본 보관)`
      delete backup.origin
      d.problems[backup.id] = backup
      sc?.problemIds.splice(sc.problemIds.indexOf(cur.id) + 1, 0, backup.id)
      d.problems[cur.id] = { ...fresh, id: cur.id, scenarioId: cur.scenarioId, link: cur.link, initial: cur.link.mode === 'continued' ? null : fresh.initial }
      d.problems[cur.id]!.origin!.baseHash = problemHash(d.problems[cur.id]!)
    } else {
      delete cur.origin // 편집본은 '신규' 문제로 남김
      fresh.id = `${fresh.id}~제품${Date.now().toString(36)}`
      fresh.origin!.baseHash = problemHash(fresh)
      d.problems[fresh.id] = fresh
      sc?.problemIds.splice(sc.problemIds.indexOf(cur.id) + 1, 0, fresh.id)
    }
  }
  return d
}

/** 제품 원본으로 되돌리기(편집 취소) */
export function revertToProduct(doc: Doc, pid: string, snap: ProductSnapshot): Doc | null {
  const p = doc.problems[pid]
  const ps = p?.origin ? snap.stages.find((s) => s.id === p.origin!.stageId) : undefined
  if (ps && isScenarioFile(ps)) return null
  const sit = ps?.situations.find((s) => s.no === p!.origin!.situationNo)
  if (!p || !ps || !sit) return null
  const grid = gridOf(snap.registry?.courses.find((c) => c.id === ps.course)?.grid) ?? 9
  const d = clone(doc)
  const fresh = convertWithHash(ps, sit, grid, new Date().toISOString())
  d.problems[pid] = { ...fresh, id: pid, scenarioId: p.scenarioId, link: { mode: 'independent', prevId: null } }
  d.problems[pid]!.origin!.baseHash = problemHash(d.problems[pid]!)
  return d
}

/** 제품 반영 식별용 변경 요약(스테이지별): 추가·교체(수정)·그대로·편집기에서 삭제·제품에서 삭제 */
export interface StageChange { productStageId: string; course: string; added: string[]; replaced: { situationNo: number; problemId: string }[]; unchanged: number[]; deletedInEditor: number[]; removedInProduct: number[] }
export function productChanges(doc: Doc): StageChange[] {
  const deleted = doc.meta.productSync?.deleted ?? []
  return doc.stages.filter((st) => st.product).map((st) => {
    const pids = doc.scenarios.filter((s) => s.stageId === st.id).flatMap((s) => s.problemIds).filter((id) => doc.problems[id])
    const ps = pids.map((id) => doc.problems[id]!)
    return {
      productStageId: st.product!.id,
      course: st.courseId,
      added: ps.filter((p) => !p.origin).map((p) => p.id),
      replaced: ps.filter((p) => p.origin && problemStatus(p) === 'edited').map((p) => ({ situationNo: p.origin!.situationNo, problemId: p.id })),
      unchanged: ps.filter((p) => p.origin && problemStatus(p) === 'product').map((p) => p.origin!.situationNo),
      deletedInEditor: deleted.filter((k) => k.startsWith(`${st.product!.id}#`)).map((k) => Number(k.split('#')[1])),
      removedInProduct: ps.filter((p) => p.origin?.removedInProduct).map((p) => p.origin!.situationNo),
    }
  })
}

/** 개별 콘텐츠 파일(제품 형식)만 불러온 경우의 스냅숏 */
export const isProductStage = (x: unknown): x is AnyProductStage => !!x && typeof x === 'object' && ('situations' in (x as object) || (x as { format?: string }).format === 'scenario-v1') && 'course' in (x as object) && 'id' in (x as object)
