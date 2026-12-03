// (CP-012, C-47) DB 콘텐츠(Studio API 개요) → 편집 문서. 원본은 DB뿐이고, 편집 문서는 매번 DB에서 새로 만듭니다
// (브라우저 저장소와 합치거나 지운 문제를 기억해 되살리지 않는 일을 하지 않음 — 그런 병합 로직은 없앴습니다).
// 기존 형식(상황) 스테이지는 편집기 문제로 변환해 열고, 저장하면 시나리오 형식(scenario-v1)으로 DB 초안이 됩니다.
// ID는 제품 식별자에서 결정적으로 만들어(prod:<stage>#<no>) 다시 열어도 같은 문제 ID입니다.
import { SHOT_PRESET } from '../engine/engine'
import { zoneCenter, zoneNumbers } from '../geometry/zones'
import { currentBody, type Entry, type Overview } from '../content/api'
import { clone, emptyDoc } from '../model/ops'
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
export type ProblemStatus = 'product' | 'edited' | 'new'
export function problemStatus(p: Problem): ProblemStatus {
  if (!p.origin) return 'new'
  return problemHash(p) === p.origin.baseHash ? 'product' : 'edited'
}

export const SAMPLE_COURSE: Course = { id: 'sample', name: '검증용 샘플', defaultGrid: 9, kind: 'sample', order: 99 }

/** 시나리오 탭이 다루는 스테이지(단계형 scenario-v2는 교육 단계 탭) */
export const isLessonBody = (b: unknown) => (b as { format?: string } | null)?.format === 'scenario-v2'

/** 개요의 과정(등록부 초안이 있으면 초안, 없으면 공개본) → 편집기 과정 */
export function coursesFromOverview(o: Overview): Course[] {
  const reg = (o.contents.registry?.draft?.body ?? o.contents.registry?.published?.body) as ProductRegistry | undefined
  return [...(reg?.courses ?? [])].sort((a, b) => a.order - b.order).map((pc) => ({ id: pc.id, name: pc.name, defaultGrid: gridOf(pc.grid) ?? 9, kind: 'product' as const, order: pc.order, released: pc.released, productGrid: pc.grid, guided: pc.guided, description: pc.description }))
}

/** 시나리오 탭이 여는 DB 스테이지 키(등록부·교육 단계 형식 제외) */
export const scenarioKeys = (o: Overview) => Object.entries(o.contents).filter(([k, e]) => k !== 'registry' && currentBody(e) && !isLessonBody(currentBody(e))).map(([k]) => k)

/** DB 항목 하나 → 편집 문서에 스테이지로 추가(본문 = 초안 > 공개본 > 철회된 마지막 공개본). 지문·기준은 그 DB 상태로 기록 */
function addEntry(doc: Doc, key: string, e: Entry, now: string): Doc {
  const ps = currentBody(e) as unknown as AnyProductStage
  let d = doc
  if (!d.courses.some((c) => c.id === ps.course)) {
    d = clone(d)
    d.courses.push({ id: ps.course, name: `${ps.course}(과정 정보 없음)`, defaultGrid: 9, kind: 'product', order: 900 })
  }
  d = isScenarioFile(ps) ? applyStageFile(d, ps, e.draft?.hash ?? null) : addLegacyStage(d, ps, now)
  const st = d.stages.find((x) => x.id === productStageId(key))
  if (st?.product) {
    st.product.baseVersion = e.published?.version ?? null
    st.product.draft = !!e.draft
    st.product.fileHash = e.draft?.hash ?? null
    const built = buildStageFile(d, st.id, false).file
    st.product.savedSig = built ? fileSig(built) : ''
  }
  return d
}

/** 과정 순서 → 순번 순으로 스테이지 정렬(새 스테이지는 과정 안 맨 뒤) */
export function sortStages(doc: Doc): Doc {
  const ci = (c: string) => { const i = doc.courses.findIndex((k) => k.id === c); return i < 0 ? 999 : i }
  const no = (s: Doc['stages'][number]) => s.product?.no ?? 9999
  doc.stages = [...doc.stages].sort((a, b) => ci(a.courseId) - ci(b.courseId) || no(a) - no(b))
  return doc
}

