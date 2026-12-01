import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'

import { readDb, updateDb } from '../../lib/mock/db'
import { routes } from '../../routes/router'
import { setPersona, type PersonaKey } from '../auth/devPersona'

// (CP-005) SCR-212 운영진 프로필 사진 삭제 — AC-175 규칙의 화면(이유 필수, 권한 밖이면 안내), AC-176 회원 사진 표시(Mock 모드)
const PHOTO = 'data:image/jpeg;base64,QUJDRA=='
const rowOf = async (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}, `) })
const userOf = (id: string) => readDb().users.find((u) => u.id === id)

function renderAs(persona: PersonaKey) {
  setPersona(persona)
  const router = createMemoryRouter(routes, { initialEntries: ['/ops/roster'] })
  render(<RouterProvider router={router} />)
}
function givePhoto(...ids: string[]) {
  updateDb((db) => {
    for (const u of db.users) if (ids.includes(u.id)) u.avatarUrl = PHOTO
  })
}

describe('CP-005 roster photo removal (SCR-212)', () => {
  beforeEach(() => window.localStorage.clear())

  it('[SCR-212-ST1] [AC-176] admin sees the member photo and removes it with a required reason', async () => {
    givePhoto('u-member')
    renderAs('admin')
    fireEvent.click(await rowOf('김가람'))
    const sheet = await screen.findByTestId('edit-sheet')
    expect(within(sheet).getByTestId('member-photo').querySelector('img')?.getAttribute('src')).toBe(PHOTO)
    fireEvent.click(within(sheet).getByRole('button', { name: '프로필 사진 삭제' }))
    const dialog = await screen.findByTestId('remove-photo-dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '삭제' }))
    expect(await within(dialog).findByText('삭제 이유를 입력해 주세요')).toBeInTheDocument()
    expect(userOf('u-member')?.avatarUrl).toBe(PHOTO)
    fireEvent.change(within(dialog).getByLabelText('삭제 이유'), { target: { value: '부적절한 사진' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '삭제' }))
    expect(await screen.findByText('프로필 사진을 삭제했습니다')).toBeInTheDocument()
    expect(userOf('u-member')?.avatarUrl ?? null).toBeNull()
  })

  it('[AC-176] admin cannot remove another admin photo (server says no, dialog explains)', async () => {
    givePhoto('u-super')
    renderAs('admin')
    fireEvent.click(await rowOf('정마루'))
    const sheet = await screen.findByTestId('edit-sheet')
    fireEvent.click(within(sheet).getByRole('button', { name: '프로필 사진 삭제' }))
    const dialog = await screen.findByTestId('remove-photo-dialog')
    fireEvent.change(within(dialog).getByLabelText('삭제 이유'), { target: { value: '부적절' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '삭제' }))
    expect(await within(dialog).findByText('이 회원의 사진은 지울 수 없습니다')).toBeInTheDocument()
    expect(userOf('u-super')?.avatarUrl).toBe(PHOTO)
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }))
    await waitFor(() => expect(screen.queryByTestId('remove-photo-dialog')).toBeNull())
    expect(within(sheet).queryByTestId('member-photo')).not.toBeNull()
  })

  it('[AC-176] members without a photo have no removal button', async () => {
    renderAs('superAdmin')
    fireEvent.click(await rowOf('김가람'))
    const sheet = await screen.findByTestId('edit-sheet')
    expect(within(sheet).queryByRole('button', { name: '프로필 사진 삭제' })).toBeNull()
    expect(within(sheet).queryByTestId('member-photo')).toBeNull()
  })
})
