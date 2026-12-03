// (CP-010 · CP-012) 시나리오 탭 편집 문서 ↔ DB 스테이지 본문(scenario-v1). 서버 호출은 공통 계층(../content/api)이 합니다.
//  - 저장 = DB 초안(형식·참조 검사, 작성 중 상태 허용 — 전체 검사는 공개 때). 화면 경고는 저장을 막지 않음
//  - '저장 안 된 변경' = 지금 편집 문서로 만든 본문 지문 ≠ 마지막으로 DB에서 읽거나 저장한 본문 지문
import { validateDoc } from '../validate/validate'
import { clone } from '../model/ops'
import type { Doc, Problem, Stage } from '../model/types'
import { problemHash, productStageId, type ScenarioStageFile } from './sync'

export const MAX_PROBLEMS = 16 // 회차 판정 기록 길이(서버 tutorial_runs.first_verdicts)

/** 파일 지문(키 정렬 안정 직렬화) — 저장 안 된 변경 판단용 */
export const fileSig = (f: ScenarioStageFile) => problemHash(f as unknown as Problem)

const titleOf = (st: Stage) => st.title.replace(/^\s*\d+\.\s*/, '').trim() || st.title

/** 과정에서 다음 스테이지 번호. taken = DB의 모든 스테이지(교육 단계 탭 것 포함) 과정·순번 — 같은 자리를 겹치지 않게 */
export function nextProductNo(doc: Doc, courseId: string, taken: { course: string; no: number }[] = []) {
  const nos = [...doc.stages.filter((s) => s.courseId === courseId && s.product).map((s) => s.product!.no), ...taken.filter((t) => t.course === courseId).map((t) => t.no)]
  return Math.max(0, ...nos) + 1
}

/** 새 스테이지에 DB 키(제품 ID)를 정함: <과정>-<다음 순번>-v1. 저장 전까지 DB에 없음('DB에 없음(새 콘텐츠)') */
export function assignProductId(doc: Doc, stageId: string, taken: { course: string; no: number }[] = []): Doc {
  const d = clone(doc)
  const st = d.stages.find((s) => s.id === stageId)
  if (!st || st.product) return d
  const no = nextProductNo(d, st.courseId, taken)
  const id = `${st.courseId}-${no}-v1`
  const nid = productStageId(id)
  for (const sc of d.scenarios) if (sc.stageId === st.id) sc.stageId = nid
  st.id = nid
  st.product = { id, no, version: 1, minutes: 1, thumbnail: null, contentHash: '', fileHash: null, savedSig: '', baseVersion: null, draft: false }
  return d
}

/** 스테이지의 문제 목록(랠리 순서) */
export const stageProblems = (doc: Doc, stageId: string) =>
  doc.scenarios.filter((s) => s.stageId === stageId).flatMap((s) => s.problemIds.map((id) => doc.problems[id]).filter((p): p is Problem => !!p))

/** 편집기 스테이지 → DB 스테이지 본문(시나리오 형식). errors = 저장 불가(제품 과정 아님 등), warnings = 공개 전에 고칠 것(저장은 됨) */
export function buildStageFile(doc: Doc, stageId: string, checks = true): { file: ScenarioStageFile | null; errors: string[]; warnings: string[] } {
  const st = doc.stages.find((s) => s.id === stageId)
  if (!st) return { file: null, errors: ['스테이지를 찾을 수 없습니다'], warnings: [] }
  const course = doc.courses.find((c) => c.id === st.courseId)
  if (!course || course.kind !== 'product') return { file: null, errors: ['DB 과정의 스테이지만 저장할 수 있습니다(검증용 샘플은 「제품 과정으로 복사」 뒤 저장)'], warnings: [] }
  const scenarios = doc.scenarios.filter((s) => s.stageId === stageId)
  const problems = stageProblems(doc, stageId)
  const errors: string[] = []
  const warnings: string[] = []
  if (!problems.length) warnings.push('문제가 없습니다(공개하려면 최소 1개)')
  if (problems.length > MAX_PROBLEMS) warnings.push(`한 스테이지의 문제는 최대 ${MAX_PROBLEMS}개입니다(지금 ${problems.length}개)`)
  const ids = new Set(problems.map((p) => p.id))
  if (checks) for (const i of validateDoc(doc)) if (i.level === 'error' && i.problemId && ids.has(i.problemId)) warnings.push(`${doc.problems[i.problemId]?.title ?? i.problemId}: ${i.message}`)
  for (const p of problems) if (p.link.mode === 'continued' && (!p.link.prevId || !ids.has(p.link.prevId))) warnings.push(`${p.title}: 이어지는 문제의 앞 문제가 이 스테이지에 없습니다`)
  const no = st.product?.no ?? nextProductNo(doc, course.id)
  const file: ScenarioStageFile = {
    id: st.product?.id ?? `${course.id}-${no}-v1`,
    course: course.id,
    no,
    version: st.product?.version ?? 1,
    title: titleOf(st),
    minutes: st.product?.minutes ?? Math.max(1, Math.round(problems.length * 0.6)),
    thumbnail: st.product?.thumbnail ?? null,
    format: 'scenario-v1',
    rallies: scenarios.map((s) => ({ id: s.id, title: s.title, kind: s.kind, problemIds: s.problemIds.filter((id) => ids.has(id)) })).filter((r) => r.problemIds.length),
    problems: problems.map((p) => {
      const { origin: _o, sample: _s, ...rest } = clone(p)
      void _o
      void _s
      return rest
    }),
  }
  return { file, errors, warnings }
}

