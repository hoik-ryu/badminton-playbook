// (CP-010, AC-186·188·190·191) Studio → DB 콘텐츠(초안·공개·이력). Studio는 SMAPSH 튜토리얼 콘텐츠의 소유자 전용 관리 도구로,
// 회원 화면과 같은 원본(DB의 등록부·스테이지 공개 버전)을 같은 출처의 Studio API(/api/studio)로 읽고 씁니다.
//  - 저장 = 초안(회원에게 안 보임). 서버가 검사(AC-117) → 기준 버전·초안 지문 확인(409) 뒤에만 씀, 실패해도 공개본 그대로
//  - 공개 = 초안을 새 버전으로(재배포·재시작 없이 회원 화면 반영). 지난 버전으로 되돌리기도 새 버전(이력 유지)
//  - 브라우저 자동 저장은 작업 복구용으로 그대로(서버 반영은 '초안 저장'·'공개' 버튼으로만)
import { validateDoc } from '../validate/validate'
import { clone } from '../model/ops'
import type { Doc, Problem, Stage } from '../model/types'
import { problemHash, productStageId, type ProductSnapshot, type ScenarioStageFile } from './sync'

const API = '/api/studio'
export const MAX_PROBLEMS = 16 // 회차 판정 기록 길이(서버 tutorial_runs.first_verdicts)

/** 파일 지문(키 정렬 안정 직렬화) — 저장 안 된 변경 판단용 */
export const fileSig = (f: ScenarioStageFile) => problemHash(f as unknown as Problem)

const titleOf = (st: Stage) => st.title.replace(/^\s*\d+\.\s*/, '').trim() || st.title

/** 과정에서 다음 스테이지 번호(제품 매핑된 스테이지 기준) */
export function nextProductNo(doc: Doc, courseId: string) {
  return Math.max(0, ...doc.stages.filter((s) => s.courseId === courseId && s.product).map((s) => s.product!.no)) + 1
}

/** 스테이지의 문제 목록(랠리 순서) */
export const stageProblems = (doc: Doc, stageId: string) =>
  doc.scenarios.filter((s) => s.stageId === stageId).flatMap((s) => s.problemIds.map((id) => doc.problems[id]).filter((p): p is Problem => !!p))

/** 편집기 스테이지 → 제품 시나리오 형식 파일. 제품 과정이 아니거나 오류가 있으면 errors(저장 차단 — 추측으로 채우지 않음) */
export function buildStageFile(doc: Doc, stageId: string): { file: ScenarioStageFile | null; errors: string[] } {
  const st = doc.stages.find((s) => s.id === stageId)
  if (!st) return { file: null, errors: ['스테이지를 찾을 수 없습니다'] }
  const course = doc.courses.find((c) => c.id === st.courseId)
  if (!course || course.kind !== 'product') return { file: null, errors: ['제품 과정(제품에서 가져온 과정)의 스테이지만 제품에 저장할 수 있습니다'] }
  const scenarios = doc.scenarios.filter((s) => s.stageId === stageId)
  const problems = stageProblems(doc, stageId)
  const errors: string[] = []
  if (!problems.length) errors.push('문제가 없습니다(최소 1개)')
  if (problems.length > MAX_PROBLEMS) errors.push(`한 스테이지의 문제는 최대 ${MAX_PROBLEMS}개입니다(지금 ${problems.length}개)`)
  const ids = new Set(problems.map((p) => p.id))
  for (const i of validateDoc(doc)) if (i.level === 'error' && i.problemId && ids.has(i.problemId)) errors.push(`${doc.problems[i.problemId]?.title ?? i.problemId}: ${i.message}`)
  for (const p of problems) if (p.link.mode === 'continued' && (!p.link.prevId || !ids.has(p.link.prevId))) errors.push(`${p.title}: 이어지는 문제의 앞 문제가 이 스테이지에 없습니다`)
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
  return { file, errors }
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
  const built = buildStageFile(d, sid).file
  st.product.savedSig = built ? fileSig(built) : ''
  return d
}

