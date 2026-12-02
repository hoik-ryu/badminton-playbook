// (CP-009, AC-186·188) 편집기 → 로컬 제품 저장(양방향 연동). 편집기는 SMAPSH 튜토리얼 콘텐츠의 로컬 관리 도구로,
// 제품과 같은 원본(backend/app/modules/tutorial: stage_registry.json + content/<stage_id>.json)을 서버의 로컬 전용 API로 읽고 씁니다.
//  - 서버(APP_ENV=local + 운영진 로그인)가 검사 → 백업 → 원자적 쓰기 → 등록부 맞춤을 하고, 실패하면 기존 콘텐츠를 그대로 둡니다
//  - baseHash(마지막으로 읽은 파일 지문)가 다르면 409(그 사이 바뀜) — 덮어쓰지 않음
//  - 브라우저 자동 저장은 초안 복구용으로 그대로(제품 반영은 '제품에 저장' 버튼으로만)
import { validateDoc } from '../validate/validate'
import { clone } from '../model/ops'
import type { Doc, Problem, Stage } from '../model/types'
import { problemHash, productStageId, type ProductSnapshot, type ScenarioStageFile } from './sync'

const API = '/api/me/tutorial/dev'
export const MAX_PROBLEMS = 16 // 회차 판정 기록 길이(서버 tutorial_runs.first_verdicts)
export const PRODUCT_ORIGIN = 'http://localhost:5173' // 로컬 제품(실제 게임 테스트 링크)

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

/** 저장 상태: 새 스테이지 / 저장됨 / 저장 안 된 변경 */
export function saveState(doc: Doc, stageId: string): 'new' | 'saved' | 'dirty' | 'unsavable' {
  const st = doc.stages.find((s) => s.id === stageId)
  const { file } = buildStageFile(doc, stageId)
  if (!st || !doc.courses.some((c) => c.id === st.courseId && c.kind === 'product')) return 'unsavable'
  if (!st.product?.fileHash) return 'new'
  return file && st.product.savedSig && fileSig(file) === st.product.savedSig ? 'saved' : 'dirty'
}

/** 저장 성공 뒤 편집기 기록 갱신(스테이지 ID·지문·문제 출처) — 같은 파일을 다시 읽은 것과 같은 상태 */
export function markSaved(doc: Doc, stageId: string, f: ScenarioStageFile, hash: string | null) {
  const d = clone(doc)
  const st = d.stages.find((s) => s.id === stageId)!
  if (st.id !== productStageId(f.id)) {
    // 새 스테이지: 제품 ID 기반 스테이지 ID로 바꿈(다시 가져와도 중복 생성 없음)
    const nid = productStageId(f.id)
    for (const s of d.scenarios) if (s.stageId === st.id) s.stageId = nid
    st.id = nid
  }
  return applyStageFile(d, f, hash)
}

// ── 서버 호출(편집기 개발 서버의 /api 프록시 → 로컬 백엔드)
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
    throw new DevApiError(0, 'network_error', '로컬 백엔드(8000)에 연결하지 못했습니다')
  }
  const data = (await r.json().catch(() => null)) as { error?: { code: string; message: string; details?: { errors?: string[] } } } | null
  if (!r.ok) {
    const e = data?.error
    const msg = r.status === 401 ? '제품(localhost:5173)에 운영진으로 로그인한 뒤 다시 시도해 주세요' : r.status === 404 && !e?.code?.startsWith('backup') ? '로컬 개발 서버(APP_ENV=local)에서만 저장할 수 있습니다' : e?.message ?? `요청 실패(${r.status})`
    throw new DevApiError(r.status, e?.code ?? `http_${r.status}`, msg, e?.details?.errors ?? [])
  }
  return data as T
}

type DevContent = { registry: ProductSnapshot['registry']; registryHash: string | null; stages: Record<string, ProductSnapshot['stages'][number]>; hashes: Record<string, string | null> }
/** 서버 원본 전체(등록부 + 스테이지 파일 + 지문) */
export async function loadDevSnapshot(): Promise<ProductSnapshot> {
  const c = await call<DevContent>('GET', '/content')
  return { readAt: new Date().toISOString(), source: '로컬 백엔드 개발용 API(backend/app/modules/tutorial)', registry: c.registry, stages: Object.values(c.stages), hashes: c.hashes }
}
export type SaveResult = { stageId: string; hash: string | null; registryHash: string | null; backup: string }
export const putStage = (f: ScenarioStageFile, baseHash: string | null) => call<SaveResult>('PUT', `/content/${encodeURIComponent(f.id)}`, { stage: f, baseHash })
export const deleteStageFile = (id: string, baseHash: string) => call<SaveResult>('DELETE', `/content/${encodeURIComponent(id)}?baseHash=${encodeURIComponent(baseHash)}`)
export const listBackups = () => call<{ name: string; files: string[] }[]>('GET', '/backups')
export const restoreBackup = (name: string, stageId: string) => call<SaveResult>('POST', `/backups/${encodeURIComponent(name)}/restore`, { stageId })

/** 실제 게임 테스트 링크(로컬 제품, 기록 저장 안 함) */
export const testUrl = (productId: string, from: number) => `${PRODUCT_ORIGIN}/tutorial/stages/${encodeURIComponent(productId)}?test=1&from=${from}`
