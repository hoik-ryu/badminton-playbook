import { TriangleAlert, UserCheck } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRevalidator } from 'react-router'

import { Avatar } from '../components/Avatar'
import { Badge } from '../components/Badge'
import { Button } from '../components/Button'
import { Checkbox } from '../components/Checkbox'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { NoticeBox } from '../components/NoticeBox'
import { PageHeader } from '../components/PageHeader'
import { StateView } from '../components/StateView'
import { useToast } from '../components/toastContext'
import { ALREADY_PROCESSED, approve, approveMany, listApplicants, reject, type Applicant } from '../features/approval/api'
import { isApiError } from '../lib/api'

// SCR-231 회원 인증(/ops/approvals). US-003, FLOW-001-S2·S3·S3a, AC-006, AC-007, UXD-012·014·015
// (CP-006, C-40) 대상: 인증 대기 → 인증 거절(거절 회원도 '인증' 가능, '인증 거절'은 대기 회원만), 행에 대상자 사진(AC-182)·상태 배지.
// (CP-008, VD-089) 명단·역할 관리와 같은 카드 안 목록 표현. 기능·권한·문구는 그대로
// - '인증' 바로 인증 + 토스트 / 체크 후 '선택한 n명 인증'(확인 창 없음, UXD-012) / '인증 거절'은 한 명씩 확인 창(AC-007)
// - ST1 기본 / ST2 행 스켈레톤 / ST3 "인증을 기다리는 회원이 없습니다" / ST4 블록 오류·처리 실패 안내('이미 처리된 신청입니다' 후 새로고침) / ST5 회원 → SCR-004(가드)
// - 반응형: 모바일·PC 같은 한 열(600px), 선택이 있으면 하단 고정 버튼(하단 탭 위)
type Load = { kind: 'loading' } | { kind: 'error' } | { kind: 'ok'; items: Applicant[] }

