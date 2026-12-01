import { render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'

import { setPersona, type PersonaKey } from '../features/auth/devPersona'
import { routes } from '../routes/router'

// (CP-007) 명단(SCR-211)·역할 관리(SCR-232) — 공통 레이아웃(VD-089): 섹션 제목(민트 아이콘·건수) → 카드 안 목록 행(아바타·이름·메타). Mock 모드
function renderAt(path: string, persona: PersonaKey) {
  setPersona(persona)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
}

describe('CP-007 roster and roles list cards', () => {
  beforeEach(() => window.localStorage.clear())

  it('[SCR-211-ST1] roster: members and guests in card lists with avatar, name and "gender · grade" rows', async () => {
    renderAt('/ops/roster', 'admin')
    const members = await screen.findByRole('list', { name: '회원' })
    expect(members).toHaveClass('tab-list')
    expect(members.closest('.tab-card')).not.toBeNull()
    expect(screen.getByRole('heading', { name: /^회원 \d+명$/ })).toBeInTheDocument()
    const first = within(members).getAllByRole('button')[0]!
    expect(first).toHaveClass('tab-row')
    expect(first.querySelector('.su-avatar')).not.toBeNull()
    expect(first.querySelector('.tab-row-meta')?.textContent).toMatch(/^[남여] · .+$/)
    const guests = screen.getByRole('list', { name: '게스트' })
    expect(guests.closest('.tab-card')).not.toBeNull()
    expect(screen.getByRole('heading', { name: /^게스트 \d+명$/ })).toBeInTheDocument()
  })

  it('[SCR-232-ST1] roles: staff and members grouped in card lists; super admin row has no action', async () => {
    renderAt('/ops/roles', 'superAdmin')
    const staff = await screen.findByRole('list', { name: '슈퍼 관리자 · 운영진' })
    expect(staff.closest('.tab-card')).not.toBeNull()
    expect(screen.getByRole('heading', { name: /^슈퍼 관리자 · 운영진 \d+명$/ })).toBeInTheDocument()
    const superRow = within(staff).getAllByRole('listitem').find((li) => li.textContent?.includes('슈퍼 관리자'))!
    expect(superRow).toHaveClass('tab-row')
    expect(superRow.querySelector('button')).toBeNull()
    const members = screen.getByRole('list', { name: '회원' })
    expect(within(members).getAllByRole('button', { name: '운영진 지정' }).length).toBeGreaterThan(0)
  })
})