/** DB 개요 → 편집 문서(매번 새로 만듦, 브라우저 데이터와 병합하지 않음) */
export function docFromOverview(o: Overview): Doc {
  let doc = emptyDoc()
  doc.courses = coursesFromOverview(o)
  const now = new Date().toISOString()
  for (const key of scenarioKeys(o)) doc = addEntry(doc, key, o.contents[key]!, now)
  return sortStages(doc)
}

/** 편집 문서에서 스테이지 하나(랠리·문제 포함)를 뺌 */
export function removeStage(doc: Doc, stageId: string): Doc {
  const d = clone(doc)
  for (const sc of d.scenarios.filter((s) => s.stageId === stageId)) for (const id of sc.problemIds) delete d.problems[id]
  d.scenarios = d.scenarios.filter((s) => s.stageId !== stageId)
  d.stages = d.stages.filter((s) => s.id !== stageId)
  return d
}

/** 한 스테이지를 지금 DB 상태로 다시 엶(그 스테이지의 화면 편집은 버림). DB에 없으면 편집 문서에서도 뺌 */
export function reloadStage(doc: Doc, o: Overview, key: string): Doc {
  let d = removeStage(doc, productStageId(key))
  const e = o.contents[key]
  if (e && currentBody(e) && !isLessonBody(currentBody(e))) d = addEntry(d, key, e, new Date().toISOString())
  return sortStages(d)
}

/** DB 기준(공개 버전·초안 유무·초안 지문·DB 본문 지문)만 지금 DB로 갱신 — 화면 편집 내용은 그대로 */
export function syncStageMeta(doc: Doc, o: Overview, key: string): Doc {
  const ref = reloadStage(emptyWith(doc), o, key).stages.find((s) => s.id === productStageId(key))?.product
  const d = clone(doc)
  const st = d.stages.find((s) => s.id === productStageId(key))
  if (st?.product) {
    st.product.baseVersion = ref?.baseVersion ?? null
    st.product.draft = ref?.draft ?? false
    st.product.fileHash = ref?.fileHash ?? null
    st.product.savedSig = ref?.savedSig ?? ''
  }
  return d
}
const emptyWith = (doc: Doc): Doc => ({ ...emptyDoc(), courses: clone(doc.courses) })

/** 기존 형식(상황) 스테이지 → 편집기 스테이지 + '제품 문제' 묶음(원본에 없는 정보는 비우고 검토 필요로 표시) */
function addLegacyStage(doc: Doc, ps: ProductStage, now: string): Doc {
  const d = clone(doc)
  const grid = gridOf(d.courses.find((c) => c.id === ps.course)?.productGrid) ?? 9
  const sid = productStageId(ps.id)
  d.stages.push({ id: sid, courseId: ps.course, title: `${ps.no}. ${ps.title}`, product: { id: ps.id, no: ps.no, version: ps.version, minutes: ps.minutes, thumbnail: ps.thumbnail ?? null, contentHash: stageHash(ps) } })
  const set = { id: productSetId(ps.id), stageId: sid, title: `제품 문제 (${ps.id})`, kind: 'set' as const, problemIds: [] as string[], productSet: true }
  for (const s of ps.situations) {
    const p = convertWithHash(ps, s, grid, now)
    d.problems[p.id] = p
    set.problemIds.push(p.id)
  }
  d.scenarios.push(set)
  return d
}

/** 문서 → 시나리오 탭이 보여 줄 스테이지 키(제품 ID) */
export const stageKeyOf = (doc: Doc, stageId: string) => doc.stages.find((s) => s.id === stageId)?.product?.id ?? null

/** 개별 콘텐츠 파일(제품 형식)인지 */
export const isProductStage = (x: unknown): x is AnyProductStage => !!x && typeof x === 'object' && ('situations' in (x as object) || (x as { format?: string }).format === 'scenario-v1') && 'course' in (x as object) && 'id' in (x as object)

/** 과정 목록만 지금 DB(등록부 초안 > 공개본)로 바꿈. DB에 없는 과정을 쓰는 스테이지가 있으면 자리 표시 과정을 남김 */
export function withCourses(doc: Doc, o: Overview): Doc {
  const d = clone(doc)
  d.courses = coursesFromOverview(o)
  for (const st of d.stages) if (!d.courses.some((c) => c.id === st.courseId)) d.courses.push({ id: st.courseId, name: `${st.courseId}(과정 정보 없음)`, defaultGrid: 9, kind: 'product', order: 900 })
  return sortStages(d)
}
