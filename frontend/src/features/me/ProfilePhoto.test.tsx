import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { readDb, updateDb } from '../../lib/mock/db'
import { routes } from '../../routes/router'
import { setPersona } from '../auth/devPersona'

// (CP-005) SCR-122 프로필 사진 — UXD-055·VD-088, AC-176(미리보기·영역 조정·기본 이미지), 저장 때 반영·닫으면 버림(Mock 모드)
// jsdom은 이미지를 디코드하지 못해 파일 읽기·자르기만 대체합니다(규칙 계산 clampCrop 등은 실제 코드).
const CROPPED = 'data:image/jpeg;base64,QUJDRA=='
vi.mock('./photo', async (importOriginal) => {
  const real = await importOriginal<typeof import('./photo')>()
  return {
    ...real,
    loadPhoto: vi.fn(async (file: File) => {
      if (file.size > real.PHOTO_MAX_BYTES) throw new real.PhotoError(real.PHOTO_MESSAGES.tooBig)
      if (file.type === 'image/heic') throw new real.PhotoError(real.PHOTO_MESSAGES.unsupported)
      return { url: 'blob:photo', width: 400, height: 300 }
    }),
    cropPhoto: vi.fn(async () => CROPPED),
  }
})

const me = () => readDb().users.find((u) => u.id === 'u-member')
const jpeg = (size = 1000, type = 'image/jpeg') => new File([new Uint8Array(size)], 'me.jpg', { type })

async function openSheet() {
  setPersona('member')
  const router = createMemoryRouter(routes, { initialEntries: ['/me'] })
  render(<RouterProvider router={router} />)
  fireEvent.click(await screen.findByRole('button', { name: /김가람/ }))
  return screen.findByTestId('profile-sheet')
}
const sheetAvatar = (sheet: HTMLElement) => sheet.querySelector<HTMLImageElement>('.su-avatar img')
// 연필 버튼(사진 유무와 관계없이 같은 버튼) → Radix 메뉴는 jsdom에서 키보드로 엶
const openPhotoMenu = async (sheet: HTMLElement) => {
  fireEvent.keyDown(within(sheet).getByRole('button', { name: '프로필 사진 수정' }), { key: 'Enter' })
  return screen.findByRole('menu')
}
const pick = (sheet: HTMLElement, file: File) => fireEvent.change(within(sheet).getByTestId('photo-input'), { target: { files: [file] } })

describe('CP-005 profile photo (SCR-122)', () => {
  beforeEach(() => window.localStorage.clear())

  it('[SCR-122-ST1] [SCR-121-ST1] [AC-176] pick → crop (move and zoom) → preview; saved with the profile and shown on My Page', async () => {
    const sheet = await openSheet()
    expect(sheet.querySelector('.su-avatar')).toHaveAttribute('data-photo', 'false') // 처음엔 셔틀콕
    const menu = await openPhotoMenu(sheet) // 사진이 없어도 같은 연필 버튼, 메뉴는 '사진 선택'만
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['사진 선택'])
    fireEvent.keyDown(menu, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    pick(sheet, jpeg())
    const cropper = await within(sheet).findByTestId('avatar-cropper')
    const win = within(cropper).getByTestId('crop-window')
    fireEvent.keyDown(win, { key: 'ArrowRight' })
    fireEvent.keyDown(win, { key: '+' })
    fireEvent.change(within(cropper).getByRole('slider', { name: '확대 배율' }), { target: { value: '2' } })
    expect(within(cropper).getByRole('slider', { name: '확대 배율' })).toHaveValue('2')
    fireEvent.click(within(cropper).getByRole('button', { name: '적용' }))
    await waitFor(() => expect(sheetAvatar(sheet)?.getAttribute('src')).toBe(CROPPED))
    expect(me()?.avatarUrl ?? null).toBeNull() // 저장 전에는 반영 안 됨
    fireEvent.click(within(sheet).getByRole('button', { name: '저장' }))
    expect(await screen.findByText('저장했습니다')).toBeInTheDocument()
    expect(me()?.avatarUrl).toBe(CROPPED)
    await waitFor(() => expect(document.querySelector('.mp-avatar img.mp-avatar-photo')?.getAttribute('src')).toBe(CROPPED))
  })

  it('[AC-176] cancel crop keeps the old image; closing without saving discards the photo', async () => {
    const sheet = await openSheet()
    pick(sheet, jpeg())
    fireEvent.click(within(await within(sheet).findByTestId('avatar-cropper')).getByRole('button', { name: '취소' }))
    await waitFor(() => expect(within(sheet).queryByTestId('avatar-cropper')).toBeNull())
    expect(sheet.querySelector('.su-avatar')).toHaveAttribute('data-photo', 'false')
    pick(sheet, jpeg())
    fireEvent.click(within(await within(sheet).findByTestId('avatar-cropper')).getByRole('button', { name: '적용' }))
    await waitFor(() => expect(sheetAvatar(sheet)?.getAttribute('src')).toBe(CROPPED))
    fireEvent.click(within(sheet).getByRole('button', { name: '닫기' }))
    const discard = await screen.findByRole('alertdialog', { name: '변경 내용을 버릴까요?' }, { timeout: 5000 }) // 부하 시 라우트 차단 확인이 늦게 뜰 수 있음
    fireEvent.click(within(discard).getByRole('button', { name: '버리기' }))
    await waitFor(() => expect(screen.queryByTestId('profile-sheet')).toBeNull(), { timeout: 5000 })
    expect(me()?.avatarUrl ?? null).toBeNull()
  })

  it('[AC-176] too big or HEIC files show a notice and keep the sheet as it was', async () => {
    const sheet = await openSheet()
    pick(sheet, jpeg(5 * 1024 * 1024 + 1))
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('5MB 이하 사진을 골라 주세요')
    pick(sheet, jpeg(1000, 'image/heic'))
    expect(await within(sheet).findByText(/지원하지 않는 형식\(HEIC 등\)/)).toBeInTheDocument()
    expect(within(sheet).queryByTestId('avatar-cropper')).toBeNull()
  })

  it('[AC-176] back to default image asks first (with the cache notice) and removes the photo on save', async () => {
    updateDb((db) => {
      const u = db.users.find((x) => x.id === 'u-member')
      if (u) u.avatarUrl = CROPPED
    })
    const sheet = await openSheet()
    expect(sheetAvatar(sheet)?.getAttribute('src')).toBe(CROPPED)
    const menu = await openPhotoMenu(sheet)
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['사진 변경', '기본 이미지로'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: '기본 이미지로' }))
    const ask = await screen.findByRole('alertdialog', { name: '프로필 사진을 기본 이미지로 바꿀까요?' })
    expect(ask).toHaveTextContent('백업과 이미 내려받은 화면 캐시에는 잠시 남을 수 있습니다')
    fireEvent.click(within(ask).getByRole('button', { name: '기본 이미지로' }))
    await waitFor(() => expect(sheet.querySelector('.su-avatar')).toHaveAttribute('data-photo', 'false'))
    expect(me()?.avatarUrl).toBe(CROPPED) // 저장 전
    fireEvent.click(within(sheet).getByRole('button', { name: '저장' }))
    expect(await screen.findByText('저장했습니다')).toBeInTheDocument()
    expect(me()?.avatarUrl ?? null).toBeNull()
  })
})
