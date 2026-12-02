import { FlaskConical, Play as PlayIcon, Search, Snail } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useBlocker, useNavigate } from 'react-router'

import { Button } from '../../../components/Button'
import { ConfirmDialog } from '../../../components/ConfirmDialog'
import { judgeTutorialSituation, type Judgement, type PublicProblem, type TutorialStage, type Verdict } from '../api'
import { StadiumCourt, type CourtMetrics, type CourtMode, type Mark } from '../court/StadiumCourt'
import { finalStateOf, sampleAt, type Plan } from '../scenario/engine'
import type { Doc, Problem, State } from '../scenario/types'
import { judgeReason, judgeTitle, record, RECOVERY_TEXT, recoveryOf, scoreOf, wrongOf, type Recovery, type RunLedger } from './logic'
import { Chip, Cta, Judge, Outline, Question, Steps, TopBar } from './parts'
import { choicePlan, colsOf, correctPlan, courtView, formationRings, localJudge, prePlan } from './scenarioPlay'

// (CP-009, AC-185·187) SCR-102 시나리오 형식 플레이 — 편집기와 같은 공통 엔진으로 실제 원근 경기장(StadiumCourt)에 재생.
// 흐름: ST13 시나리오 재생(초기 배치 → 타구·이동을 데이터 순서대로, 질문 시점에 그 자리에서 멈춤) → ST1 칸 선택 →
//   서버 판정(일반) 또는 기기 안 판정(테스트 모드) → 고른 칸으로 이동 → ST7–ST9 판정·피드백(대응·권장 대형 점선 원) →
//   ST14 후속 이동·대표 최종 대형 재생 → 다음 문제(연속 문제는 이 상태에서 순간이동 없이 시작).
// 점수는 서버의 firstVerdict·points만 누적(일반). 테스트 모드(ST15)는 회차·진행 기록을 만들지 않음(AC-187).
type Phase = 'pre' | 'choose' | 'moving' | 'judged' | 'replay' | 'wrap' | 'judgeError' | 'done'
export type ScenarioSource = { kind: 'run'; runId: string; problems: PublicProblem[] } | { kind: 'test'; problems: Problem[]; from: number }
type Seg = { id: number; plan: Plan; from: number; to: number; speed: number; then: Phase | null }

