import { CalendarCheck, ChartColumn, ChevronRight, CircleHelp, ClipboardList, Clock, Crown, LogOut, Trophy } from 'lucide-react'
import { AppNav } from '../components/smapsh/AppNav'
import { Screen, ScrollSafeArea } from '../components/smapsh/Layout'
import { me } from '../mock/data'
import { myActivity, myActivityNoRank } from '../mock/myPage'
import { previewHref } from '../previewLinks'
import '../mypage.css'

// SCR-121 마이페이지 — (CP-003) 기획 r17 FR-019·FLOW-007-S1·AC-167–169, UXD-054·057 개정, VD-087 카드형(사용자 시안)
// 순서: 히어로(로고·제목·셔틀콕 AST-046) → 프로필 카드(이름·역할 배지·성별·급수, 누르면 프로필 수정 SCR-122)
//   → 나의 활동(참여 횟수 · 랭크(?) · 승률 + 경기·승·패) → 나의 경기 기록(청백전 기록 → SCR-111) → 최근 참여한 청백전(→ SCR-112) → 로그아웃
// - 랭크·승률·경기·승·패는 기존 값 그대로(C-07·C-17, 별도 산정 없음). 참여 횟수·최근 목록은 종료된 청백전만(AC-167·168)
// - 역할 배지: 운영진·슈퍼 관리자만(AC-169). 회원은 배지 없음. 1–10 점수 없음(AC-017)
// - 시안의 '이번 달 참여'·'누적 경기' 칸, '활동 리포트' 카드, 예시 숫자·이름·날짜는 넣지 않음(CP-003 계약)
// 상태: ST1 기본(회원) / ST1-ADMIN 기본(운영진 배지) / ST3 청백전 기록 없음(AC-055) / ST7 랭크 없음(AC-046)
const BASE = import.meta.env.BASE_URL
const SHUTTLE = `${BASE}assets/AST-046.png`

