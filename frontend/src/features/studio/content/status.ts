// (CP-012, AC-218, C-47) 콘텐츠 저장 상태 — 두 탭이 같은 규칙·같은 문구로 보입니다.
// DB 상태(초안·공개·철회)는 서버가 돌려준 개요로만 판단하고, 화면 편집·브라우저 복구 데이터는 따로 표시합니다.
// 'DB 초안 저장 완료'는 서버 저장이 성공해 다시 읽은 DB에 초안이 있을 때만 보입니다.
import type { Entry } from './api'

export type StatusKey = 'unsaved' | 'recovery' | 'draft' | 'published' | 'differs' | 'withdrawn' | 'local'
export const STATUS_LABEL: Record<StatusKey, string> = {
  unsaved: '저장되지 않은 변경',
  recovery: '브라우저 임시 복구 데이터',
  draft: 'DB 초안 저장 완료',
  published: '공개 중',
  differs: '공개본과 다른 초안 존재',
  withdrawn: '공개 철회됨',
  local: 'DB에 없음(새 콘텐츠)',
}
export const STATUS_TONE: Record<StatusKey, string> = { unsaved: 'w', recovery: 'w', draft: 'mint', published: 'ok', differs: 'mint', withdrawn: 'gray', local: 'gray' }

/** 정렬 안정 직렬화(키 순서와 무관하게 같은 내용이면 같은 문자열) */
export function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`
}
export const sameBody = (a: unknown, b: unknown) => stable(a) === stable(b)

export interface StatusInput { entry: Entry | undefined; unsaved: boolean; recovery: boolean }
export function statusKeys({ entry, unsaved, recovery }: StatusInput): StatusKey[] {
  const out: StatusKey[] = []
  if (unsaved) out.push('unsaved')
  if (recovery) out.push('recovery')
  if (!entry || (!entry.draft && !entry.published && !entry.withdrawn)) {
    out.push('local')
    return out
  }
  if (entry.draft) out.push('draft')
  if (entry.published) out.push('published')
  if (entry.draft && entry.published && !sameBody(entry.draft.body, entry.published.body)) out.push('differs')
  if (!entry.published && entry.withdrawn) out.push('withdrawn')
  return out
}
