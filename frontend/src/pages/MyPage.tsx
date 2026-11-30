import { CalendarCheck, ChartColumn, ChevronRight, CircleHelp, ClipboardList, Clock, Crown, LogOut, Trophy } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useRevalidator, useRouteLoaderData } from 'react-router'

import symbolUrl from '../assets/brand/smapsh-symbol.svg'
import { Button } from '../components/Button'
import { NoticeBox } from '../components/NoticeBox'
import { Sheet } from '../components/Sheet'
import { useSheetRoute } from '../components/sheetHooks'
import { StateView } from '../components/StateView'
import { logout } from '../features/auth/api'
import type { Role } from '../features/auth/types'
import { getMyProfile, getMyRecord, type MyRecord, type Profile } from '../features/me/api'
import { ProfileSheet } from '../features/me/ProfileSheet'
import { RANK_MIN_GAMES } from '../features/me/rank'
import type { ShellData } from '../routes/guards'
import '../styles/mypage.css'

// SCR-121 마이페이지(/me). US-019·016·025, FLOW-007-S1·S1a, AC-005·017·045·046·053·055·067, UXD-054·056·057
// (CP-003) 카드형 개편 — 기획 r17 AC-167·168·169, VD-087, 승인 Preview(design-preview/src/screens/SCR-121.tsx)와 같은 구성
// - 순서: 히어로(로고·'마이페이지'·셔틀콕 AST-046) → 프로필 카드(이름·역할 배지·성별·급수, 누르면 프로필 수정 SCR-122 시트)
//   → 나의 활동(참여 횟수 · 랭크와 '?' · 승률 + 경기·승·패) → 나의 경기 기록('청백전 기록' → SCR-111) → 최근 참여한 청백전(→ SCR-112) → 로그아웃
// - 랭크·승률·경기·승·패는 서버 값 그대로(C-07·C-17, 별도 산정 없음). 참여 횟수·최근 목록은 종료된 청백전의 회원 참가만(AC-167·168)
// - 역할 배지: 운영진 '운영진', 슈퍼 관리자 '슈퍼 관리자'(AC-169). 1–10 점수·튜토리얼 권장 여부 없음(AC-017·066)
// - ST2 로딩 스켈레톤 / ST3 기록 없음 "청백전 기록이 없습니다" + '랭크까지 10경기' / ST4 블록 오류 + 다시 시도(로그아웃은 항상) / ST7 랭크 없음
// - 로그아웃: 기존 logout()(Mock: Mock 세션 해제 / api: POST /api/auth/logout). 성공 → /login 으로 기록 교체, 실패 → 안내(성공처럼 처리하지 않음)
type Load = { kind: 'loading' } | { kind: 'error' } | { kind: 'ok'; profile: Profile; record: MyRecord }

const SHUTTLE_URL = `${import.meta.env.BASE_URL}assets/AST-046.png`
const ROLE_LABEL: Partial<Record<Role, string>> = { admin: '운영진', superAdmin: '슈퍼 관리자' }
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토']

/** 'YYYY-MM-DD' → '2026. 10. 25 (일)'(VD-087, 시간대와 무관하게 날짜 그대로) */
function recentDateLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const wd = WEEKDAY[new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay()]
  return `${y}. ${m}. ${d} (${wd})`
}

