// (CP-012, AC-218·219, C-47) 브라우저 임시 복구 데이터 — 저장하지 않은 편집을 창을 닫아도 잃지 않게 보관만 합니다.
//  - 콘텐츠 원본이 아닙니다: 화면을 열 때 자동으로 적용하거나 DB에 합치지 않고, 소유자가 '적용'을 고를 때만 편집 화면에 올립니다
//  - DB 저장에 성공하면 그 항목을 지웁니다. 기존 편집기 저장소(이전 키)는 읽기만 하고 지우지 않습니다
export type Area = 'scenario' | 'lesson'
export interface RecoveryItem {
  key: string
  body: Record<string, unknown>
  /** 편집을 시작한 DB 기준(공개 버전·초안 지문) — 지금 DB와 다르면 적용 전에 알림 */
  base: { version: number | null; draftHash: string | null }
  at: string
  title?: string
}

const KEY = (area: Area) => `smapsh-studio-recovery-v2:${area}`
/** (CP-011) 교육 단계 탭의 이전 브라우저 저장소 — 자동 적용하지 않고 복구 후보로만 보여 줌(지우지 않음) */
export const LEGACY_LESSON_KEY = 'smapsh-lesson-studio-v1'

function read(k: string): unknown {
  try {
    const raw = window.localStorage.getItem(k)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function loadRecovery(area: Area): Record<string, RecoveryItem> {
  const v = read(KEY(area))
  const out: Record<string, RecoveryItem> = v && typeof v === 'object' ? { ...(v as Record<string, RecoveryItem>) } : {}
  if (area === 'lesson') {
    const old = read(LEGACY_LESSON_KEY)
    const hidden = new Set((read(`${LEGACY_LESSON_KEY}:dismissed`) as string[] | null) ?? [])
    if (old && typeof old === 'object')
      for (const [k, body] of Object.entries(old as Record<string, Record<string, unknown>>))
        if (!out[k] && !hidden.has(k) && body && typeof body === 'object') out[k] = { key: k, body, base: { version: null, draftHash: null }, at: '', title: String(body.title ?? k) }
  }
  return out
}

function writeOwn(area: Area, items: Record<string, RecoveryItem>): boolean {
  try {
    if (Object.keys(items).length) window.localStorage.setItem(KEY(area), JSON.stringify(items))
    else window.localStorage.removeItem(KEY(area))
    return true
  } catch {
    return false
  }
}

/** 저장 안 된 편집 한 항목을 보관(같은 키는 덮어씀). 실패하면 false — 편집 중 내용은 메모리에 그대로 */
export function putRecovery(area: Area, item: RecoveryItem): boolean {
  const cur = (read(KEY(area)) as Record<string, RecoveryItem> | null) ?? {}
  cur[item.key] = item
  return writeOwn(area, cur)
}

/** 한 항목을 버림(소유자가 '버리기'를 고르거나 DB 저장 성공). 이전 교육 단계 저장소의 같은 항목은 숨김 표시만 */
export function dropRecovery(area: Area, key: string) {
  const cur = read(KEY(area)) as Record<string, RecoveryItem> | null
  if (cur && cur[key]) {
    delete cur[key]
    writeOwn(area, cur)
  }
  if (area === 'lesson') {
    const hidden = new Set((read(`${LEGACY_LESSON_KEY}:dismissed`) as string[] | null) ?? [])
    hidden.add(key)
    try {
      window.localStorage.setItem(`${LEGACY_LESSON_KEY}:dismissed`, JSON.stringify([...hidden]))
    } catch {
      /* 표시만 못 숨김 */
    }
  }
}