const reduce = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** 구간 재생 시계: from → to 를 실제 시간(배속)으로 진행하고 끝나면 onEnd. 움직임 줄이기면 바로 끝 */
function useClock(seg: Seg | null, onEnd: (s: Seg) => void) {
  const [t, setT] = useState(seg?.from ?? 0)
  const end = useRef(onEnd)
  end.current = onEnd
  useEffect(() => {
    if (!seg) return
    if (reduce() || seg.to <= seg.from) {
      setT(seg.to)
      end.current(seg)
      return
    }
    setT(seg.from)
    const t0 = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const v = Math.min(seg.to, seg.from + (now - t0) * seg.speed)
      setT(v)
      if (v < seg.to) raf = requestAnimationFrame(tick)
      else end.current(seg)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [seg?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  return t
}

const fullDoc = (problems: Problem[]): Doc => ({ schemaVersion: 1, meta: { title: '', updatedAt: '' }, courses: [], stages: [], scenarios: [], problems: Object.fromEntries(problems.map((p) => [p.id, p])) })

export function ScenarioGame({ stage, source, onRestart }: { stage: TutorialStage; source: ScenarioSource; onRestart: () => void }) {
  const navigate = useNavigate()
  const test = source.kind === 'test'
  const problems: PublicProblem[] = source.problems
  const total = problems.length
  const startIndex = test ? Math.min(Math.max(source.from, 1), total) - 1 : 0

  // 첫 문제의 시작 상태: 독립이면 초기 배치, (테스트 모드에서 중간 연속 문제부터면) 앞 문제의 대표 최종 대형
  const firstStart = useMemo<State | null>(() => {
    const p = problems[startIndex]
    if (!p) return null
    if (p.link.mode !== 'continued') return p.initial
    if (source.kind === 'test' && p.link.prevId) return finalStateOf(fullDoc(source.problems), p.link.prevId)
    return null
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const [i, setI] = useState(startIndex)
  const [start, setStart] = useState<State | null>(firstStart)
  const [phase, setPhase] = useState<Phase>('pre')
  const [seg, setSeg] = useState<Seg | null>(null)
  const [picked, setPicked] = useState<number | undefined>()
  const [judgement, setJudgement] = useState<Judgement | null>(null)
  const [choice, setChoice] = useState<Plan | null>(null)
  const [ledger, setLedger] = useState<RunLedger>({})
  const [judgeError, setJudgeError] = useState<Recovery | null>(null)
  const [retry, setRetry] = useState(false)
  const [slow, setSlow] = useState(false)
  const [askExit, setAskExit] = useState(false)
  const [metrics, setMetrics] = useState<CourtMetrics | null>(null)
  const inFlight = useRef(false)
  const leaving = useRef(false)
  const segNo = useRef(0)
  const pub = problems[i]!
  const no = i + 1
  const confirmMode = !!metrics && (metrics.minCellW < 44 || metrics.minCellH < 44)

  const pre = useMemo(() => (start ? prePlan(pub, start) : null), [pub, start])
  const ask = pre ? (pre.askTime ?? pre.preEnd) : 0
  const play = (plan: Plan, from: number, to: number, then: Phase | null, speed = 1) => setSeg({ id: ++segNo.current, plan, from, to, speed, then })

  // ST13: 문제 시작(또는 다시 도전) → 질문 시점까지 재생
  useEffect(() => {
    if (phase !== 'pre' || !pre) return
    play(pre, 0, ask, 'choose')
  }, [phase, pre]) // eslint-disable-line react-hooks/exhaustive-deps

  const t = useClock(seg, (s) => {
    if (s.then === 'done') return finish()
    if (s.then === null) return
    if (s.then === 'pre') return advance()
    setPhase(s.then)
  })

  // 나가기 확인(뒤로 가기 포함). 결과 화면으로 갈 때는 막지 않음
  const blocker = useBlocker(({ currentLocation, nextLocation }) => !leaving.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (leaving.current) return
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  const judgeOnce = async (zone: number): Promise<Judgement> => {
    if (source.kind === 'test') {
      const full = source.problems[i]!
      const j = localJudge(full, no, zone, ledger[no]?.firstVerdict as Verdict | undefined, Object.keys(ledger).length + (ledger[no] ? 0 : 1))
      return j
    }
    return judgeTutorialSituation(source.runId, no, zone)
  }

  // 확정 → 판정(한 번에 하나만) → 고른 칸으로 이동 재생 → 판정 표시
  const confirm = async (zone: number) => {
    if (inFlight.current || !start) return
    inFlight.current = true
    setPicked(zone)
    setJudgeError(null)
    setPhase('moving')
    try {
      const j = await judgeOnce(zone)
      const plan = j.scenario ? choicePlan(pub, start, j.scenario) : null
      setJudgement(j)
      setLedger((l) => record(l, j))
      setChoice(plan)
      if (plan) play(plan, ask, plan.tFeedback ?? ask, 'judged')
      else setPhase('judged')
    } catch (e) {
      setJudgeError(recoveryOf(e))
      setPhase('judgeError')
    } finally {
      inFlight.current = false
    }
  }
  const onCell = (zone: number) => {
    if (inFlight.current) return
    setPicked(zone)
    if (!confirmMode) window.setTimeout(() => void confirm(zone), reduce() ? 0 : 120)
  }
  const skip = () => {
    if (phase === 'pre' && pre) play(pre, ask, ask, 'choose')
  }
  const reset = () => {
    setPicked(undefined)
    setJudgement(null)
    setJudgeError(null)
    setChoice(null)
    setSlow(false)
  }
  const doRetry = () => {
    setRetry(true)
    reset()
    setPhase('pre')
    if (pre) play(pre, 0, ask, 'choose')
  }
  // ST14: 후속 이동·대표 최종 대형까지 재생한 뒤 다음 문제(마지막이면 결과)
  const goNext = () => {
    if (choice) {
      setPhase('wrap')
      play(choice, choice.tFeedback ?? ask, choice.end, i === total - 1 ? 'done' : 'pre')
    } else if (i === total - 1) finish()
    else advance()
  }
  const advance = () => {
    const nx = problems[i + 1]
    if (!nx) return finish()
    const carried = choice?.finalState ?? null
    setStart(nx.link.mode === 'continued' ? carried : nx.initial)
    setI(i + 1)
    setRetry(false)
    reset()
    setPhase('pre')
  }
  const finish = () => {
    if (source.kind === 'test') {
      setPhase('done')
      return
    }
    leaving.current = true
    const run = { runId: source.runId, stageId: stage.id, score: scoreOf(ledger), total, wrong: wrongOf(ledger) }
    navigate(`/tutorial/stages/${stage.id}/result?run=${encodeURIComponent(source.runId)}`, { replace: true, state: { run } })
  }
  const showCorrect = () => {
    if (!judgement || !start) return
    const plan = correctPlan(pub, start, judgement)
    setPhase('replay')
    if (plan) play(plan, ask, plan.tFeedback ?? ask, null, slow ? 0.5 : 1)
  }
  const replayAgain = (s: boolean) => {
    setSlow(s)
    if (!judgement || !start) return
    const plan = correctPlan(pub, start, judgement)
    if (plan) play(plan, ask, plan.tFeedback ?? ask, null, s ? 0.5 : 1)
  }

  const j = judgement
  const rv = j?.scenario
  const view = seg ? courtView(sampleAt(seg.plan.tracks, seg.plan.start, t)) : start ? courtView(sampleAt(pre?.tracks ?? { me: [], partner: [], oppA: [], oppB: [], shuttle: [] }, start, 0)) : null
  const judged = (phase === 'judged' || phase === 'replay' || phase === 'wrap') && !!j
  const marks: Mark[] = []
  if (phase === 'judgeError' && picked) marks.push({ cell: picked, kind: 'selectWait' })
  if (judged && j) {
    for (const z of rv?.correct ?? [j.answer]) marks.push({ cell: z, kind: 'ok' })
    if (picked && j.verdict !== 'correct' && phase === 'judged') marks.push({ cell: picked, kind: j.verdict === 'allow' ? 'allow' : 'bad', mine: true })
  }
  const mode: CourtMode = phase === 'pre' ? 'playing' : phase === 'choose' ? 'choose' : phase === 'replay' ? 'replay' : 'result'
  const rings = phase === 'judged' || phase === 'wrap' ? formationRings(rv?.formation) : undefined
  const score = scoreOf(ledger)
  const nextLabel = i === total - 1 ? (test ? '테스트 끝내기' : '결과 보기') : '다음 상황'

  const st =
    phase === 'pre'
      ? 'SCR-102-ST13'
      : phase === 'judged' && j
        ? j.verdict === 'correct'
          ? 'SCR-102-ST7'
          : j.verdict === 'allow'
            ? 'SCR-102-ST8'
            : 'SCR-102-ST9'
        : phase === 'replay'
          ? 'SCR-102-ST10'
          : phase === 'wrap'
            ? 'SCR-102-ST14'
            : phase === 'judgeError'
              ? 'SCR-102-ST4'
              : confirmMode && picked && phase === 'choose'
                ? 'SCR-102-ST12'
                : 'SCR-102-ST1'

  let foot: ReactNode = null
  if (phase === 'pre') {
    foot = (
      <div role="status" className="grid gap-2 pt-1">
        <p className="m-0 text-body font-bold">상황을 보는 중…</p>
        <p className="m-0 text-caption text-ink-muted">코트를 누르면 질문으로 바로 넘어가요</p>
      </div>
    )
  } else if (phase === 'choose') {
    foot =
      confirmMode && picked ? (
        <>
          <Question text={`${picked}번 칸을 골랐어요. 다른 칸을 누르면 바뀌어요`} />
          <div className="flex">
            <Cta onClick={() => void confirm(picked)}>이 칸으로 이동</Cta>
          </div>
        </>
      ) : (
        <Question text={pub.prompt} hint={pub.hint || undefined} />
      )
  } else if (phase === 'moving') {
    foot = (
      <div role="status" aria-busy="true" className="grid gap-2 pt-1">
        <p className="m-0 text-body font-bold">{picked}번 칸으로 이동하는 중…</p>
        <span className="h-1.5 animate-pulse rounded-full bg-mint-subtle motion-reduce:animate-none" />
      </div>
    )
  } else if (phase === 'judgeError' && judgeError) {
    const rec = judgeError === 'notFound' ? 'restart' : judgeError
    foot = (
      <div role="alert" className="grid gap-2">
        <p className="m-0 text-body font-bold text-danger-fg">판정을 받지 못했어요</p>
        <p className="m-0 text-caption text-ink-muted">{RECOVERY_TEXT[rec]}</p>
        <div className="flex">
          {rec === 'retry' && picked ? (
            <Cta onClick={() => void confirm(picked)}>다시 보내기</Cta>
          ) : rec === 'login' ? (
            <Button asChild fullWidth>
              <Link to={`/login?next=${encodeURIComponent(`/tutorial/stages/${stage.id}`)}`} onClick={() => (leaving.current = true)}>
                다시 로그인
              </Link>
            </Button>
          ) : (
            <Cta onClick={() => { leaving.current = true; onRestart() }}>처음부터 다시 하기</Cta>
          )}
        </div>
      </div>
    )
  } else if (phase === 'judged' && j) {
    const kind = j.verdict === 'correct' ? 'ok' : j.verdict === 'allow' ? 'allow' : 'bad'
    foot =
      j.verdict === 'correct' ? (
        <>
          <Judge kind="ok" title={judgeTitle(j, stage.guided)} reason={judgeReason(j)} />
          <div className="flex">
            <Cta onClick={goNext}>{nextLabel}</Cta>
          </div>
        </>
      ) : (
        <>
          <Judge kind={kind} title={judgeTitle(j, stage.guided)} reason={judgeReason(j)} onRetry={doRetry} onNext={goNext} nextLabel={nextLabel} />
          <div className="flex">
            <Outline onClick={showCorrect} icon={<PlayIcon aria-hidden className="size-5" />}>
              {j.verdict === 'allow' ? '최선 위치 보기' : '올바른 움직임 보기'}
            </Outline>
          </div>
        </>
      )
  } else if (phase === 'replay' && j) {
    const zones = (rv?.correct ?? [j.answer]).join('·')
    foot = (
      <>
        <Judge kind="ok" title="올바른 움직임" reason={`정답은 ${zones}번 칸이에요. ${j.correctReason}`} onRetry={doRetry} onNext={goNext} nextLabel={nextLabel} />
        <div className="flex gap-2">
          <Chip onClick={() => replayAgain(slow)} icon={<PlayIcon aria-hidden className="size-[18px]" />}>
            다시 보기
          </Chip>
          <Chip pressed={slow} onClick={() => replayAgain(!slow)} icon={<Snail aria-hidden className="size-[18px]" />}>
            느리게 보기(0.5배속)
          </Chip>
        </div>
      </>
    )
  } else if (phase === 'wrap') {
    foot = (
      <div role="status" className="grid gap-2 pt-1">
        <p className="m-0 text-body font-bold">대형을 정리하는 중…</p>
        <p className="m-0 text-caption text-ink-muted">점선 원이 이번 상황에서 설 자리예요</p>
      </div>
    )
  } else if (phase === 'done') {
    foot = (
      <div data-testid="test-done" className="grid gap-2">
        <p className="m-0 text-body font-bold">
          테스트 끝 · {score} / {total - startIndex}점
        </p>
        <p className="m-0 text-caption text-ink-muted">테스트 모드라 진행 기록은 저장하지 않았어요.</p>
        <div className="flex gap-2">
          <Cta onClick={() => { leaving.current = true; onRestart() }}>처음부터 다시 테스트</Cta>
        </div>
      </div>
    )
  }

  if (!start || !view) {
    return (
      <section data-scr="SCR-102" data-st="SCR-102-ST4" className="flex flex-1 flex-col items-center justify-center gap-3 bg-page p-6 text-center">
        <p className="m-0 text-body font-bold">이 문제의 시작 상태를 만들 수 없어요</p>
        <p className="m-0 text-caption text-ink-muted">이어지는 문제는 앞 문제의 대표 최종 대형이 필요해요.</p>
        <Button asChild variant="secondary">
          <Link to="/tutorial">튜토리얼 홈으로</Link>
        </Button>
      </section>
    )
  }

  return (
    <section
      data-scr="SCR-102"
      data-st={st}
      data-phase={phase}
      data-format="scenario-v1"
      data-test-mode={test ? 'true' : undefined}
      data-problem={pub.id}
      aria-label={`${stage.courseName} ${stage.no}단계 플레이`}
      className="relative grid h-dvh w-full grid-rows-[56px_auto_auto_minmax(0,1fr)_160px] overflow-hidden bg-surface"
    >
      <div aria-hidden className="pl-atmo" />
      <TopBar course={stage.courseName} step={stage.no} goal={stage.title} index={no} total={total} score={score} retry={retry} onExit={() => setAskExit(true)} />
      <Steps index={no} total={total} />
      <div className="relative z-[1] grid gap-1.5 px-3 pb-2">
        {test && (
          <p data-st-flag="SCR-102-ST15" data-testid="test-badge" className="m-0 inline-flex w-fit items-center gap-1 rounded-full bg-warning-bg px-2.5 py-0.5 text-caption font-bold text-warning-fg">
            <FlaskConical aria-hidden className="size-4" />
            테스트 모드 · 기록 저장 안 함
          </p>
        )}
        <div data-testid="situation-card" className="tu-soft flex items-center gap-2.5 rounded-md bg-page px-3 py-2">
          <Search aria-hidden className="size-5 shrink-0 text-ink-accent" />
          <p className="m-0 text-body leading-snug font-bold">{pub.situation || pub.title}</p>
        </div>
      </div>
      <div className="relative z-[1] flex min-h-0" data-testid="play-main">
        <StadiumCourt
          cols={colsOf(pub)}
          rows={3}
          mode={mode}
          label={pub.situation || pub.title}
          me={view.me}
          partner={view.partner}
          opponents={view.opponents}
          shuttle={view.shuttle}
          instant
          marks={marks}
          rings={rings}
          onCell={phase === 'choose' ? onCell : undefined}
          onSkip={skip}
          selected={picked}
          slow={slow}
          onMetrics={setMetrics}
        />
      </div>
      <section data-testid="bottom-sheet" aria-live="polite" className="tu-sheet relative z-[2] flex flex-col gap-2 overflow-y-auto rounded-t-(--radius-sheet) bg-page px-4 py-3">
        {foot}
      </section>
      <ConfirmDialog
        open={askExit || blocker.state === 'blocked'}
        onOpenChange={(o) => {
          if (o) return
          setAskExit(false)
          if (blocker.state === 'blocked') blocker.reset()
        }}
        title="스테이지에서 나갈까요?"
        description={test ? '테스트 모드라 기록은 저장되지 않습니다.' : '지금 나가면 이번 진행은 저장되지 않습니다.'}
        tone="danger"
        confirmLabel="나가기"
        cancelLabel="취소"
        onConfirm={() => {
          leaving.current = true
          if (blocker.state === 'blocked') blocker.proceed()
          else navigate('/tutorial')
        }}
      />
    </section>
  )
}
