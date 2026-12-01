import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'

import { readDb, updateDb } from '../../lib/mock/db'
import { routes } from '../../routes/router'
import { setPersona, type PersonaKey } from '../auth/devPersona'
import { read } from '../clubmatch/api'

// (CP-003) SCR-121 마이페이지 카드형 — 기획 r17 AC-167·168·169, VD-087 (Mock 모드)
// 랭크·승률·경기·승·패는 기존 계산 그대로(C-07·C-17). 참여 횟수·최근 목록은 종료된 청백전의 회원 참가만.
function renderAt(path: string, persona: PersonaKey = 'member') {
  setPersona(persona)
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}
const root = () => document.querySelector('[data-scr=SCR-121]') as HTMLElement
const KEY = 'member:u-member'

/** 기대값: 종료된 청백전 중 본인 참가, 그 청백전의 본인 승·패(결과 기록·취소 제외) */
function expectedActivity() {
  const db = readDb()
  const mine = (db.clubMatches ?? []).filter((m) => m.status === 'finished' && KEY in m.participants)
  const wl = (id: string) => {
    const m = mine.find((x) => x.id === id)!
    let w = 0
    let l = 0
    for (const g of m.games) {
      if (!g.winner || g.cancelled) continue
      const side = g.team1.includes(KEY) ? 1 : g.team2.includes(KEY) ? 2 : 0
      if (!side) continue
      if (side === g.winner) w++
      else l++
    }
    return { w, l }
  }
  return { count: mine.length, ids: [...mine].sort((a, b) => b.date.localeCompare(a.date)).map((m) => m.id), wl }
}

