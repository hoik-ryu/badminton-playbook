import { ArrowRight, ChevronRight, ClipboardList, Shield, ShieldCheck, Swords, UserCheck, Users } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useRouteLoaderData } from 'react-router'

import { Badge } from '../components/Badge'
import { PageHeader } from '../components/PageHeader'
import { getPendingApprovalCount } from '../features/approval/api'
import type { ShellData } from '../routes/guards'
import '../styles/ops.css'

// SCR-201 운영 홈(/ops). US-002·003·004, FLOW-001-S4, AC-003, AC-011, UXD-001·015·066
// (CP-006) 마이페이지와 같은 표현으로 개편: 공통 헤더 '운영' → 오늘 운동 민트 히어로(셔틀콕 기존 자산 + '오늘 운동 관리')
//   → '경기 및 명단 관리'(명단·청백전 관리 2열 카드) → '회원 및 권한 관리'(회원 인증·역할 관리 세로 메뉴).
//   역할 관리는 슈퍼 관리자만(운영진에게는 메뉴 없음, URL·API도 막힘). 이동 경로·인증 대기 배지는 기존 그대로, 새 정보 없음.
// - ST1 기본 / ST2 로딩(메뉴는 바로, 배지 자리만 로딩) / ST4 오류(배지만 숨김) / ST5 회원 → SCR-004(가드)
type BadgeState = { kind: 'loading' } | { kind: 'ok'; count: number } | { kind: 'error' }

const SHUTTLE_URL = `${import.meta.env.BASE_URL}assets/AST-046.png`

function GridCard({ to, icon, title, desc }: { to: string; icon: ReactNode; title: string; desc: string }) {
  return (
    <li>
      <Link to={to} className="ops-press tab-card ops-grid-card">
        <span className="ops-tile" aria-hidden>
          {icon}
        </span>
        <span className="ops-grid-head">
          <span className="ops-title">{title}</span>
          <ChevronRight aria-hidden className="ops-chev" />
        </span>
        <span className="ops-desc">{desc}</span>
      </Link>
    </li>
  )
}

function RowItem({ to, icon, title, desc, badge, ariaLabel }: { to: string; icon: ReactNode; title: string; desc: string; badge?: ReactNode; ariaLabel?: string }) {
  return (
    <li>
      <Link to={to} className="ops-press ops-row" aria-label={ariaLabel}>
        <span className="ops-tile" aria-hidden>
          {icon}
        </span>
        <span className="ops-row-text">
          <span className="ops-title">
            {title}
            {badge}
          </span>
          <span className="ops-desc">{desc}</span>
        </span>
        <ChevronRight aria-hidden className="ops-chev" />
      </Link>
    </li>
  )
}

export function OpsHomePage() {
  const { me } = useRouteLoaderData('ops') as ShellData
  const [pending, setPending] = useState<BadgeState>({ kind: 'loading' })

  useEffect(() => {
    let alive = true
    getPendingApprovalCount().then(
      (count) => alive && setPending({ kind: 'ok', count }),
      () => alive && setPending({ kind: 'error' }),
    )
    return () => {
      alive = false
    }
  }, [])

  const approvalBadge =
    pending.kind === 'loading' ? (
      <span aria-hidden data-testid="badge-loading" className="h-6 w-8 animate-pulse rounded-sm bg-surface motion-reduce:animate-none" />
    ) : pending.kind === 'ok' && pending.count > 0 ? (
      <Badge tone="warning" shape="count" aria-hidden>
        {pending.count}
      </Badge>
    ) : null

  return (
    <section data-scr="SCR-201" data-st={pending.kind === 'loading' ? 'SCR-201-ST2' : pending.kind === 'error' ? 'SCR-201-ST4' : 'SCR-201-ST1'} className="ops flex w-full max-w-[600px] flex-1 flex-col">
      <PageHeader title="운영" />
      <div className="ops-body tab-body">
        {/* 오늘 운동: 강조형 민트 히어로 */}
        <section className="tab-banner ops-hero" aria-labelledby="ops-today">
          <div className="ops-hero-top">
            <div className="ops-hero-text">
              <h2 id="ops-today" className="ops-hero-title">
                오늘 운동
              </h2>
              <p className="ops-hero-desc">오늘의 경기를 만들고 진행하세요.</p>
            </div>
            <span className="ops-hero-art" aria-hidden>
              <img src={SHUTTLE_URL} alt="" data-asset="AST-046" onError={(e) => (e.currentTarget.hidden = true)} />
            </span>
          </div>
          <Link to="/ops/session" className="ops-press ops-hero-cta">
            오늘 운동 관리
            <ArrowRight aria-hidden />
          </Link>
        </section>

        <section className="ops-sec" aria-labelledby="ops-games">
          <h2 id="ops-games" className="ops-sec-h">
            <ClipboardList aria-hidden />
            경기 및 명단 관리
          </h2>
          <ul className="ops-grid" aria-label="경기 및 명단 관리">
            <GridCard to="/ops/roster" icon={<Users />} title="명단" desc="회원 및 게스트" />
            <GridCard to="/club-matches" icon={<Swords />} title="청백전 관리" desc="청백전 운영" />
          </ul>
        </section>

        <section className="ops-sec" aria-labelledby="ops-members">
          <h2 id="ops-members" className="ops-sec-h">
            <ShieldCheck aria-hidden />
            회원 및 권한 관리
          </h2>
          <div className="tab-card">
            <ul className="ops-list" aria-label="회원 및 권한 관리">
              <RowItem
                to="/ops/approvals"
                icon={<UserCheck />}
                title="회원 인증"
                desc="회원 인증 및 승인 관리"
                badge={approvalBadge}
                ariaLabel={pending.kind === 'ok' && pending.count > 0 ? `회원 인증, 대기 ${pending.count}건` : undefined}
              />
              {me.role === 'superAdmin' && <RowItem to="/ops/roles" icon={<Shield />} title="역할 관리" desc="운영진 지정 및 해제" />}
            </ul>
          </div>
        </section>
      </div>
    </section>
  )
}
