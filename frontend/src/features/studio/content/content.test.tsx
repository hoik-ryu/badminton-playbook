import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { deleteContent, publishContent, withdrawContent, type Entry } from './api'
import { ContentPanel } from './ContentPanel'
import { dropRecovery, LEGACY_LESSON_KEY, loadRecovery, putRecovery } from './recovery'
import { STATUS_LABEL, statusKeys } from './status'

// (CP-012, C-47) 두 탭 공통 콘텐츠 관리 계층: 상태 6종, 브라우저 복구 데이터(자동 적용 없음), 단일 공개·철회·삭제 요청
const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const body = { id: 's-1-v1', title: 'A' }
const pub = (v = 1, b: Record<string, unknown> = body) => ({ version: v, hash: `p${v}`, body: b })
const draft = (b: Record<string, unknown> = body) => ({ hash: 'd1', baseVersion: 1, body: b })

beforeEach(() => window.localStorage.clear())
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('저장 상태(두 탭 같은 규칙·문구)', () => {
  it('[AC-218] 상태 6종: 저장되지 않은 변경 · 브라우저 임시 복구 데이터 · DB 초안 저장 완료 · 공개 중 · 공개본과 다른 초안 존재 · 공개 철회됨', () => {
    expect(Object.values(STATUS_LABEL).slice(0, 6)).toEqual(['저장되지 않은 변경', '브라우저 임시 복구 데이터', 'DB 초안 저장 완료', '공개 중', '공개본과 다른 초안 존재', '공개 철회됨'])
    expect(statusKeys({ entry: { published: pub(), draft: null }, unsaved: false, recovery: false })).toEqual(['published'])
    expect(statusKeys({ entry: { published: pub(), draft: draft({ ...body, title: 'B' }) }, unsaved: true, recovery: true })).toEqual(['unsaved', 'recovery', 'draft', 'published', 'differs'])
    expect(statusKeys({ entry: { published: pub(), draft: draft() }, unsaved: false, recovery: false })).toEqual(['draft', 'published'])
    expect(statusKeys({ entry: { published: null, draft: null, withdrawn: { version: 2, body } }, unsaved: false, recovery: false })).toEqual(['withdrawn'])
    expect(statusKeys({ entry: undefined, unsaved: true, recovery: false })).toEqual(['unsaved', 'local'])
  })
  it('[AC-218] 「DB 초안 저장 완료」는 서버 저장이 성공해 다시 읽은 DB에 초안이 있을 때만 — 저장 실패면 실패 이유와 함께 그대로', async () => {
    const onSave = vi.fn(async () => { throw Object.assign(new Error('기준 버전이 바뀌었습니다'), {}) })
    const props = { contentKey: 's-1-v1', title: 'A', unsaved: true, recovery: false, onSave, onDiscard: () => {}, refresh: async () => {} }
    const { rerender } = render(<ContentPanel {...props} entry={{ published: pub(), draft: null }} />)
    expect(screen.getByTestId('content-panel').dataset.status).toBe('unsaved published')
    fireEvent.click(screen.getByTestId('content-save'))
    expect(await screen.findByRole('alert')).toHaveTextContent('저장하지 않았습니다(DB는 그대로)')
    expect(screen.getByTestId('content-panel').dataset.status).not.toContain('draft')
    rerender(<ContentPanel {...props} unsaved={false} entry={{ published: pub(), draft: draft({ ...body, title: 'B' }) }} />)
    expect(screen.getByTestId('content-panel').dataset.status).toBe('draft published differs')
    expect(screen.getByTestId('content-publish')).not.toBeDisabled()
  })
  it('[AC-216] 저장 안 된 변경이 있으면 공개 불가, DB에 없는 새 콘텐츠의 삭제는 화면에서만', () => {
    const onDropLocal = vi.fn()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<ContentPanel contentKey="s-9-v1" title="새" entry={undefined} unsaved recovery={false} onSave={async () => ({ ok: true, title: '' })} onDiscard={() => {}} refresh={async () => {}} onDropLocal={onDropLocal} />)
    expect(screen.getByTestId('content-publish')).toBeDisabled()
    expect(screen.getByTestId('content-withdraw')).toBeDisabled()
    expect(screen.getByTestId('content-history')).toBeDisabled()
    fireEvent.click(screen.getByTestId('content-delete'))
    expect(onDropLocal).toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('공개·철회·삭제 요청(그 콘텐츠 하나만)', () => {
  it('[AC-216] 공개 요청은 그 스테이지 지문 하나만 보냄(등록부·다른 초안 함께 공개 안 함), 철회는 기준 버전, 삭제는 초안 지문', async () => {
    const calls: { url: string; method: string; body?: unknown }[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined })
      if (url.includes('/publish')) return json(200, { published: { 's-1-v1': 2 }, repeated: false })
      if (url.includes('/withdraw')) return json(200, { key: 's-1-v1', withdrawn: true })
      return json(200, { key: 's-1-v1', deleted: 'unlisted' })
    })
    await publishContent('s-1-v1', 'd1')
    await withdrawContent('s-1-v1', 2)
    await deleteContent('s-1-v1', 'd1')
    expect(calls).toEqual([
      { url: '/api/studio/content/s-1-v1/publish', method: 'POST', body: { hashes: { 's-1-v1': 'd1' } } },
      { url: '/api/studio/content/s-1-v1/withdraw', method: 'POST', body: { baseVersion: 2 } },
      { url: '/api/studio/content/s-1-v1?draftHash=d1', method: 'DELETE', body: undefined },
    ])
  })
  it('[AC-217] 삭제 결과는 관리 영역이 목록에서 빠져도 부모가 같은 자리에 남김(이력 있으면 철회+초안 정리)', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.stubGlobal('fetch', async () => json(200, { key: 's-1-v1', deleted: 'unlisted' }))
    const onRemoved = vi.fn()
    const refresh = vi.fn(async () => {})
    render(<ContentPanel contentKey="s-1-v1" title="A" entry={{ published: pub(2), draft: null, hasHistory: true }} unsaved={false} recovery={false} onSave={async () => ({ ok: true, title: '' })} onDiscard={() => {}} refresh={refresh} onRemoved={onRemoved} />)
    fireEvent.click(screen.getByTestId('content-delete'))
    await waitFor(() => expect(onRemoved).toHaveBeenCalledWith(expect.objectContaining({ ok: true, title: '공개 철회 + 초안 정리로 지웠습니다 · s-1-v1' })))
    expect(refresh).toHaveBeenCalledWith(true)
  })
  it('[AC-217] 공개 철회 확인 → 철회 요청 → DB 다시 읽기, 실패하면 실패 이유를 그대로', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.stubGlobal('fetch', async () => json(409, { error: { code: 'stale_base', message: '다른 곳에서 바뀌었습니다', details: null } }))
    const refresh = vi.fn(async () => {})
    const entry: Entry = { published: pub(2), draft: null, hasHistory: true }
    render(<ContentPanel contentKey="s-1-v1" title="A" entry={entry} unsaved={false} recovery={false} onSave={async () => ({ ok: true, title: '' })} onDiscard={() => {}} refresh={refresh} />)
    fireEvent.click(screen.getByTestId('content-withdraw'))
    expect(await screen.findByRole('alert')).toHaveTextContent('다른 곳에서 바뀌었습니다')
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })
})

describe('브라우저 임시 복구 데이터', () => {
  it('[AC-219] 보관·버리기는 그 항목만, 이전 교육 단계 저장소는 읽기만(지우지 않고 숨김 표시)', () => {
    window.localStorage.setItem(LEGACY_LESSON_KEY, JSON.stringify({ 'old-1-v1': { title: '이전 작업', format: 'scenario-v2' } }))
    putRecovery('lesson', { key: 'a-1-v1', body: { title: 'A' }, base: { version: 1, draftHash: null }, at: 'now', title: 'A' })
    expect(Object.keys(loadRecovery('lesson')).sort()).toEqual(['a-1-v1', 'old-1-v1'])
    expect(loadRecovery('scenario')).toEqual({})
    dropRecovery('lesson', 'old-1-v1')
    expect(Object.keys(loadRecovery('lesson'))).toEqual(['a-1-v1'])
    expect(window.localStorage.getItem(LEGACY_LESSON_KEY)).toContain('이전 작업')
    dropRecovery('lesson', 'a-1-v1')
    expect(loadRecovery('lesson')).toEqual({})
  })
})
