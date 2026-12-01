import { render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'

import { DEFAULT_AVATAR_URL } from '../../components/Avatar'
import { updateDb } from '../../lib/mock/db'
import { routes } from '../../routes/router'
import { setPersona } from '../auth/devPersona'

// (CP-006) SCR-231 회원 인증 — 인증 대기·인증 거절 목록, 거절 회원은 '인증'만, 대상자 사진(Mock 모드)
const PHOTO = 'data:image/jpeg;base64,QUJDRA=='

describe('CP-006 member verification (SCR-231)', () => {
  beforeEach(() => window.localStorage.clear())

  it('[SCR-231-ST1] lists pending then rejected members with photos; rejected rows offer verification only', async () => {
    setPersona('admin')
    updateDb((db) => {
      const u = db.users.find((x) => x.id === 'u-pending')
      if (u) u.avatarUrl = PHOTO
    })
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/ops/approvals'] })} />)
    expect(await screen.findByRole('heading', { name: '회원 인증' })).toBeInTheDocument()
    const list = await screen.findByRole('list', { name: '회원 인증 대상' })
    const row = (id: string) => within(list).getAllByRole('listitem').find((r) => r.getAttribute('data-applicant') === id)!
    expect(row('u-pending').querySelector('.su-avatar img')?.getAttribute('src')).toBe(PHOTO)
    expect(within(row('u-pending')).getAllByRole('button', { name: '인증 거절' }).length).toBeGreaterThan(0)
    expect(within(row('u-rejected')).queryAllByRole('button', { name: '인증 거절' })).toHaveLength(0)
    expect(within(row('u-rejected')).getAllByRole('button', { name: '인증' }).length).toBeGreaterThan(0)
    expect(row('u-rejected')).toHaveTextContent('인증 거절됨')
  })

  it('[SCR-231-ST1] (CP-008) card list like roster/roles: section title with count, avatar (shuttle default), status badge apart from action buttons', async () => {
    setPersona('admin')
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/ops/approvals'] })} />)
    const list = await screen.findByRole('list', { name: '회원 인증 대상' })
    expect(list).toHaveClass('tab-list')
    expect(list.closest('.tab-card')).not.toBeNull()
    expect(list.closest('.tab-body')).not.toBeNull()
    const rows = within(list).getAllByRole('listitem')
    expect(screen.getByRole('heading', { name: `인증 대상 ${rows.length}명` })).toHaveClass('tab-sec-head')
    const row = (id: string) => rows.find((r) => r.getAttribute('data-applicant') === id)!
    for (const r of rows) {
      const info = r.querySelector('.tab-row')!
      expect(info.querySelector('.su-avatar img')).not.toBeNull()
      expect(info.querySelector('button')).toBeNull() // 정보 줄에는 조작 버튼 없음
      expect(within(r.querySelector('.ap-actions') as HTMLElement).getByRole('button', { name: '인증' })).toBeInTheDocument()
    }
    expect(row('u-pending').querySelector('.su-avatar img')?.getAttribute('src')).toBe(DEFAULT_AVATAR_URL) // 사진 없음 → 셔틀콕
    expect(within(row('u-pending').querySelector('.tab-row') as HTMLElement).getByText('인증 대기')).toBeInTheDocument()
    expect(within(row('u-rejected').querySelector('.tab-row') as HTMLElement).getByText('인증 거절됨')).toBeInTheDocument()
  })
})