/** 저장 상태: 새 스테이지(서버에 없음) / 저장됨(공개본 그대로) / 초안 저장됨(미공개) / 저장 안 된 변경 */
export function saveState(doc: Doc, stageId: string): 'new' | 'saved' | 'draft' | 'dirty' | 'unsavable' {
  const st = doc.stages.find((s) => s.id === stageId)
  const { file } = buildStageFile(doc, stageId)
  if (!st || !doc.courses.some((c) => c.id === st.courseId && c.kind === 'product')) return 'unsavable'
  if (!st.product?.fileHash && !st.product?.draft) return 'new'
  const same = !!file && !!st.product.savedSig && fileSig(file) === st.product.savedSig
  if (!same) return 'dirty'
  return st.product.draft ? 'draft' : 'saved'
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

// ── 서버 호출(같은 출처의 Studio API — 소유자 세션 쿠키, 그 밖의 계정은 404)
export class DevApiError extends Error {
  constructor(public status: number, public code: string, message: string, public errors: string[] = []) {
    super(message)
  }
}
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch(`${API}${path}`, { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' })
  } catch {
    throw new DevApiError(0, 'network_error', '서버에 연결하지 못했습니다')
  }
  const data = (r.status === 204 ? null : await r.json().catch(() => null)) as { error?: { code: string; message: string; details?: { errors?: string[] } } } | null
  if (!r.ok) {
    const e = data?.error
    const msg = r.status === 404 && (!e || e.code === 'http_404') ? 'Studio를 쓸 수 없는 계정이거나 로그인이 끝났습니다' : e?.message ?? `요청 실패(${r.status})`
    throw new DevApiError(r.status, e?.code ?? `http_${r.status}`, msg, e?.details?.errors ?? [])
  }
  return data as T
}

export type Entry = { published: { version: number | null; hash: string; body: ProductSnapshot['stages'][number] } | null; draft: { hash: string; baseVersion: number | null; body: ProductSnapshot['stages'][number] } | null }
export type Overview = { source: 'db' | 'seed'; contents: Record<string, Entry> }
/** 서버 원본 전체: 키마다 초안이 있으면 초안, 없으면 공개본(편집 기준). meta = 공개 버전·초안 여부 */
export async function loadStudioSnapshot(): Promise<ProductSnapshot> {
  const o = await call<Overview>('GET', '/content')
  const pick = (e: Entry) => (e.draft ?? e.published)!
  // (CP-011) 단계형(scenario-v2) 스테이지는 단계 편집기(lesson/LessonStudio)가 다룸 — 시나리오 편집기 동기화에서는 뺌
  const isLesson = (e: Entry) => ((e.draft ?? e.published)?.body as { format?: string } | undefined)?.format === 'scenario-v2'
  const lessonIds = new Set(Object.entries(o.contents).filter(([, e]) => isLesson(e)).map(([k]) => k))
  const entries = Object.entries(o.contents).filter(([k, e]) => (e.draft || e.published) && !lessonIds.has(k))
  const reg = o.contents.registry
  const stages = entries.filter(([k]) => k !== 'registry')
  const meta: NonNullable<ProductSnapshot['meta']> = {}
  for (const [k, e] of entries) meta[k] = { version: e.published?.version ?? null, draft: !!e.draft, draftHash: e.draft?.hash ?? null, publishedHash: e.published?.hash ?? null }
  return {
    readAt: new Date().toISOString(),
    source: o.source === 'db' ? 'DB 콘텐츠(Studio)' : 'DB 콘텐츠 없음 — 초기값 파일(첫 저장 때 공개 버전 1로 옮김)',
    registry: reg ? withoutLessons(pick(reg).body as unknown as ProductSnapshot['registry'], lessonIds) : null,
    stages: stages.map(([, e]) => pick(e).body),
    hashes: Object.fromEntries(entries.map(([k, e]) => [k, pick(e).hash])),
    meta,
  }
}

const withoutLessons = (r: ProductSnapshot['registry'], ids: Set<string>): ProductSnapshot['registry'] => (r ? { ...r, stages: r.stages.filter((x) => !ids.has(x.id)) } : r)

/** 동기화 뒤: 스테이지마다 공개 버전·초안 여부를 편집기 기록에 맞춤 */
export function applyMeta(doc: Doc, snap: ProductSnapshot): Doc {
  if (!snap.meta) return doc
  const d = clone(doc)
  for (const st of d.stages) {
    const m = st.product ? snap.meta[st.product.id] : undefined
    if (st.product && !m) {
      // 서버에 공개본·초안이 없음(회원 목록에서 뺐거나 지워짐) → 다시 저장하면 새로 올라감
      st.product.baseVersion = null
      st.product.draft = false
      st.product.fileHash = null
      continue
    }
    if (!st.product || !m) continue
    st.product.baseVersion = m.version
    st.product.draft = m.draft
    if (!st.product.fileHash) st.product.fileHash = m.draft ? m.draftHash : m.publishedHash
  }
  return d
}

export type SaveResult = { key: string; hash: string; baseVersion: number | null; registryDraft?: boolean }
/** 초안 저장(스테이지). 기준 = 편집을 시작한 공개 버전, 초안 지문 = 마지막으로 본 서버 초안 */
export const saveDraft = (f: ScenarioStageFile, baseVersion: number | null, draftHash: string | null) =>
  call<SaveResult>('PUT', `/content/${encodeURIComponent(f.id)}/draft`, { body: f, baseVersion, draftHash })
export const saveRegistryDraft = (body: unknown, baseVersion: number | null, draftHash: string | null) =>
  call<SaveResult>('PUT', '/content/registry/draft', { body, baseVersion, draftHash })
/** 공개: 이 키와 함께 공개할 키들의 초안 지문 */
export const publishKeys = (key: string, hashes: Record<string, string>) => call<{ published: Record<string, number>; repeated: boolean }>('POST', `/content/${encodeURIComponent(key)}/publish`, { hashes })
export const loadOverview = () => call<Overview>('GET', '/content')
export type VersionRow = { version: number; state: 'published' | 'archived'; hash: string; publishedAt: string | null }
export const listVersions = (key: string) => call<VersionRow[]>('GET', `/content/${encodeURIComponent(key)}/versions`)
export const restoreVersion = (key: string, version: number, baseVersion: number | null) =>
  call<{ key: string; version: number; restoredFrom: number }>('POST', `/content/${encodeURIComponent(key)}/versions/${version}/restore`, { baseVersion })

/** 실제 게임 테스트 링크(같은 출처 — 소유자 미리보기, 기록 저장 안 함) */
export const testUrl = (productId: string, from: number) => `/tutorial/stages/${encodeURIComponent(productId)}?test=1&from=${from}`
