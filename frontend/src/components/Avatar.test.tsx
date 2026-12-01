import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { ParticipantRow } from '../features/clubmatch/api'
import { PersonPickRow } from '../features/clubmatch/setup/parts'
import { Avatar } from './Avatar'

// (CP-005) CMP-057 Avatar — VD-076 개정, AC-176: 사진은 원 가득, 없거나(게스트 포함) 불러오지 못하면 셔틀콕 기본 이미지
const DEFAULT_AVATAR_URL = `${import.meta.env.BASE_URL}assets/AST-046.png`
const imgOf = (c: HTMLElement) => c.querySelector<HTMLImageElement>('.su-avatar img')

describe('CP-005 Avatar photo and shuttle fallback', () => {
  it('[AC-176] shows the photo when a url is given, decorative only', () => {
    const { container } = render(<Avatar name="김가람" src="/api/avatars/abc" />)
    const box = container.querySelector('.su-avatar') as HTMLElement
    expect(box).toHaveAttribute('aria-hidden', 'true')
    expect(box).toHaveAttribute('data-photo', 'true')
    expect(imgOf(container)?.getAttribute('src')).toBe('/api/avatars/abc')
    expect(imgOf(container)).toHaveAttribute('alt', '')
    expect(box.textContent).toBe('')
  })

  it('[AC-176] no photo (guest or none) shows the shuttle default image', () => {
    for (const src of [null, undefined, '']) {
      const { container, unmount } = render(<Avatar name="손님A" src={src} size="sm" />)
      expect(container.querySelector('.su-avatar')).toHaveAttribute('data-photo', 'false')
      expect(imgOf(container)?.getAttribute('src')).toBe(DEFAULT_AVATAR_URL)
      unmount()
    }
  })

  it('[AC-176] a photo that fails to load falls back to the shuttle, and a new url is tried again', () => {
    const { container, rerender } = render(<Avatar name="김가람" src="/api/avatars/gone" size="lg" />)
    const img = imgOf(container)
    expect(img).toBeInstanceOf(HTMLImageElement)
    if (img) fireEvent.error(img)
    expect(container.querySelector('.su-avatar')).toHaveAttribute('data-photo', 'false')
    expect(imgOf(container)?.getAttribute('src')).toBe(DEFAULT_AVATAR_URL)
    rerender(<Avatar name="김가람" src="/api/avatars/new" size="lg" />)
    expect(imgOf(container)?.getAttribute('src')).toBe('/api/avatars/new')
    expect(container.querySelector('.su-avatar')).toHaveAttribute('data-size', 'lg')
  })

  it('[SCR-242-ST1] [AC-176] participant rows show the member photo and the shuttle for guests', () => {
    const row = (kind: 'member' | 'guest', name: string, avatarUrl: string | null): ParticipantRow => ({
      key: `${kind}:${name}`, id: name, kind, name, gender: '남', grade: 'C조', score: 5, avatarUrl,
      participating: false, team: null, games: 0, left: false, inUnrecorded: 0, available: true,
    })
    const { container } = render(
      <div>
        <PersonPickRow p={row('member', '김가람', '/api/avatars/k1')} checked={false} onToggle={() => undefined} />
        <PersonPickRow p={row('guest', '손님A', null)} checked={false} onToggle={() => undefined} />
      </div>,
    )
    const imgs = [...container.querySelectorAll<HTMLImageElement>('.su-avatar img')].map((i) => i.getAttribute('src'))
    expect(imgs).toEqual(['/api/avatars/k1', DEFAULT_AVATAR_URL])
  })
})