export function MyPage() {
  const data = useRouteLoaderData('member') as ShellData | undefined
  const navigate = useNavigate()
  const revalidator = useRevalidator()
  const { sheet, open, close } = useSheetRoute()
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [leaving, setLeaving] = useState(false)
  const [logoutFailed, setLogoutFailed] = useState(false)
  const editRef = useRef<HTMLButtonElement>(null)
  const prevSheet = useRef<string | null>(null)
  const meId = data?.me.id ?? null
  const roleLabel = data ? ROLE_LABEL[data.me.role] : undefined

  const refresh = useCallback(async () => {
    if (!meId) return
    setLoad({ kind: 'loading' })
    try {
      const [profile, record] = await Promise.all([getMyProfile(), getMyRecord(meId)])
      setLoad({ kind: 'ok', profile, record })
    } catch {
      setLoad({ kind: 'error' })
    }
  }, [meId])
  useEffect(() => {
    void refresh()
  }, [refresh])

  // 시트가 닫히면 프로필 카드('… 프로필 수정' 버튼)로 포커스 복귀(02 SCR-122)
  useEffect(() => {
    if (prevSheet.current === 'profile' && sheet === null) editRef.current?.focus()
    prevSheet.current = sheet
  }, [sheet])

  const signOut = async () => {
    setLeaving(true)
    setLogoutFailed(false)
    try {
      await logout()
      navigate('/login', { replace: true })
    } catch {
      setLogoutFailed(true)
      setLeaving(false)
    }
  }

  const st = load.kind === 'loading' ? 'SCR-121-ST2' : load.kind === 'error' ? 'SCR-121-ST4' : load.record.games === 0 ? 'SCR-121-ST3' : load.record.rank === null ? 'SCR-121-ST7' : 'SCR-121-ST1'
  return (
    <section data-scr="SCR-121" data-st={st} className="mp flex w-full max-w-[600px] flex-1 flex-col">
      <header className="mp-head">
        <div className="mp-logo" aria-label="SMAPSH">
          <img src={symbolUrl} alt="" aria-hidden />
          <span aria-hidden>SMAPSH</span>
        </div>
      </header>

      <div className="mp-hero">
        <div className="mp-hero-light" aria-hidden />
        <img className="mp-shuttle" src={SHUTTLE_URL} alt="" aria-hidden onError={(e) => (e.currentTarget.style.display = 'none')} />
        <div className="mp-hero-text">
          <h1 className="mp-title">마이페이지</h1>
          <p className="mp-desc">나의 청백전 활동을 한눈에 확인하세요.</p>
        </div>
      </div>

      <div className="mp-body pb-6">
        {logoutFailed && (
          <div className="mb-3">
            <NoticeBox tone="danger">로그아웃하지 못했습니다. 잠시 후 다시 시도해 주세요</NoticeBox>
          </div>
        )}
        {load.kind === 'loading' && <StateView kind="loading" rows={4} label="마이페이지를 불러오는 중" className="mp-card" />}
        {load.kind === 'error' && (
          <div className="mp-card">
            <StateView kind="error" title="정보를 불러오지 못했습니다" description="연결이 불안정합니다. 다시 시도해 주세요" action={<Button variant="secondary" fullWidth onClick={() => void refresh()}>다시 시도</Button>} />
          </div>
        )}
        {load.kind === 'ok' && (
          <>
            {/* 프로필 카드: 누르면 프로필 수정 시트(SCR-122). 1–10 점수 없음 */}
            {/* 접근성 이름 = 보이는 이름·역할·성별·급수 + 동작 '프로필 수정'(화살표만 보이는 동작을 숨김 글자로 알림, WCAG 2.5.3 보이는 라벨 포함) */}
            <button
              ref={editRef}
              type="button"
              aria-labelledby={['mp-name', roleLabel ? 'mp-role' : null, 'mp-meta', 'mp-edit'].filter(Boolean).join(' ')}
              className="mp-card mp-card-tint mp-press mp-profile"
              onClick={() => open('profile')}
            >
              <span className="mp-avatar" aria-hidden>
                <img src={SHUTTLE_URL} alt="" />
              </span>
              <span className="mp-profile-main">
                <span className="mp-name-row">
                  <strong id="mp-name" className="mp-name">{load.profile.name}</strong>
                  {roleLabel && (
                    <span id="mp-role" className="mp-role" data-testid="role-badge">
                      <Crown aria-hidden />
                      {roleLabel}
                    </span>
                  )}
                </span>
                <span id="mp-meta" className="mp-meta">
                  {load.profile.gender} · 급수 {load.profile.grade}
                </span>
              </span>
              <ChevronRight aria-hidden className="mp-chev" />
              <span id="mp-edit" className="sr-only">
                프로필 수정
              </span>
            </button>

            {/* 나의 활동(CMP-045 audience=self 자리): 참여 횟수 · 랭크 · 승률 */}
            <section className="mp-sec" aria-labelledby="mp-activity">
              <h2 id="mp-activity" className="mp-sec-h">
                <ChartColumn aria-hidden />
                나의 활동
              </h2>
              <div className="mp-card mp-stats" data-cmp="CMP-045" data-audience="self">
                <div className="mp-stat" data-testid="stat-matches">
                  <CalendarCheck aria-hidden className="mp-stat-icon" />
                  <span className="mp-stat-label">참여 횟수</span>
                  <span className="mp-stat-value">
                    {load.record.matchesPlayed}
                    <small>회</small>
                  </span>
                </div>
                <div className="mp-stat" data-testid="stat-rank">
                  <Trophy aria-hidden className="mp-stat-icon" data-tone="gold" />
                  <span className="mp-stat-label">랭크</span>
                  <span className="mp-stat-value">
                    {load.record.rank ? <span aria-label={`랭크 ${load.record.rank}`}>{load.record.rank}</span> : <span className="mp-stat-norank">랭크 없음</span>}
                    <button type="button" className="mp-help" aria-label="랭크 기준 보기" onClick={() => open('rank-help')}>
                      <CircleHelp aria-hidden />
                    </button>
                  </span>
                  {!load.record.rank && <span className="mp-stat-sub">랭크까지 {load.record.gamesToRank ?? RANK_MIN_GAMES}경기</span>}
                </div>
                <div className="mp-stat" data-testid="stat-rate">
                  <ChartColumn aria-hidden className="mp-stat-icon" />
                  <span className="mp-stat-label">승률</span>
                  <span className="mp-stat-value">
                    {load.record.rate === null ? (
                      '-'
                    ) : (
                      <>
                        {Math.round(load.record.rate * 100)}
                        <small>%</small>
                      </>
                    )}
                  </span>
                  <span className="mp-stat-sub">
                    {load.record.games}경기 {load.record.wins}승 {load.record.losses}패
                  </span>
                </div>
              </div>
            </section>

            {/* 나의 경기 기록: 청백전 탭(SCR-111) */}
            <section className="mp-sec" aria-labelledby="mp-records">
              <h2 id="mp-records" className="mp-sec-h">
                <ClipboardList aria-hidden />
                나의 경기 기록
              </h2>
              <Link to="/club-matches" className="mp-card mp-card-tint mp-press mp-link-card">
                <span className="mp-link-icon" aria-hidden>
                  <CalendarCheck />
                </span>
                <span className="mp-link-text">
                  <span className="mp-link-title">청백전 기록</span>
                  <span className="mp-link-desc">참여한 청백전과 경기 결과 보기</span>
                </span>
                <ChevronRight aria-hidden className="mp-chev" />
              </Link>
            </section>

            {/* 최근 참여한 청백전: 종료된 청백전 최대 3개, 본인 승·패, 누르면 상세(SCR-112) */}
            <section className="mp-sec" aria-labelledby="mp-recent">
              <h2 id="mp-recent" className="mp-sec-h">
                <Clock aria-hidden />
                최근 참여한 청백전
              </h2>
              <div className="mp-card">
                {load.record.recent.length === 0 ? (
                  <p className="mp-empty" data-cmp="CMP-027" data-variant="empty">
                    청백전 기록이 없습니다
                  </p>
                ) : (
                  <ul className="mp-recent">
                    {load.record.recent.map((m) => (
                      <li key={m.id}>
                        <Link to={`/club-matches/${m.id}`} className="mp-press mp-recent-row">
                          <span className="mp-recent-thumb" aria-hidden>
                            <img src={SHUTTLE_URL} alt="" />
                          </span>
                          <span className="mp-recent-text">
                            <span className="mp-recent-name">{m.name}</span>
                            <span className="mp-recent-date">{recentDateLabel(m.date)}</span>
                          </span>
                          <span className="mp-wl">
                            {m.wins}승 {m.losses}패
                          </span>
                          <ChevronRight aria-hidden className="mp-chev" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </>
        )}

        {/* 로그아웃: 항상 맨 아래(ST4에서도 표시), 확인 없이 */}
        <button type="button" data-cmp="CMP-030" onClick={() => void signOut()} disabled={leaving} aria-busy={leaving || undefined} className="mp-card mp-press mp-logout disabled:opacity-60">
          <LogOut aria-hidden />
          {leaving ? '로그아웃하는 중' : '로그아웃'}
        </button>
      </div>

      {sheet === 'rank-help' && (
        <Sheet open title="랭크 기준" onRequestClose={close} testId="rank-help-sheet">
          <div className="flex flex-col gap-3 pb-2 text-body text-ink">
            <p className="m-0">청백전을 {RANK_MIN_GAMES}경기 이상 하면 승률에 따라 랭크가 매겨집니다.</p>
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="font-bold">S</dt>
              <dd className="m-0">승률 70% 이상</dd>
              <dt className="font-bold">A</dt>
              <dd className="m-0">승률 55% 이상</dd>
              <dt className="font-bold">B</dt>
              <dd className="m-0">승률 40% 이상</dd>
              <dt className="font-bold">C</dt>
              <dd className="m-0">승률 40% 미만</dd>
            </dl>
            <p className="m-0 text-ink-muted">개인전·팀전 모든 청백전 경기의 승패가 반영됩니다(전체 누적).</p>
          </div>
        </Sheet>
      )}
      {sheet === 'profile' && load.kind === 'ok' && (
        <ProfileSheet
          profile={load.profile}
          onClose={close}
          onSaved={(profile) => {
            setLoad((l) => (l.kind === 'ok' ? { ...l, profile } : l))
            revalidator.revalidate() // 셸의 내 이름도 최신으로
          }}
        />
      )}
    </section>
  )
}