/** 시나리오 형식 파일을 편집기 스테이지로(같은 스테이지의 기존 랠리·문제는 교체). 지문을 기록해 이후 '저장 안 된 변경'·충돌을 판단 */
export function applyStageFile(doc: Doc, f: ScenarioStageFile, fileHash: string | null | undefined): Doc {
  const d = clone(doc)
  const sid = productStageId(f.id)
  const now = new Date().toISOString()
  const oldScen = d.scenarios.filter((s) => s.stageId === sid)
  for (const s of oldScen) for (const id of s.problemIds) delete d.problems[id]
  d.scenarios = d.scenarios.filter((s) => s.stageId !== sid)
  const taken = (id: string) => !!d.problems[id] || d.scenarios.some((s) => s.id === id)
  const rename = new Map<string, string>()
  const fresh = (id: string) => (taken(id) ? `${id}~${f.id}` : id)
  for (const r of f.rallies) rename.set(`s:${r.id}`, fresh(r.id))
  for (const p of f.problems) rename.set(`p:${p.id}`, fresh(p.id))
  const pid = (id: string) => rename.get(`p:${id}`) ?? id
  let st = d.stages.find((s) => s.id === sid)
  if (!st) {
    st = { id: sid, courseId: f.course, title: `${f.no}. ${f.title}` }
    d.stages.push(st)
  } else {
    st.courseId = f.course
    st.title = `${f.no}. ${f.title}`
  }
  f.problems.forEach((raw, i) => {
    const rally = f.rallies.find((r) => r.problemIds.includes(raw.id))
    const p: Problem = { ...clone(raw), id: pid(raw.id), scenarioId: rename.get(`s:${rally?.id ?? ''}`) ?? '', link: { mode: raw.link.mode, prevId: raw.link.prevId ? pid(raw.link.prevId) : null } } as Problem
    p.origin = { kind: 'product', course: f.course, stageId: f.id, situationNo: i + 1, baseHash: '', importedAt: now, review: [] }
    p.origin.baseHash = problemHash(p)
    d.problems[p.id] = p
  })
  for (const r of f.rallies) d.scenarios.push({ id: rename.get(`s:${r.id}`)!, stageId: sid, title: r.title, kind: r.kind === 'set' ? 'set' : 'rally', problemIds: r.problemIds.map(pid) })
  st.product = { id: f.id, no: f.no, version: f.version, minutes: f.minutes, thumbnail: f.thumbnail, contentHash: '', fileHash: fileHash ?? null, savedSig: '' }
  const built = buildStageFile(d, sid, false).file
  st.product.savedSig = built ? fileSig(built) : ''
  return d
}

/** 저장 안 된 변경: 지금 문서로 만든 본문이 마지막으로 DB에서 읽거나 저장한 본문과 다름(새 스테이지는 늘 true) */
export function isUnsaved(doc: Doc, stageId: string): boolean {
  const st = doc.stages.find((s) => s.id === stageId)
  if (!st?.product) return !!st
  const { file } = buildStageFile(doc, stageId, false)
  return !file || !st.product.savedSig || fileSig(file) !== st.product.savedSig
}

/** 저장 성공 뒤 편집기 기록 갱신(스테이지 ID·지문·문제 출처) — 같은 파일을 다시 읽은 것과 같은 상태 */
export function markSaved(doc: Doc, stageId: string, f: ScenarioStageFile, hash: string | null, baseVersion: number | null = null, draft = true) {
  const d = clone(doc)
  const st = d.stages.find((s) => s.id === stageId)!
  if (st.id !== productStageId(f.id)) {
    // 새 스테이지: 제품 ID 기반 스테이지 ID로 바꿈(다시 가져와도 중복 생성 없음)
    const nid = productStageId(f.id)
    for (const s of d.scenarios) if (s.stageId === st.id) s.stageId = nid
    st.id = nid
  }
  const out = applyStageFile(d, f, hash)
  const saved = out.stages.find((x) => x.id === productStageId(f.id))
  if (saved?.product) {
    saved.product.baseVersion = baseVersion
    saved.product.draft = draft
  }
  return out
}

