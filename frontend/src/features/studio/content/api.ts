// (CP-012, C-47) Studio 콘텐츠 API — 두 탭(시나리오·교육 단계)이 같은 호출을 씁니다. 원본은 DB(tutorial_contents)뿐.
//  - 초안 저장(형식·참조 검사) · 초안 삭제 · 공개(그 콘텐츠 하나만) · 공개 철회 · 삭제 · 이력 · 복원 · 과정 편집·공개
//  - 성공 응답이 온 뒤에만 '저장됨'으로 표시합니다(화면은 다시 불러온 DB 상태로 판단)

const API = '/api/studio'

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
  const data = (r.status === 204 ? null : await r.json().catch(() => null)) as { error?: { code: string; message: string; details?: { errors?: string[]; stages?: string[] } } } | null
  if (!r.ok) {
    const e = data?.error
    const msg = r.status === 404 && (!e || e.code === 'http_404') ? 'Studio를 쓸 수 없는 계정이거나 로그인이 끝났습니다' : e?.message ?? `요청 실패(${r.status})`
    const extra = e?.details?.stages?.length ? [`이 과정을 쓰는 스테이지: ${e.details.stages.join(', ')}`] : []
    throw new DevApiError(r.status, e?.code ?? `http_${r.status}`, msg, [...(e?.details?.errors ?? []), ...extra])
  }
  return data as T
}

export type Body = Record<string, unknown>
export interface Entry {
  published: { version: number; hash: string; body: Body; publishedAt?: string | null } | null
  draft: { hash: string; baseVersion: number | null; body: Body; updatedAt?: string | null } | null
  /** 공개 철회된 스테이지의 마지막 공개본(Studio에 '공개 철회됨'으로 남음) */
  withdrawn?: { version: number; body: Body } | null
  hasHistory?: boolean
}
export interface Overview { source: 'db' | 'empty'; contents: Record<string, Entry> }
export interface CourseRow { id: string; name: string; order: number; grid: string; released: boolean; guided: boolean; hidden?: boolean; description?: string | null; icon?: string | null }
export interface RegistryBody { passNumerator?: number; passDenominator?: number; courses: CourseRow[]; stages: { id: string; course: string; no: number; situations: number }[]; withdrawn?: string[] }

export type SaveResult = { key: string; hash: string; baseVersion: number | null }
export type VersionRow = { version: number; state: 'published' | 'archived'; hash: string; publishedAt: string | null }

const enc = encodeURIComponent
export const loadOverview = () => call<Overview>('GET', '/content')
/** 초안 저장. 기준 = 편집을 시작한 공개 버전, 초안 지문 = 마지막으로 본 DB 초안(없으면 null) */
export const saveDraft = (key: string, body: unknown, baseVersion: number | null, draftHash: string | null) =>
  call<SaveResult>('PUT', `/content/${enc(key)}/draft`, { body, baseVersion, draftHash })
export const deleteDraft = (key: string, draftHash: string) => call<null>('DELETE', `/content/${enc(key)}/draft?draftHash=${enc(draftHash)}`)
/** 공개: 그 콘텐츠 하나만(스테이지 = 본문 + 공개 등록부의 그 항목) */
export const publishContent = (key: string, draftHash: string) =>
  call<{ published: Record<string, number>; repeated: boolean; replaced?: string[] }>('POST', `/content/${enc(key)}/publish`, { hashes: { [key]: draftHash } })
export const withdrawContent = (key: string, baseVersion: number | null) => call<{ key: string; withdrawn: boolean }>('POST', `/content/${enc(key)}/withdraw`, { baseVersion })
export const deleteContent = (key: string, draftHash: string | null) =>
  call<{ key: string; deleted: 'draft' | 'unlisted' }>('DELETE', `/content/${enc(key)}${draftHash ? `?draftHash=${enc(draftHash)}` : ''}`)
export const listVersions = (key: string) => call<VersionRow[]>('GET', `/content/${enc(key)}/versions`)
export const restoreVersion = (key: string, version: number, baseVersion: number | null) =>
  call<{ key: string; version: number; restoredFrom: number }>('POST', `/content/${enc(key)}/versions/${version}/restore`, { baseVersion })
export const saveCourse = (id: string, fields: Partial<Omit<CourseRow, 'id'>>, draftHash: string | null) => call<SaveResult>('PUT', `/courses/${enc(id)}`, { ...fields, draftHash })
export const deleteCourse = (id: string, draftHash: string | null) => call<SaveResult>('DELETE', `/courses/${enc(id)}${draftHash ? `?draftHash=${enc(draftHash)}` : ''}`)
export const publishCourses = (draftHash: string) => call<{ published: Record<string, number>; repeated: boolean }>('POST', '/courses/publish', { draftHash })

/** 실제 게임 테스트 링크(같은 출처 — 소유자 미리보기, 기록 저장 안 함) */
export const testUrl = (key: string, from: number) => `/tutorial/stages/${enc(key)}?test=1&from=${from}`

/** 편집 기준 본문: 초안 > 공개본 > 공개 철회된 마지막 공개본 */
export const currentBody = (e: Entry | undefined): Body | null => e?.draft?.body ?? e?.published?.body ?? e?.withdrawn?.body ?? null
/** 지금 쓰는 과정 목록: 등록부 초안이 있으면 초안, 없으면 공개본 */
export const coursesOf = (o: Overview | null): CourseRow[] => {
  const r = o?.contents.registry
  const body = (r?.draft?.body ?? r?.published?.body) as RegistryBody | undefined
  return [...(body?.courses ?? [])].sort((a, b) => a.order - b.order)
}
export const errorLines = (e: unknown) => (e instanceof DevApiError ? [e.message, ...e.errors] : [e instanceof Error ? e.message : String(e)])

/** DB에 있는 모든 스테이지(두 탭)의 과정·순번 — 새 스테이지 번호가 겹치지 않게 */
export const takenSlots = (o: Overview | null): { course: string; no: number }[] =>
  Object.entries(o?.contents ?? {})
    .filter(([k]) => k !== 'registry')
    .map(([, e]) => currentBody(e) as { course?: unknown; no?: unknown } | null)
    .filter((b): b is { course: string; no: number } => !!b && typeof b.course === 'string' && typeof b.no === 'number')