const monthDay = (iso: string) => {
  const parts = new Intl.DateTimeFormat('ko-KR', { month: '2-digit', day: '2-digit', timeZone: 'Asia/Seoul' }).formatToParts(new Date(iso))
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('month')}/${get('day')}`
}

export function ApprovalsPage() {
  const toast = useToast()
  const revalidator = useRevalidator()
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null) // 처리 중인 행 id 또는 'bulk'
  const [notice, setNotice] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<Applicant | null>(null)

  const refresh = useCallback(async () => {
    try {
      const items = await listApplicants()
      setLoad({ kind: 'ok', items })
      setSelected((prev) => new Set([...prev].filter((id) => items.some((a) => a.id === id))))
    } catch {
      setLoad({ kind: 'error' })
    }
    revalidator.revalidate() // 운영 탭 배지 갱신
    // eslint-disable-next-line react-hooks/exhaustive-deps -- revalidator 객체는 렌더마다 바뀜
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const items = useMemo(() => (load.kind === 'ok' ? load.items : []), [load])
  const allChecked = items.length > 0 && selected.size === items.length
  const toggleAll = (on: boolean) => setSelected(on ? new Set(items.map((a) => a.id)) : new Set())
  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const run = async (key: string, work: () => Promise<void>) => {
    setBusy(key)
    setNotice(null)
    try {
      await work()
    } catch (e) {
      setNotice(isApiError(e) && e.code === ALREADY_PROCESSED ? '이미 처리된 신청입니다' : '처리하지 못했습니다. 잠시 후 다시 시도해 주세요')
    } finally {
      setBusy(null)
      await refresh()
    }
  }

  const onApprove = (a: Applicant) =>
    run(a.id, async () => {
      await approve(a.id)
      toast(`${a.name} 님을 인증했습니다`)
    })

  const onBulk = () => {
    const ids = [...selected]
    return run('bulk', async () => {
      const n = await approveMany(ids)
      toast(`${n}명을 인증했습니다`)
    })
  }

  const onReject = async () => {
    const a = rejecting
    if (!a) return
    await run(a.id, async () => {
      await reject(a.id)
      toast(`${a.name} 님의 회원 인증을 거절했습니다`)
    })
  }

  const st = load.kind === 'loading' ? 'SCR-231-ST2' : load.kind === 'error' || notice ? 'SCR-231-ST4' : items.length === 0 ? 'SCR-231-ST3' : 'SCR-231-ST1'
  const bulkLabel = `선택한 ${selected.size}명 인증`
  const waiting = items.filter((a) => a.status === 'pending').length

  // (CP-008, VD-089) 명단·역할 관리와 같은 카드 안 목록: 섹션 제목(민트 아이콘·건수) → 카드(전체 선택 + 행).
  // 행 = 선택 · 아바타(사진 없으면 셔틀콕) · 이름 + '성별 · 급수 · 지인' + 가입일 · 오른쪽 상태 배지(조작 아님), 조작 버튼은 행 아래 줄에 따로
  return (
    <section data-scr="SCR-231" data-st={st} className="flex flex-1 flex-col">
      <PageHeader title="회원 인증" leading="back" backTo="/ops" badge={load.kind === 'ok' && waiting > 0 ? <Badge tone="warning" shape="count" aria-label={`대기 ${waiting}건`}>{waiting}</Badge> : undefined} />
      <div className="tab-body tab-sections">
        {notice && <NoticeBox tone="danger">{notice}</NoticeBox>}
        {load.kind === 'loading' && <StateView kind="loading" rows={4} label="회원 인증 목록을 불러오는 중" className="p-0" />}
        {load.kind === 'error' && (
          <StateView
            kind="error"
            title="회원 인증 목록을 불러오지 못했습니다"
            description="네트워크 상태를 확인하고 다시 시도해 주세요"
            action={
              <Button variant="secondary" fullWidth onClick={() => { setLoad({ kind: 'loading' }); void refresh() }}>
                다시 시도
              </Button>
            }
          />
        )}
        {load.kind === 'ok' && items.length === 0 && <StateView kind="empty" title="인증을 기다리는 회원이 없습니다" />}
        {load.kind === 'ok' && items.length > 0 && (
          <section aria-labelledby="approvals-head">
            <h2 id="approvals-head" className="tab-sec-head">
              <UserCheck aria-hidden />
              인증 대상 <span className="tab-sec-count">{items.length}명</span>
            </h2>
            <div className="tab-card">
              <div className="ap-select-all">
                <Checkbox checked={allChecked} indeterminate={selected.size > 0 && !allChecked} onChange={toggleAll} label="전체 선택" />
              </div>
              <ul aria-label="회원 인증 대상" className="tab-list">
                {items.map((a) => (
                  <li key={a.id} data-applicant={a.id} className="ap-item">
                    <div className="tab-row">
                      <Checkbox checked={selected.has(a.id)} onChange={(on) => toggle(a.id, on)} label={<span className="sr-only">{a.name} 선택</span>} />
                      <Avatar name={a.name} src={a.avatarUrl} size="md" />
                      <span className="tab-row-main">
                        <span className="tab-row-title text-ink">{a.name}</span>
                        <span className="tab-row-meta">{[a.gender, a.grade, a.referrer && `지인: ${a.referrer}`].filter(Boolean).join(' · ')}</span>
                        <span className="tab-row-meta tabular-nums">{monthDay(a.appliedAt)} 가입</span>
                      </span>
                      {a.status === 'rejected' ? <Badge tone="danger">인증 거절됨</Badge> : <Badge tone="warning">인증 대기</Badge>}
                    </div>
                    {a.duplicateName && (
                      <p className="ap-warning">
                        <TriangleAlert aria-hidden />
                        명단에 같은 이름이 있습니다
                      </p>
                    )}
                    <div className="ap-actions">
                      {a.status === 'pending' && (
                        <Button variant="secondary" size="md" disabled={busy !== null} onClick={() => setRejecting(a)}>
                          인증 거절
                        </Button>
                      )}
                      <Button size="md" loading={busy === a.id} disabled={busy !== null && busy !== a.id} onClick={() => void onApprove(a)}>
                        인증
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}
      </div>
      {/* 선택이 있을 때 하단 고정(하단 탭 위) */}
      {load.kind === 'ok' && selected.size > 0 && (
        <>
          <div aria-hidden className="h-20" />
          <div className="app-fixed-bar bottom-[calc(56px+env(safe-area-inset-bottom,0px))] z-20 bg-page px-4 py-3 shadow-sheet">
            <Button fullWidth loading={busy === 'bulk'} onClick={() => void onBulk()}>
              {bulkLabel}
            </Button>
          </div>
        </>
      )}
      <ConfirmDialog
        open={rejecting !== null}
        onOpenChange={(open) => !open && setRejecting(null)}
        title={rejecting ? `${rejecting.name} 님의 회원 인증을 거절할까요?` : ''}
        description="거절해도 서비스는 계속 쓸 수 있고, 경기 참여만 제한됩니다. 나중에 다시 인증할 수 있습니다"
        tone="danger"
        confirmLabel="인증 거절"
        onConfirm={onReject}
      />
    </section>
  )
}