describe('CP-003 My Page (SCR-121) activity summary', () => {
  beforeEach(() => {
    window.localStorage.clear()
    read() // 청백전 샘플(cm-1 진행 중, cm-2 준비 중, cm-3 종료)
  })

  it('[SCR-121-ST1] [AC-167] [AC-053] activity: matches played · rank · win rate with games/wins/losses; no badge for members', async () => {
    renderAt('/me')
    const activity = await screen.findByRole('region', { name: '나의 활동' })
    await waitFor(() => expect(root()).toHaveAttribute('data-st', 'SCR-121-ST1'))
    const { count } = expectedActivity()
    expect(within(activity).getByTestId('stat-matches')).toHaveTextContent(`참여 횟수${count}회`)
    expect(within(activity).getByLabelText(/^랭크 [SABC]$/)).toBeInTheDocument()
    expect(within(activity).getByTestId('stat-rate')).toHaveTextContent(/^승률\d+%$/) // (CP-005) 보조 정보는 팝오버로
    fireEvent.click(within(activity).getByTestId('stat-rate'))
    expect(await screen.findByTestId('stat-rate-info')).toHaveTextContent(/\d+경기 · \d+승 · \d+패/)
    expect(root()).toHaveTextContent('김가람')
    expect(root()).toHaveTextContent('남 · 급수 C조')
    expect(screen.queryByTestId('role-badge')).toBeNull()
    expect(root().textContent).not.toMatch(/7점|점수/)
  })

  it('[SCR-121-ST1] [AC-168] recent club matches: finished only, newest first, max 3, my wins/losses, link to detail', async () => {
    updateDb((db) => {
      const base = db.clubMatches!.find((m) => m.id === 'cm-3')!
      for (const [id, date] of [['cm-x1', '2026-09-20'], ['cm-x2', '2026-11-01'], ['cm-x3', '2026-08-30']] as const) {
        db.clubMatches!.push({ ...structuredClone(base), id, date, name: `추가 ${id}` })
      }
    })
    renderAt('/me')
    const recent = await screen.findByRole('region', { name: '최근 참여한 청백전' })
    const exp = expectedActivity()
    const links = within(recent).getAllByRole('link')
    expect(links.map((a) => a.getAttribute('href'))).toEqual(exp.ids.slice(0, 3).map((id) => `/club-matches/${id}`))
    expect(exp.ids.slice(0, 3)).toEqual(['cm-x2', 'cm-3', 'cm-x1'])
    const { w, l } = exp.wl('cm-3')
    expect(links[1]).toHaveTextContent('시월 개인전')
    expect(links[1]).toHaveTextContent('2026. 10. 25 (일)')
    expect(links[1]).toHaveTextContent(`${w}승 ${l}패`)
    expect(within(screen.getByRole('region', { name: '나의 활동' })).getByTestId('stat-matches')).toHaveTextContent(`${exp.count}회`)
    // 진행 중(cm-1)·준비 중(cm-2)은 최근 목록에 없음
    expect(links.some((a) => /cm-1|cm-2/.test(a.getAttribute('href') ?? ''))).toBe(false)
  })

  it('[SCR-121-ST1] [AC-169] role badge: 운영진 for admins, 슈퍼 관리자 for super admins', async () => {
    renderAt('/me', 'admin')
    expect(await screen.findByTestId('role-badge')).toHaveTextContent('운영진')
    expect(screen.getByRole('button', { name: /^.+ 운영진 [남여] · 급수 .+ 프로필 수정$/ })).toBeInTheDocument() // 배지도 접근성 이름에 포함
  })

  it('[AC-169] role badge for super admin', async () => {
    renderAt('/me', 'superAdmin')
    expect(await screen.findByTestId('role-badge')).toHaveTextContent('슈퍼 관리자')
  })

  it('[SCR-121-ST3] [AC-167] [AC-168] [AC-055] no records: 0회, 랭크까지 10경기, recent shows the empty notice', async () => {
    updateDb((db) => {
      db.users.find((u) => u.id === 'u-member')!.record = { games: 0, wins: 0, losses: 0 }
      db.clubMatches = []
    })
    renderAt('/me')
    const recent = await screen.findByRole('region', { name: '최근 참여한 청백전' })
    await waitFor(() => expect(root()).toHaveAttribute('data-st', 'SCR-121-ST3'))
    expect(within(recent).getByText('청백전 기록이 없습니다')).toBeInTheDocument()
    expect(screen.getByTestId('stat-matches')).toHaveTextContent('0회')
    fireEvent.click(screen.getByTestId('stat-rank'))
    expect(await screen.findByTestId('stat-rank-info')).toHaveTextContent('10경기 남음')
  })

  it('[SCR-121-ST7] [AC-167] [AC-046] fewer than 10 games: 랭크 없음 · 랭크까지 n경기 in the rank cell', async () => {
    updateDb((db) => {
      db.users.find((u) => u.id === 'u-member')!.record = { games: 0, wins: 0, losses: 0 }
      db.clubMatches = db.clubMatches!.filter((m) => m.id === 'cm-3')
    })
    renderAt('/me')
    const rank = await screen.findByTestId('stat-rank')
    await waitFor(() => expect(root()).toHaveAttribute('data-st', 'SCR-121-ST7'))
    expect(rank).toHaveTextContent(/미달성/)
    expect(rank).not.toHaveTextContent(/경기 남음/) // (CP-005) 기본 화면에는 보조 문구 없음
    fireEvent.click(rank)
    expect(await screen.findByTestId('stat-rank-info')).toHaveTextContent(/\d경기 남음/)
  })

  it('[SCR-121-ST1] [AC-167] activity cells: 3 lines only, info popover per cell (criteria merged into rank), closes on outside click', async () => {
    renderAt('/me')
    const activity = await screen.findByRole('region', { name: '나의 활동' })
    await waitFor(() => expect(root()).toHaveAttribute('data-st', 'SCR-121-ST1'))
    expect(within(activity).queryByRole('button', { name: '랭크 기준 보기' })).toBeNull() // '?' 버튼은 랭크 칸에 통합
    fireEvent.click(within(activity).getByTestId('stat-matches'))
    expect(await screen.findByTestId('stat-matches-info')).toHaveTextContent('종료된 청백전 중 회원으로 참가한 청백전 수입니다')
    fireEvent.pointerDown(within(activity).getByTestId('stat-rank')) // 다른 칸을 누르면(바깥 눌림) 앞 팝오버는 닫히고
    fireEvent.click(within(activity).getByTestId('stat-rank')) // 그 칸 정보가 열림
    const rankInfo = await screen.findByTestId('stat-rank-info')
    expect(rankInfo).toHaveTextContent('승률 70% 이상')
    expect(rankInfo).toHaveTextContent('개인전·팀전 모든 청백전 경기의 승패가 반영됩니다')
    await waitFor(() => expect(screen.queryByTestId('stat-matches-info')).toBeNull())
    fireEvent.pointerDown(document.body)
    await waitFor(() => expect(screen.queryByTestId('stat-rank-info')).toBeNull())
  })

  it('[SCR-121-ST1] profile card opens the profile sheet; records card links to the club match list', async () => {
    renderAt('/me')
    // 접근성 이름: 보이는 이름·성별·급수(WCAG 2.5.3) + 동작 '프로필 수정'
    const card = await screen.findByRole('button', { name: '김가람 남 · 급수 C조 프로필 수정' })
    expect(screen.getByRole('link', { name: /청백전 기록/ })).toHaveAttribute('href', '/club-matches')
    fireEvent.click(card)
    expect(await screen.findByTestId('profile-sheet')).toBeInTheDocument()
  })
})

// (CP-006) SCR-121 미인증 회원 안내 — 기획 r19 AC-181(Mock 모드)
describe('CP-006 My Page verification notice', () => {
  beforeEach(() => window.localStorage.clear())

  it('[SCR-121-ST1] [AC-181] pending and rejected members see their verification state and the play restriction; verified members do not', async () => {
    for (const [persona, label] of [['pending', '회원 인증 대기'], ['rejected', '회원 인증 거절']] as const) {
      renderAt('/me', persona)
      const notice = await screen.findByTestId('verification-notice')
      expect(notice).toHaveTextContent(label)
      expect(notice).toHaveTextContent('경기 참여는 회원 인증 후 할 수 있습니다')
      cleanup()
    }
    renderAt('/me', 'member')
    await screen.findByRole('region', { name: '나의 활동' })
    expect(screen.queryByTestId('verification-notice')).toBeNull()
  })
})
