import { render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'

import { setPersona, type PersonaKey } from '../features/auth/devPersona'
import { routes } from '../routes/router'

// (CP-006) SCR-201 운영 홈 개편 — 오늘 운동 히어로 · 경기 및 명단 관리(2열) · 회원 및 권한 관리(세로 메뉴), 역할별 메뉴(Mock 모드)
function renderOps(persona: PersonaKey) {
  setPersona(persona)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/ops'] })} />)
}

describe('CP-006 ops home (SCR-201)', () => {
  beforeEach(() => window.localStorage.clear())

  it('[SCR-201-ST1] [AC-183] admin: today hero, games & roster cards, member verification only (no role management)', async () => {
    renderOps('admin')
    const hero = await screen.findByRole('region', { name: '오늘 운동' })
    expect(within(hero).getByRole('link', { name: '오늘 운동 관리' })).toHaveAttribute('href', '/ops/session')
    expect(hero.querySelector('img[data-asset="AST-046"]')).not.toBeNull() // 기존 셔틀콕 자산
    const games = screen.getByRole('list', { name: '경기 및 명단 관리' })
    expect(within(games).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/ops/roster', '/club-matches'])
    const members = screen.getByRole('list', { name: '회원 및 권한 관리' })
    const links = within(members).getAllByRole('link')
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/ops/approvals'])
    expect(members).toHaveTextContent('회원 인증')
    expect(screen.queryByText('역할 관리')).toBeNull()
  })

  it('[SCR-201-ST1] [AC-183] super admin: all menus including role management', async () => {
    renderOps('superAdmin')
    const members = await screen.findByRole('list', { name: '회원 및 권한 관리' })
    expect(within(members).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/ops/approvals', '/ops/roles'])
    expect(within(members).getByRole('link', { name: /역할 관리/ })).toBeInTheDocument()
  })
})