export function Scr121({ stateId }: { stateId: string }) {
  const noRecord = stateId === 'SCR-121-ST3'
  const noRank = stateId === 'SCR-121-ST7'
  const admin = stateId === 'SCR-121-ST1-ADMIN'
  const r = noRecord ? { games: 0, wins: 0, losses: 0, winRate: null } : noRank ? me.noRank : me.record
  const act = noRecord ? { matchesPlayed: 0, recent: [] } : noRank ? myActivityNoRank : myActivity
  const toRank = noRecord ? 10 : me.noRank.toRank

  return (
    <Screen scr="SCR-121" st={stateId} platform="mobile">
      <div className="mp">
        <header className="mp-head">
          <div className="mp-logo" aria-label="SMAPSH">
            <img src={`${BASE}brand/smapsh-symbol.svg`} alt="" aria-hidden />
            <span aria-hidden>SMAPSH</span>
          </div>
        </header>

        <div className="mp-hero">
          <div className="mp-hero-light" aria-hidden />
          <img className="mp-shuttle" src={SHUTTLE} alt="" aria-hidden />
          <div className="mp-hero-text">
            <h1 className="mp-title">마이페이지</h1>
            <p className="mp-desc">나의 청백전 활동을 한눈에 확인하세요.</p>
          </div>
        </div>

        <main className="mp-body">
          {/* 프로필 카드: 누르면 프로필 수정 시트(SCR-122). 1–10 점수 없음 */}
          <a href={previewHref('SCR-122')} className="mp-card mp-card-tint mp-press mp-profile" aria-label={`프로필 수정: ${me.name}`} data-testid="profile-card">
            <span className="mp-avatar" aria-hidden>
              <img src={SHUTTLE} alt="" />
            </span>
            <span className="mp-profile-main">
              <span className="mp-name-row">
                <strong className="mp-name">{me.name}</strong>
                {admin && (
                  <span className="mp-role" data-testid="role-badge">
                    <Crown aria-hidden />
                    운영진
                  </span>
                )}
              </span>
              <span className="mp-meta">
                {me.gender} · 급수 {me.grade}
              </span>
            </span>
            <ChevronRight aria-hidden className="mp-chev" />
          </a>

          {/* 나의 활동: 참여 횟수 · 랭크 · 승률 */}
          <section className="mp-sec" aria-labelledby="mp-activity">
            <h2 id="mp-activity" className="mp-sec-h">
              <ChartColumn aria-hidden />
              나의 활동
            </h2>
            <div className="mp-card mp-stats" data-cmp="CMP-045" data-audience="self" data-testid="rank-card">
              <div className="mp-stat">
                <CalendarCheck aria-hidden className="mp-stat-icon" />
                <span className="mp-stat-label">참여 횟수</span>
                <span className="mp-stat-value">
                  {act.matchesPlayed}
                  <small>회</small>
                </span>
              </div>
              <div className="mp-stat">
                <Trophy aria-hidden className="mp-stat-icon" data-tone="gold" />
                <span className="mp-stat-label">랭크</span>
                {noRecord || noRank ? (
                  <>
                    <span className="mp-stat-value">
                      <span className="mp-stat-norank">랭크 없음</span>
                      <button type="button" className="mp-help" aria-label="랭크 기준 안내">
                        <CircleHelp aria-hidden />
                      </button>
                    </span>
                    <span className="mp-stat-sub">랭크까지 {toRank}경기</span>
                  </>
                ) : (
                  <span className="mp-stat-value">
                    <span aria-label={`랭크 ${me.rank.grade}`}>{me.rank.grade}</span>
                    <button type="button" className="mp-help" aria-label="랭크 기준 안내">
                      <CircleHelp aria-hidden />
                    </button>
                  </span>
                )}
              </div>
              <div className="mp-stat">
                <ChartColumn aria-hidden className="mp-stat-icon" />
                <span className="mp-stat-label">승률</span>
                <span className="mp-stat-value">{r.winRate === null ? '-' : <>{r.winRate}<small>%</small></>}</span>
                <span className="mp-stat-sub">
                  {r.games}경기 {r.wins}승 {r.losses}패
                </span>
              </div>
            </div>
          </section>

          {/* 나의 경기 기록: 청백전 탭(SCR-111)으로 */}
          <section className="mp-sec" aria-labelledby="mp-records">
            <h2 id="mp-records" className="mp-sec-h">
              <ClipboardList aria-hidden />
              나의 경기 기록
            </h2>
            <a href={previewHref('SCR-111')} className="mp-card mp-card-tint mp-press mp-link-card">
              <span className="mp-link-icon" aria-hidden>
                <CalendarCheck />
              </span>
              <span className="mp-link-text">
                <span className="mp-link-title">청백전 기록</span>
                <span className="mp-link-desc">참여한 청백전과 경기 결과 보기</span>
              </span>
              <ChevronRight aria-hidden className="mp-chev" />
            </a>
          </section>

          {/* 최근 참여한 청백전: 종료된 청백전 최대 3개, 본인 승·패, 누르면 상세(SCR-112) */}
          <section className="mp-sec" aria-labelledby="mp-recent">
            <h2 id="mp-recent" className="mp-sec-h">
              <Clock aria-hidden />
              최근 참여한 청백전
            </h2>
            <div className="mp-card">
              {act.recent.length === 0 ? (
                <p className="mp-empty" data-cmp="CMP-027" data-variant="empty">
                  청백전 기록이 없습니다
                </p>
              ) : (
                <ul className="mp-recent">
                  {act.recent.map((m) => (
                    <li key={m.id}>
                      <a href={previewHref('SCR-112')} className="mp-press mp-recent-row">
                        <span className="mp-recent-thumb" aria-hidden>
                          <img src={SHUTTLE} alt="" />
                        </span>
                        <span className="mp-recent-text">
                          <span className="mp-recent-name">{m.name}</span>
                          <span className="mp-recent-date">{m.date}</span>
                        </span>
                        <span className="mp-wl">
                          {m.wins}승 {m.losses}패
                        </span>
                        <ChevronRight aria-hidden className="mp-chev" />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <button type="button" className="mp-card mp-press mp-logout" data-cmp="CMP-030">
            <LogOut aria-hidden />
            로그아웃
          </button>
          <ScrollSafeArea withBar={false} />
        </main>
      </div>
      <AppNav active="my" role={admin ? 'admin' : 'member'} />
    </Screen>
  )
}
