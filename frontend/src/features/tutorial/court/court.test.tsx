import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { cellCenter, cells } from './cells'
import { StadiumCourt } from './StadiumCourt'

// 경기장 칸 분할 — AC-116(15칸 등 새 분할도 화면·판정 코드 변경 없이 데이터(열 × 행)로 동작), AC-111(내 편 반 코트에만 번호 격자)
beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} }))
afterEach(() => vi.unstubAllGlobals())

describe('court cells (data-driven split)', () => {
  it('[AC-116] 15칸(5×3)도 같은 규칙: 왼쪽 → 오른쪽, 네트 쪽 → 아래로 번호, 내 편 반 코트(y 67–134)만', () => {
    const cs = cells(5, 3)
    expect(cs.map((c) => c.no)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1))
    expect(cs.every((c) => c.y0 >= 67 && c.y1 <= 134)).toBe(true)
    expect(cellCenter(1, 5)).toEqual([6.1, 67 + 67 / 6])
    expect(cellCenter(15, 5)[0]).toBeCloseTo(61 - 6.1)
  })
  it('[AC-116] [AC-111] 경기장도 데이터의 열 × 행만큼 누름 영역·번호를 그림(15칸), 재생 중에는 격자 없음', () => {
    const base = { label: '테스트', me: [20, 110] as const, partner: [40, 110] as const, opponents: [[20, 30] as const, [40, 30] as const] }
    const { rerender, container } = render(<StadiumCourt cols={5} rows={3} mode="choose" onCell={() => {}} {...base} />)
    expect(container.querySelectorAll('polygon.sc-hit')).toHaveLength(15)
    expect(container.querySelector('[data-cmp=CMP-046]')).toHaveAttribute('data-grid', 'grid-5x3')
    rerender(<StadiumCourt cols={5} rows={3} mode="playing" {...base} />)
    expect(container.querySelectorAll('polygon.sc-hit')).toHaveLength(0)
    expect(container.querySelector('[data-cmp=CMP-046]')).toHaveAttribute('data-grid', 'none')
  })
})
