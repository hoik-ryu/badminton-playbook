import { CalendarCheck, ChartColumn, ChevronRight, ClipboardList, Clock, Crown, LogOut, Swords, Trophy } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useRevalidator, useRouteLoaderData } from 'react-router'

import { Button } from '../components/Button'
import { NoticeBox } from '../components/NoticeBox'
import { PageHeader } from '../components/PageHeader'
import { useSheetRoute } from '../components/sheetHooks'
import { StateView } from '../components/StateView'
import { logout } from '../features/auth/api'
import type { Role } from '../features/auth/types'
import { ActivityStat } from '../features/me/ActivityStat'
import { getMyProfile, getMyRecord, type MyRecord, type Profile } from '../features/me/api'
import { ProfileSheet } from '../features/me/ProfileSheet'
import { RANK_MIN_GAMES } from '../features/me/rank'
import type { ShellData } from '../routes/guards'
import '../styles/mypage.css'

// SCR-121 마이페이지(/me). US-019·016·025, FLOW-007-S1·S1a, AC-005·017·045·046·053·055·067, UXD-054·056·057
// (CP-003) 카드형 개편 — 기획 r17 AC-167·168·169, VD-087, 승인 Preview(design-preview/src/screens/SCR-121.tsx)와 같은 구성
// (CP-004) 디자인 일관성 — 흰 공통 헤더(PageHeader), 민트 히어로 = 프로필 카드, 상세와 같은 카드 면, 최근 청백전 경기 아이콘, 로그아웃 위험 글자 한 줄
// - 순서: 히어로(로고·'마이페이지'·셔틀콕 AST-046) → 프로필 카드(이름·역할 배지·성별·급수, 누르면 프로필 수정 SCR-122 시트)
//   → 나의 활동(참여 횟수 · 랭크와 '?' · 승률 + 경기·승·패) → 나의 경기 기록('청백전 기록' → SCR-111) → 최근 참여한 청백전(→ SCR-112) → 로그아웃
// - 랭크·승률·경기·승·패는 서버 값 그대로(C-07·C-17, 별도 산정 없음). 참여 횟수·최근 목록은 종료된 청백전의 회원 참가만(AC-167·168)
// - 역할 배지: 운영진 '운영진', 슈퍼 관리자 '슈퍼 관리자'(AC-169). 1–10 점수·튜토리얼 권장 여부 없음(AC-017·066)
// - ST2 로딩 스켈레톤 / ST3 기록 없음 "청백전 기록이 없습니다" + '미달성'(남은 경기는 랭크 팝오버) / ST4 블록 오류 + 다시 시도(로그아웃은 항상) / ST7 랭크 없음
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
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null) // (CP-005) 불러오지 못한 사진 → 셔틀콕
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
      {/* (CP-004) 다른 탭 화면과 같은 흰 공통 헤더(CMP-026), 제목 왼쪽 */}
      <PageHeader title="마이페이지" />

      <div className="mp-body tab-body">
        {logoutFailed && (
          <div className="mb-3">
            <NoticeBox tone="danger">로그아웃하지 못했습니다. 잠시 후 다시 시도해 주세요</NoticeBox>
          </div>
        )}
        {load.kind === 'loading' && <StateView kind="loading" rows={4} label="마이페이지를 불러오는 중" className="tab-card mp-card" />}
        {load.kind === 'error' && (
          <div className="tab-card mp-card">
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
              className="tab-banner mp-hero-card mp-press mp-profile"
              onClick={() => open('profile')}
            >
              <span className="mp-avatar" aria-hidden data-photo={load.profile.avatarUrl && load.profile.avatarUrl !== failedPhoto ? 'true' : 'false'}>
                {load.profile.avatarUrl && load.profile.avatarUrl !== failedPhoto ? (
                  <img className="mp-avatar-photo" src={load.profile.avatarUrl} alt="" onError={() => setFailedPhoto(load.profile.avatarUrl ?? null)} />
                ) : (
                  <img src={SHUTTLE_URL} alt="" />
                )}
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

            {/* (CP-006, AC-181) 미인증 회원: 인증 상태와 경기 참여 제한 안내(인증 회원에게는 없음) */}
            {data && (data.me.status === 'pending' || data.me.status === 'rejected') && (
              <div className="mt-3" data-testid="verification-notice" data-status={data.me.status}>
                <NoticeBox tone={data.me.status === 'rejected' ? 'warning' : 'info'}>
                  <strong className="font-bold">{data.me.status === 'rejected' ? '회원 인증 거절' : '회원 인증 대기'}</strong>
                  {' · '}경기 참여는 회원 인증 후 할 수 있습니다
                </NoticeBox>
              </div>
            )}

            {/* 나의 활동(CMP-045 audience=self 자리): 참여 횟수 · 랭크 · 승률 */}
            <section className="mp-sec" aria-labelledby="mp-activity">
              <h2 id="mp-activity" className="mp-sec-h">
                <ChartColumn aria-hidden />
                나의 활동
              </h2>
              <div className="tab-card mp-card mp-stats" data-cmp="CMP-045" data-audience="self">
                {/* (CP-005) 칸마다 아이콘·항목명·핵심 수치 3줄, 보조 정보는 칸을 눌러(PC는 올리거나 포커스) 팝오버로. 랭크 기준 도움말도 랭크 칸에 통합 */}
                <ActivityStat
                  testId="stat-matches"
                  icon={<CalendarCheck aria-hidden className="mp-stat-icon" />}
                  label="참여 횟수"
                  value={
                    <>
                      {load.record.matchesPlayed}
                      <small>회</small>
                    </>
                  }
                  title="참여 횟수"
                >
                  <p className="m-0">종료된 청백전 중 회원으로 참가한 청백전 수입니다.</p>
                  <p className="m-0 mt-1 text-caption text-ink-muted">준비 중·진행 중인 청백전과 게스트 참가는 세지 않습니다.</p>
                </ActivityStat>
                <ActivityStat
                  testId="stat-rank"
                  icon={<Trophy aria-hidden className="mp-stat-icon" data-tone="gold" />}
                  label="랭크"
                  value={load.record.rank ? <span aria-label={`랭크 ${load.record.rank}`}>{load.record.rank}</span> : <span className="mp-stat-norank">미달성</span>}
                  title="랭크 기준"
                >
                  {!load.record.rank && <p className="m-0 mb-1 font-bold text-ink-accent">{load.record.gamesToRank ?? RANK_MIN_GAMES}경기 남음</p>}
                  <p className="m-0">청백전을 {RANK_MIN_GAMES}경기 이상 하면 승률에 따라 랭크가 매겨집니다.</p>
                  <dl className="m-0 mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-caption">
                    <dt className="font-bold">S</dt>
                    <dd className="m-0">승률 70% 이상</dd>
                    <dt className="font-bold">A</dt>
                    <dd className="m-0">승률 55% 이상</dd>
                    <dt className="font-bold">B</dt>
                    <dd className="m-0">승률 40% 이상</dd>
                    <dt className="font-bold">C</dt>
                    <dd className="m-0">승률 40% 미만</dd>
                  </dl>
                  <p className="m-0 mt-1 text-caption text-ink-muted">개인전·팀전 모든 청백전 경기의 승패가 반영됩니다(전체 누적).</p>
                </ActivityStat>
                <ActivityStat
                  testId="stat-rate"
                  icon={<ChartColumn aria-hidden className="mp-stat-icon" />}
                  label="승률"
                  value={
                    load.record.rate === null ? (
                      '-'
                    ) : (
                      <>
                        {Math.round(load.record.rate * 100)}
                        <small>%</small>
                      </>
                    )
                  }
                  title="전체 전적"
                >
                  {load.record.games === 0 ? (
                    <p className="m-0">아직 기록된 경기가 없습니다.</p>
                  ) : (
                    <p className="m-0 tabular-nums">
                      {load.record.games}경기 · {load.record.wins}승 · {load.record.losses}패
                    </p>
                  )}
                </ActivityStat>
              </div>
            </section>

            {/* 나의 경기 기록: 청백전 탭(SCR-111) */}
            <section className="mp-sec" aria-labelledby="mp-records">
              <h2 id="mp-records" className="mp-sec-h">
                <ClipboardList aria-hidden />
                나의 경기 기록
              </h2>
              <Link to="/club-matches" className="tab-card mp-card mp-press mp-link-card">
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
              <div className="tab-card mp-card">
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
                            <Swords />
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
        <button type="button" data-cmp="CMP-030" onClick={() => void signOut()} disabled={leaving} aria-busy={leaving || undefined} className="mp-press mp-logout disabled:opacity-60">
          <LogOut aria-hidden />
          {leaving ? '로그아웃하는 중' : '로그아웃'}
        </button>
      </div>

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
