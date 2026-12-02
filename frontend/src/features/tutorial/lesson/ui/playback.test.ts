import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { usePlayback } from './playback'

// (CP-011, AC-197·204) 재생 막대 상태: 끝나면 멈춰 기다리고, 다음 구간(단계)으로 바뀌면 이전 구간의 끝 시각으로 새 구간을 멈추지 않음
beforeEach(() => {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }))
})
afterEach(() => vi.unstubAllGlobals())

describe('usePlayback', () => {
  it('[AC-197] 끝까지 재생하면 멈추고(자동 진행 없음), 다음 구간은 0부터 다시 재생해 끝남', async () => {
    const { result, rerender } = renderHook(({ total, key }) => usePlayback(total, { resetKey: key }), { initialProps: { total: 60, key: 'a' } })
    await waitFor(() => expect(result.current.done).toBe(true), { timeout: 2000 })
    expect(result.current.bar.playing).toBe(false)
    // 다음 단계: 짧은 구간(이전 끝 시각 60 ≥ 새 길이 5). 첫 화면에서 끝난 것으로 보이면 안 됨
    act(() => rerender({ total: 5, key: 'b' }))
    expect(result.current.ms).toBe(0)
    expect(result.current.done).toBe(false)
    await waitFor(() => expect(result.current.done).toBe(true), { timeout: 2000 })
  })
})
