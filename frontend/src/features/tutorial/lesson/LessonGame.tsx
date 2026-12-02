import { BookOpen, ChevronRight, CircleHelp, FlaskConical, Lightbulb, Play, Sparkles, Trophy, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useBlocker, useNavigate } from 'react-router'

import { ConfirmDialog } from '../../../components/ConfirmDialog'
import { judgeLessonQuestion, type TutorialStage, type Verdict } from '../api'
import { StadiumCourt, type CourtHighlight, type Mark, type PickId } from '../court/StadiumCourt'
import { RECOVERY_TEXT, recoveryOf, type Recovery } from '../play/logic'
import { zoneCenter } from '../scenario/zones'
import { rectOf, serveHighlight } from './areas'
import { judgeQuestion, parseServeChoice } from './judge'
import { buildTimeline, endState, frameAt, initialScene, pathShotAt, questionSteps, sceneBefore, type SceneState, type Timeline } from './scene'
import { sample } from './shots'
import { SIDE_LABEL } from './serve'
import type { Action, ChoiceMark, Highlight, LessonAnswer, LessonReveal, LessonStage, PlayerId, Players, Pt, Step } from './types'
import { STEP_LABEL, TECHNIQUE_LABEL } from './types'
import {
  BigChoice, ChoiceCards, ChoiceList, CompareView, FlatCourt, FormationCards, LessonCard, PlaybackBar, Scoreboard, SideView, ViewTabs, type SideItem,
} from './ui/views'
import { usePlayback } from './ui/playback'

// (CP-011) SCR-102 단계형 교육 플레이(ST16–ST28) — 단계 데이터가 화면을 정함(설명·시연·비교·문제·동작·학습 완료, 종류별 하드코딩 없음).
//  - 단계에 들어가면 그 단계 동작(배치·자동 이동·자동 타격·셔틀·점수·서브권·대기)을 재생하고, 문제는 재생이 끝난 뒤 묻습니다(AC-204)
//  - 시연·비교는 재생 막대로 조작, 끝나도 자동으로 넘어가지 않음(AC-197). 동작 단계만 재생 뒤 이어서 진행
//  - 판정은 서버(테스트 모드는 같은 규칙의 기기 안 판정, 기록 없음). 점수는 서버의 첫 판정·점수만(C-45)
//  - 오답이면 연결된 설명·시연을 다시 보고 같은 문제로 돌아옴(AC-206). 마지막 단계 뒤 결과 화면(SCR-103-ST8 문제별·세부 판정)
export type LessonSource = { kind: 'run'; runId: string } | { kind: 'test'; full: LessonStage; from: number }
export type LessonDetail = { no: number; title: string; kind: 'correct' | 'near' | 'wrong'; checkpoints?: boolean[] }
type Lesson = { initial: LessonStage['initial']; steps: Step[] }
type Ledger = Record<number, { firstVerdict: Verdict; points: number }>

const toCourt = (p: Pt): [number, number] => [p.x * 61, p.y * 134]
const PICK: Record<PlayerId, PickId> = { me: 'me', partner: 'partner', oppA: 'opp0', oppB: 'opp1' }
const FROM_PICK: Record<PickId, PlayerId> = { me: 'me', partner: 'partner', opp0: 'oppA', opp1: 'oppB' }
const kindOf = (v: Verdict): LessonDetail['kind'] => (v === 'allow' ? 'near' : v)

function courtHighlights(hs: Highlight[]): CourtHighlight[] {
  return hs.flatMap((h) => {
    const r = rectOf(h)
    return r ? [{ rect: [r.x0 * 61, r.y0 * 134, r.x1 * 61, r.y1 * 134] as [number, number, number, number], tone: h.tone, label: h.label, dashed: h.dashed }] : []
  })
}
/** 여러 동작 묶음을 차례로 이어 붙인 시간표들(각 묶음은 앞 묶음 끝 상태에서 시작) */
function chainTimelines(entry: SceneState, chain: Action[][]): Timeline[] {
  const out: Timeline[] = []
  let s = entry
  for (const acts of chain) {
    const tl = buildTimeline(s, acts)
    out.push(tl)
    s = endState(tl)
  }
  return out
}

/** embedded = Studio 미리보기 안(나가기 확인·창 닫기 경고 없음, 같은 엔진·같은 부품) */
export function LessonGame({ stage, lesson, source, onRestart, embedded = false }: { stage: TutorialStage; lesson: Lesson; source: LessonSource; onRestart: () => void; embedded?: boolean }) {
  const navigate = useNavigate()
  const test = source.kind === 'test'
  const steps = lesson.steps
  const qList = useMemo(() => questionSteps(lesson), [lesson])
  const qNoOf = useMemo(() => Object.fromEntries(qList.map((x, k) => [x.i, k + 1])) as Record<number, number>, [qList])
  const totalQ = qList.length
  const startIdx = test ? Math.min(Math.max(source.from, 1), steps.length) - 1 : 0

  const [idx, setIdx] = useState(startIdx)
  const [entry, setEntry] = useState<SceneState>(() => (source.kind === 'test' ? sceneBefore(source.full, startIdx) : initialScene(lesson)))
  const history = useRef<Record<number, SceneState>>({})
  const [chain, setChain] = useState<Action[][]>(() => [steps[startIdx]?.actions ?? []])
  const [seg, setSeg] = useState(0)
  const [view, setView] = useState(steps[startIdx]?.view ?? 'stadium')
  const [sel, setSel] = useState<string[]>([])
  const [server, setServer] = useState<string>()
  const [reveal, setReveal] = useState<LessonReveal | null>(null)
  const [cpIdx, setCpIdx] = useState(0)
  const [cps, setCps] = useState<{ ok: boolean; reveal: LessonReveal }[]>([])
  const [retry, setRetry] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<{ recovery: Recovery; ans: LessonAnswer } | null>(null)
  const [ledger, setLedger] = useState<Ledger>({})
  const [details, setDetails] = useState<Record<number, LessonDetail>>({})
  const [reviewReturn, setReviewReturn] = useState<number | null>(null)
  const [askExit, setAskExit] = useState(false)
  const [finished, setFinished] = useState(false)
  const leaving = useRef(false)

  const step = steps[idx]!
  const q = step.q
  const qNo = qNoOf[idx]
  const timelines = useMemo(() => chainTimelines(entry, chain), [entry, chain])
  const active = timelines[Math.min(seg, timelines.length - 1)]!
  const compareTotal = useMemo(() => {
    const items = (step.compare?.items ?? []).filter((x) => x.shot)
    if (!items.length) return 0
    return step.compare?.mode === 'sequence' ? items.reduce((n, x) => n + x.shot!.traj.ms + 300, 0) : Math.max(...items.map((x) => x.shot!.traj.ms))
  }, [step])
  const playTotal = step.kind === 'compare' ? compareTotal : active.end
  const { ms, bar, done } = usePlayback(playTotal, { loop: step.kind === 'demo' && !!step.loop, resetKey: `${idx}:${seg}:${chain.length}` })
  const frame = frameAt(active, Math.min(ms, active.end))
  const lastSeg = seg >= timelines.length - 1
  const ready = lastSeg && done // 이 단계의 재생이 모두 끝남

  // 이어지는 동작 묶음(순서 지점·판정 뒤 재생)은 앞 묶음이 끝나면 이어서 재생
  useEffect(() => {
    if (done && !lastSeg) setSeg((s) => s + 1)
  }, [done, lastSeg])
  // 동작 단계는 재생이 끝나면 다음 단계로(시연·비교는 자동으로 넘어가지 않음, AC-197)
  useEffect(() => {
    if (step.kind === 'action' && ready) goNext()
  }, [step.kind, ready]) // eslint-disable-line react-hooks/exhaustive-deps

  // 나가기 확인(뒤로 가기 포함). 결과 화면으로 갈 때는 막지 않음
  const blocker = useBlocker(({ currentLocation, nextLocation }) => !embedded && !leaving.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (embedded) return
    const warn = (e: BeforeUnloadEvent) => {
      if (leaving.current) return
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [embedded])

  const enter = (i: number, s: SceneState) => {
    setIdx(i)
    setEntry(s)
    setChain([steps[i]!.actions])
    setSeg(0)
    setView(steps[i]!.view)
    setSel([])
    setServer(undefined)
    setReveal(null)
    setCpIdx(0)
    setCps([])
    setErr(null)
    setRetry(false)
  }
  const exitScene = () => endState(timelines[timelines.length - 1]!)
  function goNext() {
    if (reviewReturn != null) {
      // 복습을 마치면 같은 문제로(다시 풀기 — 점수는 첫 판정 그대로)
      const back = reviewReturn
      setReviewReturn(null)
      enter(back, history.current[back] ?? exitScene())
      setRetry(true)
      return
    }
    history.current[idx] = entry
    if (idx + 1 >= steps.length) return finish()
    enter(idx + 1, exitScene())
  }
  const prevIdx = idx > 0 && steps[idx - 1]!.kind !== 'question' && steps[idx - 1]!.kind !== 'action' && history.current[idx - 1] ? idx - 1 : null
  const goPrev = () => {
    if (prevIdx == null) return
    enter(prevIdx, history.current[prevIdx]!)
  }
  const goReview = () => {
    const rid = q?.reviewStepId
    const ri = steps.findIndex((s) => s.id === rid)
    if (ri < 0) return
    history.current[idx] = entry
    setReviewReturn(idx)
    enter(ri, history.current[ri] ?? (source.kind === 'test' ? sceneBefore(source.full, ri) : entry))
  }
  const retryQuestion = () => {
    enter(idx, entry)
    setRetry(true)
  }
  const finish = () => {
    if (source.kind === 'test') return setFinished(true)
    leaving.current = true
    const score = Object.values(ledger).reduce((n, r) => n + r.points, 0)
    const wrong = Object.entries(ledger)
      .filter(([, r]) => r.firstVerdict !== 'correct')
      .map(([no, r]) => ({ no: Number(no), kind: r.firstVerdict === 'allow' ? ('allow' as const) : ('wrong' as const) }))
      .sort((a, b) => a.no - b.no)
    const list = Object.values(details).sort((a, b) => a.no - b.no)
    navigate(`/tutorial/stages/${stage.id}/result?run=${encodeURIComponent(source.runId)}`, {
      replace: true,
      state: { run: { runId: source.runId, stageId: stage.id, score, total: totalQ, wrong, details: list } },
    })
  }

  // ── 판정 ──
  const firstCps = cps.map((c) => c.ok)
  const judgeLocal = (ans: LessonAnswer) => {
    const r = judgeQuestion(q!, ans, frame.score, firstCps)
    const prev = ledger[qNo!]
    const cp = r.checkpoint
    // 서버와 같은 기록 규칙: 순서 문제는 지점 오답이면 바로 오답, 마지막 지점에서 전부 첫 정답이면 정답
    const finalV: Verdict | null =
      q!.qtype === 'sequence' ? (cp?.verdict === 'wrong' ? 'wrong' : cp?.last ? (r.verdict === 'correct' ? 'correct' : 'wrong') : null) : r.verdict === 'near' ? 'allow' : r.verdict
    const firstVerdict = prev?.firstVerdict ?? finalV
    return { r, firstVerdict, points: prev ? prev.points : firstVerdict === 'correct' ? 1 : 0 }
  }
  const submit = async (ans: LessonAnswer) => {
    if (busy || !q || qNo == null) return
    setBusy(true)
    setErr(null)
    try {
      let r: LessonReveal
      let firstVerdict: Verdict | null
      let points: number
      if (source.kind === 'test') ({ r, firstVerdict, points } = judgeLocal(ans))
      else {
        const j = await judgeLessonQuestion(source.runId, qNo, ans)
        r = j.lesson
        firstVerdict = j.firstVerdict
        points = j.points
      }
      if (firstVerdict) setLedger((l) => (l[qNo] && source.kind === 'test' ? l : { ...l, [qNo]: { firstVerdict: firstVerdict!, points } }))
      const queue: Action[] = []
      if (q.qtype === 'position' && ans.zone) queue.push({ t: 'move', player: 'me', to: r.target ?? zoneCenter(ans.zone, 'our', q.grid ?? 6), ms: 700 })
      if (q.qtype === 'sequence') {
        const ok = r.checkpoint?.verdict === 'correct'
        const next = [...cps, { ok, reveal: r }]
        setCps(next)
        if (r.checkpoint?.last) {
          setReveal(r)
          setDetails((d) => (d[qNo] ? d : { ...d, [qNo]: { no: qNo, title: step.title, kind: r.verdict === 'correct' ? 'correct' : 'wrong', checkpoints: next.map((c) => c.ok) } }))
        }
      } else {
        setReveal(r)
        if (firstVerdict) setDetails((d) => (d[qNo] ? d : { ...d, [qNo]: { no: qNo, title: step.title, kind: kindOf(firstVerdict!) } }))
      }
      queue.push(...(r.after ?? []))
      if (queue.length) {
        setChain((c) => [...c, queue])
        setSeg(timelines.length)
      }
    } catch (e) {
      setErr({ recovery: recoveryOf(e), ans })
    } finally {
      setBusy(false)
    }
  }
  const nextCheckpoint = () => {
    const k = cpIdx + 1
    setCpIdx(k)
    const acts = q?.checkpoints?.[k]?.actions ?? []
    if (acts.length) {
      setChain((c) => [...c, acts])
      setSeg(timelines.length)
    }
  }
  // 순서 문제: 첫 지점 동작을 단계 동작 뒤에 이어 붙임
  useEffect(() => {
    if (q?.qtype === 'sequence' && chain.length === 1 && (q.checkpoints?.[0]?.actions.length ?? 0) > 0) setChain((c) => [...c, q.checkpoints![0]!.actions])
  }, [idx, q]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── 화면 상태 ID(02 SCR-102 ST16–ST28) ──
  const st = (() => {
    if (step.kind === 'explain' || step.kind === 'action') return 'SCR-102-ST16'
    if (step.kind === 'demo') return 'SCR-102-ST17'
    if (step.kind === 'compare') return 'SCR-102-ST18'
    if (step.kind === 'summary') return 'SCR-102-ST27'
    switch (q?.qtype) {
      case 'technique': return 'SCR-102-ST19'
      case 'multi': return 'SCR-102-ST21'
      case 'inout': return 'SCR-102-ST22'
      case 'serve': return 'SCR-102-ST23'
      case 'player': return 'SCR-102-ST24'
      case 'sequence': return 'SCR-102-ST25'
      case 'formation': return 'SCR-102-ST28'
      default: return q?.choices.some((c) => c.media === 'trajectory') ? 'SCR-102-ST20' : step.view === 'none' ? 'SCR-102-ST26' : 'SCR-102-ST19'
    }
  })()
  const plain = view === 'none' || step.kind === 'compare' || (step.kind === 'question' && q?.display === 'cards')
  const score = Object.values(ledger).reduce((n, r) => n + r.points, 0)
  const marks: Record<string, ChoiceMark> | undefined = q?.qtype === 'sequence' ? cps[cpIdx]?.reveal.marks : reveal?.marks
  const judgedNow = q?.qtype === 'sequence' ? !!cps[cpIdx] : !!reveal && reveal.verdict !== 'near'

  // ── 경기장 ──
  const shotItems = (tl: Timeline, t: number): SideItem[] => tl.shots.map((s) => ({ shot: s.shot, t: Math.max(0, Math.min(1, (t - s.t0) / Math.max(1, s.t1 - s.t0))) }))
  const pShot = pathShotAt(active, ms)
  const showPath = (step.showPath ?? step.kind === 'demo') && bar.showPath
  const extraHl: Highlight[] = q?.qtype === 'serve' && reveal && frame.score ? [serveHighlight(frame.score)] : []
  const courtMode = q?.qtype === 'position' && ready && !reveal ? 'choose' : 'playing'
  const posMarks: Mark[] = q?.qtype === 'position' && reveal ? [...reveal.correct.map((z) => ({ cell: Number(z), kind: 'ok' as const })), ...Object.entries(reveal.marks).filter(([, v]) => v === 'wrong').map(([z]) => ({ cell: Number(z), kind: reveal.verdict === 'near' ? ('allow' as const) : ('bad' as const), mine: true }))] : []
  const pickIds: PlayerId[] = q?.qtype === 'player' ? (q.players ?? []) : q?.qtype === 'serve' && q.display === 'court' && q.serveAsk !== 'side' ? ['me', 'partner'] : []
  const pickMarks = q?.qtype === 'player' && reveal ? Object.fromEntries(Object.entries(reveal.marks).map(([k, v]) => [PICK[k as PlayerId] ?? k, v === 'correct' ? 'correct' : 'wrong'])) : undefined
  const court = (
    <StadiumCourt
      cols={q?.grid === 9 ? 3 : 2}
      rows={3}
      mode={courtMode}
      hideGrid={q?.qtype !== 'position'}
      label={step.title}
      me={toCourt(frame.players.me)}
      partner={toCourt(frame.players.partner)}
      opponents={[toCourt(frame.players.oppA), toCourt(frame.players.oppB)]}
      shuttle={frame.shuttle.status === 'down' && !frame.flying && step.kind !== 'demo' && !pShot ? undefined : { at: toCourt(frame.shuttle), h: frame.shuttle.h * 10 }}
      instant
      highlights={courtHighlights([...step.highlights, ...extraHl])}
      path={showPath && pShot ? Array.from({ length: 25 }, (_, k) => toCourt(sample(pShot, k / 24))) : undefined}
      marks={posMarks}
      onCell={courtMode === 'choose' && !busy ? (z) => void submit({ zone: z }) : undefined}
      interactive={courtMode === 'choose'}
      pickPlayers={
        pickIds.length && ready
          ? { ids: pickIds.map((p) => PICK[p]), selected: q?.qtype === 'serve' ? (server ? PICK[server as PlayerId] : undefined) : undefined, marks: pickMarks, onPick: judgedNow || busy ? undefined : (id) => onPick(FROM_PICK[id]) }
          : undefined
      }
    />
  )
  const onPick = (p: PlayerId) => {
    if (q?.qtype === 'player') return void submit({ player: p })
    if (q?.qtype === 'serve') {
      setServer(p)
      if (q.serveAsk === 'server') void submit({ server: p })
    }
  }

  const sideView = <SideView items={shotItems(active, ms)} showPath={bar.showPath} />
  const dots = (pl: Players) => [
    { id: 'me', at: pl.me, side: 'our' as const, label: '나' },
    { id: 'pt', at: pl.partner, side: 'our' as const, label: '파' },
    { id: 'oA', at: pl.oppA, side: 'opp' as const },
    { id: 'oB', at: pl.oppB, side: 'opp' as const },
  ]
  const stageView = (() => {
    if (view === 'side') return <div className="mx-3 mb-2 flex min-h-0 flex-1 items-center rounded-md bg-page p-1.5 shadow-card">{sideView}</div>
    if (view === 'both')
      return (
        <div className="mx-3 mb-2 grid min-h-0 flex-1 grid-rows-2 gap-2">
          <div className="min-h-0 rounded-md bg-page p-1.5 shadow-card"><FlatCourt items={shotItems(active, ms)} showPath={bar.showPath} dots={dots(frame.players)} /></div>
          <div className="min-h-0 rounded-md bg-page p-1.5 shadow-card">{sideView}</div>
        </div>
      )
    return <div className="flex min-h-0 flex-1" data-view="stadium">{court}</div>
  })()

  // ── 문제 보기 ──
  const sideMarks = (r: LessonReveal) => Object.fromEntries(Object.entries(r.marks).map(([k, v]) => [k.split(':')[1] ?? k, v]).filter(([k]) => k)) as Record<string, ChoiceMark>
  const choicesUi = (() => {
    if (!q) return null
    const list = q.qtype === 'sequence' ? (q.checkpoints?.[cpIdx]?.choices ?? []) : q.choices
    const disabled = busy || judgedNow || !ready
    if (q.qtype === 'multi') {
      return <ChoiceList multi options={list} selected={sel} marks={reveal?.marks} disabled={disabled} onToggle={(id) => { if (reveal?.verdict === 'near') setReveal(null); setSel((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id])) }} />
    }
    if (q.qtype === 'serve' && q.display === 'court') {
      if (q.serveAsk === 'server') return null
      if (q.serveAsk !== 'side' && !server) return null
      return <BigChoice options={[{ id: 'left', label: SIDE_LABEL.left }, { id: 'right', label: SIDE_LABEL.right }]} selected={sel[0]} marks={reveal ? sideMarks(reveal) : undefined} disabled={disabled} onSelect={(id) => { setSel([id]); void submit({ server: q.serveAsk === 'side' ? undefined : server, side: id as 'left' | 'right' }) }} />
    }
    if (q.qtype === 'position' || q.qtype === 'player') return null
    const pick = (id: string) => {
      setSel([id])
      if (q.qtype === 'serve') return void submit(parseServeChoice(id))
      if (q.qtype === 'sequence') return void submit({ checkpoint: cpIdx, choices: [id] })
      void submit({ choices: [id] })
    }
    if (q.display === 'cards' && list.every((c) => c.media === 'trajectory' && c.shot))
      return <ChoiceCards options={list.map((c) => ({ id: c.id, shot: c.shot! }))} selected={sel[0]} marks={marks} names={reveal?.techniques} disabled={disabled} onSelect={pick} />
    if (q.display === 'cards' && list.every((c) => c.media === 'formation' && c.formation))
      return <FormationCards options={list.map((c) => ({ id: c.id, label: c.label, formation: c.formation! }))} selected={sel[0]} marks={marks} reveal={judgedNow} disabled={disabled} onSelect={pick} />
    if (q.display === 'big' && list.length === 2) return <BigChoice options={list} selected={sel[0]} marks={marks} disabled={disabled} onSelect={pick} />
    return <ChoiceList options={list} selected={sel} marks={marks} disabled={disabled} cols={q.display === 'grid' ? 2 : 1} onToggle={pick} />
  })()

  // ── 아래 시트 ──
  const nextLabel = reviewReturn != null ? '문제로 돌아가기' : idx + 1 >= steps.length ? (test ? '테스트 끝' : '결과 보기') : '다음'
  const navRow = (label = nextLabel, enabled = true) => (
    <div className="flex gap-2">
      {prevIdx != null && reviewReturn == null && <Ghost onClick={goPrev}>이전</Ghost>}
      <Cta onClick={goNext} disabled={!enabled}>{label}</Cta>
    </div>
  )
  let sheet: ReactNode = null
  if (finished) {
    sheet = (
      <div data-testid="test-done" className="grid gap-2">
        <p className="m-0 text-body font-bold">테스트 끝 · {score} / {totalQ}점</p>
        <p className="m-0 text-caption text-ink-muted">테스트 모드라 진행 기록은 저장하지 않았어요.</p>
        <Cta onClick={() => { leaving.current = true; onRestart() }}>처음부터 다시 테스트</Cta>
      </div>
    )
  } else if (step.kind === 'action') {
    sheet = <p role="status" className="m-0 flex items-center gap-2 py-2 text-body font-bold"><Play aria-hidden className="size-5 fill-current text-ink-accent" />{step.title}</p>
  } else if (step.kind === 'explain' && view !== 'none') {
    // 코트를 보여 주는 설명: 설명 글은 아래 시트에(판정 없음, AC-196)
    sheet = (
      <>
        <div className="grid gap-1" data-cmp="CMP-066" data-testid="explain-sheet">
          {step.kicker && <p className="m-0 text-caption font-bold text-ink-accent">{step.kicker}</p>}
          <p className="m-0 text-title font-bold tracking-tight">{step.title}</p>
          {step.body && <p className="m-0 text-body leading-snug text-ink-muted">{step.body}</p>}
          {step.points?.map((p) => <p key={p.k} className="m-0 text-caption"><b>{p.k}</b> · {p.v}</p>)}
        </div>
        {navRow()}
      </>
    )
  } else if (step.kind === 'explain' || step.kind === 'summary') {
    sheet = navRow()
  } else if (step.kind === 'demo' || step.kind === 'compare') {
    sheet = (
      <>
        {step.kind === 'compare' && <p className="m-0 text-title font-bold">{step.title}</p>}
        {step.kind === 'demo' && (step.caption || pShot?.technique) && (
          <div className="flex items-baseline justify-between gap-2">
            <p className="m-0 text-title font-bold">{pShot?.technique ? TECHNIQUE_LABEL[pShot.technique] : step.title}</p>
            {step.caption && <p className="m-0 text-caption text-ink-muted">{step.caption}</p>}
          </div>
        )}
        <PlaybackBar {...bar} />
        {navRow()}
      </>
    )
  } else if (q) {
    const cpNow = q.qtype === 'sequence' ? cps[cpIdx] : undefined
    const lastCp = q.qtype === 'sequence' && cpIdx >= (q.checkpoints?.length ?? 1) - 1
    sheet = (
      <>
        {q.qtype === 'sequence' && <Checkpoints q={q} cps={cps} cur={cpIdx} />}
        {(view !== 'none' || q.qtype === 'sequence') && !(q.display === 'cards' && q.qtype !== 'sequence') && (
          <>
            <Ask hint={!ready ? '상황 재생 중' : q.hint ?? hintOf(q, server)} text={q.qtype === 'sequence' ? (q.checkpoints?.[cpIdx]?.prompt ?? q.prompt) : q.prompt} />
            {ready && choicesUi}
          </>
        )}
        {q.qtype === 'multi' && !reveal && ready && <Cta disabled={!sel.length || busy} onClick={() => void submit({ choices: sel })}>선택 완료 ({sel.length}개)</Cta>}
        {err && (
          <div role="alert" className="grid gap-2 rounded-md bg-danger-bg p-3 text-caption font-bold text-danger-fg">
            {RECOVERY_TEXT[err.recovery === 'notFound' ? 'restart' : err.recovery]}
            <div className="flex gap-2">
              {err.recovery === 'retry' ? <Cta onClick={() => void submit(err.ans)}>다시 보내기</Cta> : <Cta onClick={() => { leaving.current = true; onRestart() }}>처음부터 다시</Cta>}
            </div>
          </div>
        )}
        {cpNow && !lastCp && (
          <>
            <Judge kind={cpNow.ok ? 'correct' : 'wrong'} title={cpNow.ok ? '맞아요' : '아니에요'} reason={cpNow.reveal.checkpoint?.feedback ?? ''} />
            <Cta onClick={nextCheckpoint}>다음 지점</Cta>
          </>
        )}
        {reveal && reveal.verdict === 'near' && (
          <Judge kind="near" title="빠진 정답이 있어요 · 0점" reason={reveal.feedback}>
            <div className="flex gap-2">
              <Ghost onClick={goNext}>넘어가기</Ghost>
              <Cta onClick={() => setReveal(null)}>다시 고르기</Cta>
            </div>
          </Judge>
        )}
        {reveal && reveal.verdict !== 'near' && (q.qtype !== 'sequence' || lastCp) && (
          <Judge
            kind={reveal.verdict === 'correct' ? 'correct' : 'wrong'}
            title={q.qtype === 'sequence' ? (reveal.verdict === 'correct' ? '모든 단계 정답' : `세부 ${cps.filter((c) => c.ok).length}/${cps.length} 맞음 · 문제 0점`) : reveal.verdict === 'correct' ? (ledger[qNo!]?.points ? '정답이에요 · 1점' : '정답(다시 풀기 · 0점)') : q.qtype === 'multi' ? '정답이 아닌 보기를 골랐어요 · 0점' : '아쉬워요 · 0점'}
            reason={q.qtype === 'sequence' ? `${reveal.feedback} 순서 문제는 모든 단계를 처음에 맞혀야 1점이에요.` : reveal.feedback}
          >
            <div className="flex gap-2">
              {reveal.verdict !== 'correct' && q.reviewStepId && <Ghost onClick={goReview}>설명 다시 보기</Ghost>}
              {reveal.verdict !== 'correct' && !q.reviewStepId && q.retry && <Ghost onClick={retryQuestion}>다시 풀기</Ghost>}
              <Cta onClick={goNext}>{nextLabel === '다음' ? '다음 문제' : nextLabel}</Cta>
            </div>
          </Judge>
        )}
      </>
    )
  }

  // ── 본문 ──
  const main = (() => {
    if (step.kind === 'explain' && view === 'none')
      return (
        <div className="min-h-0 overflow-y-auto px-4 pb-3">
          <LessonCard kicker={step.kicker} title={step.title} points={step.points}>
            {step.body && <p className="m-0 text-body leading-snug">{step.body}</p>}
            {step.figure && <div className="h-[184px] rounded-md bg-surface p-1"><SideView items={[{ shot: step.figure, t: 1 }]} /></div>}
          </LessonCard>
        </div>
      )
    if (step.kind === 'summary')
      return (
        <div className="grid min-h-0 content-start gap-3 overflow-y-auto px-4 pb-3">
          <div className="tab-card grid justify-items-center gap-1 rounded-md bg-page px-4 py-5 text-center">
            <span className="grid size-14 place-items-center rounded-full bg-mint-subtle text-ink-accent"><Trophy aria-hidden className="size-8" /></span>
            <p className="m-0 text-heading font-extrabold">{step.title}</p>
            {totalQ > 0 && !test && <p className="m-0 text-body text-ink-muted">첫 시도 정답 <b className="text-ink">{score}/{totalQ}</b> · 통과 기준 70%</p>}
          </div>
          <p className="m-0 flex items-center gap-1.5 px-1 text-caption font-bold text-ink-accent"><Sparkles aria-hidden className="size-4" />오늘 배운 것</p>
          {(step.summary ?? []).map((s, i) => (
            <div key={i} className={`grid items-center gap-3 rounded-md bg-page p-2 shadow-card ${s.shot ? 'grid-cols-[96px_1fr]' : 'grid-cols-1 px-3'}`}>
              {s.shot && <div className="h-14 rounded-[10px] bg-surface"><SideView items={[{ shot: s.shot, t: 1 }]} compact /></div>}
              <div className="grid leading-snug"><b className="text-body">{s.title}</b><span className="text-caption text-ink-muted">{s.text}</span></div>
            </div>
          ))}
        </div>
      )
    if (step.kind === 'compare') {
      const items = (step.compare?.items ?? []).filter((x) => x.shot)
      let off = 0
      const si: SideItem[] = items.map((x) => {
        const t0 = step.compare?.mode === 'sequence' ? off : 0
        off += x.shot!.traj.ms + 300
        return { shot: x.shot!, t: Math.max(0, Math.min(1, (ms - t0) / x.shot!.traj.ms)) }
      })
      const forms = (step.compare?.items ?? []).filter((x) => x.formation)
      return (
        <div className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto px-3 pb-2">
          {si.length > 0 && <CompareView items={si} showPath={bar.showPath} labels={items.map((x) => x.label)} />}
          {forms.length > 0 && (
            <div className="grid grid-cols-2 gap-2">
              {forms.map((f, i) => (
                <div key={i} className="grid aspect-[5/4] gap-1 rounded-md bg-page p-1.5 shadow-card">
                  <p className="m-0 text-caption font-bold">{f.label}</p>
                  <FlatCourt compact dots={dots({ ...frame.players, ...(f.formation as Partial<Players>) })} />
                </div>
              ))}
            </div>
          )}
        </div>
      )
    }
    if (step.kind === 'question' && q && (view === 'none' || q.display === 'cards') && q.qtype !== 'sequence')
      return (
        <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-3 pt-1 pb-2">
          {view === 'none' && q.display !== 'cards' ? (
            <div className="tab-card grid gap-2 rounded-md bg-page p-4">
              <p className="m-0 flex items-center gap-1.5 text-caption font-bold text-ink-accent"><BookOpen aria-hidden className="size-4" />{step.title}</p>
              <p className="m-0 text-heading leading-snug font-extrabold tracking-tight">{q.prompt}</p>
              {q.hint && <p className="m-0 text-body text-ink-muted">{q.hint}</p>}
            </div>
          ) : (
            <Ask hint={q.hint ?? (q.choices[0]?.media === 'trajectory' ? '카드 안에서 궤적이 움직여요' : '카드를 눌러 고르세요')} text={q.prompt} />
          )}
          {view !== 'none' && q.display === 'cards' && <div className="relative flex h-[200px] shrink-0 overflow-hidden rounded-md bg-ink">{court}</div>}
          {choicesUi}
        </div>
      )
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        {(((step.scoreboard || q?.qtype === 'serve') && frame.score) || (step.views && step.views.length > 1)) && (
          <div className="flex shrink-0 flex-col items-center gap-1.5 px-3">
            {(step.scoreboard || q?.qtype === 'serve') && frame.score && <div className="w-full"><Scoreboard us={frame.score.us} them={frame.score.them} serving={frame.score.serving} /></div>}
            {step.views && step.views.length > 1 && <ViewTabs views={step.views} value={view} onChange={setView} dark />}
          </div>
        )}
        {stageView}
      </div>
    )
  })()

  return (
    <section data-scr="SCR-102" data-st={st} data-format="scenario-v2" data-step={step.id} data-kind={step.kind} data-test-mode={test ? 'true' : undefined}
      aria-label={`${stage.courseName} ${stage.title} 플레이`}
      className={`relative grid w-full ${embedded ? 'h-full' : 'h-dvh'} grid-rows-[56px_auto_minmax(0,1fr)_auto] overflow-hidden bg-surface`}>
      {!plain && <div aria-hidden className="pl-atmo" />}
      <header data-part="play-topbar" className={`relative z-[1] flex items-center gap-1.5 pr-3 pl-1 ${plain ? 'text-ink' : 'text-on-strong'}`}>
        <button type="button" onClick={() => setAskExit(true)} className="flex h-11 shrink-0 items-center gap-0.5 rounded-md px-2 text-caption font-bold"><X aria-hidden className="size-5" />나가기</button>
        <span className="grid min-w-0 flex-1 leading-tight">
          <span className="truncate text-body font-bold tracking-tight">{stage.courseName} · {stage.title}</span>
          <span className="truncate text-caption opacity-90">{STEP_LABEL[step.kind]}{step.kind !== 'question' ? ` · ${step.title}` : ''}</span>
        </span>
        {retry && <span className="shrink-0 rounded-full bg-warning-bg px-2 py-0.5 text-caption font-bold whitespace-nowrap text-warning-fg">다시 풀기 · 0점</span>}
        {totalQ > 0 && (
          <span className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-caption font-bold whitespace-nowrap tabular-nums ${plain ? 'bg-page text-ink-accent shadow-card' : 'pl-pill'}`} data-testid="lesson-score">
            <span>문제 {qNo ?? Math.min(totalQ, Object.keys(ledger).length)}/{totalQ}</span>
            <span aria-hidden className="h-3 w-px bg-current opacity-50" />
            <span>{score}점</span>
          </span>
        )}
      </header>
      <div className="relative z-[1] grid gap-1.5 px-4 pb-2">
        <div className="flex gap-1" role="progressbar" aria-label="학습 단계" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={idx + 1}>
          {steps.map((s, i) => <span key={s.id} className={`h-1.5 flex-1 rounded-full ${i <= idx ? 'bg-action' : plain ? 'bg-line' : 'pl-step-line'}`} />)}
        </div>
        {test && (
          <p data-st-flag="SCR-102-ST15" data-testid="test-badge" className="m-0 inline-flex w-fit items-center gap-1 rounded-full bg-warning-bg px-2.5 py-0.5 text-caption font-bold text-warning-fg">
            <FlaskConical aria-hidden className="size-4" />테스트 모드 · 기록 저장 안 함
          </p>
        )}
      </div>
      <div className="relative z-[1] flex min-h-0 flex-col" data-testid="lesson-main">{main}</div>
      <section data-testid="bottom-sheet" aria-live="polite" className="tu-sheet relative z-[2] flex max-h-[56dvh] flex-col gap-2.5 overflow-y-auto rounded-t-(--radius-sheet) bg-page px-4 pt-3 pb-4">
        {sheet}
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

const hintOf = (q: NonNullable<Step['q']>, server?: string) => {
  if (q.qtype === 'player') return '코트에서 선수를 누르세요'
  if (q.qtype === 'position') return '이동할 칸을 누르세요'
  if (q.qtype === 'multi') return '정답을 모두 골라 주세요'
  if (q.qtype === 'serve' && q.display === 'court' && q.serveAsk !== 'side') return server ? '어느 쪽에서 설까요?' : '서브할 선수를 코트에서 누르세요'
  return undefined
}

const btnBase = 'flex h-14 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 font-bold whitespace-nowrap'
function Cta({ children, onClick, disabled }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} data-cmp="CMP-001" data-variant="primary-lg" className={`${btnBase} pl-cta bg-action text-heading tracking-tight text-on-action disabled:bg-line disabled:text-ink-disabled disabled:shadow-none`}>{children}<ChevronRight aria-hidden className="size-6" /></button>
}
function Ghost({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  return <button type="button" onClick={onClick} data-cmp="CMP-001" data-variant="outline" className={`${btnBase} max-w-[42%] border-[1.5px] border-ink-accent bg-page text-body text-ink-accent`}>{children}</button>
}
function Ask({ text, hint }: { text: string; hint?: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-mint-subtle text-ink-accent"><CircleHelp aria-hidden className="size-5" /></span>
      <div className="grid gap-0.5">
        {hint && <p className="m-0 text-caption font-bold text-ink-accent">{hint}</p>}
        <p className="m-0 text-title leading-snug font-bold tracking-tight">{text}</p>
      </div>
    </div>
  )
}
const JT = {
  correct: { Icon: Sparkles, c: 'text-success-fg', bg: 'bg-success-bg' },
  near: { Icon: Lightbulb, c: 'text-warning-fg', bg: 'bg-warning-bg' },
  wrong: { Icon: X, c: 'text-danger-fg', bg: 'bg-danger-bg' },
} as const
function Judge({ kind, title, reason, children }: { kind: keyof typeof JT; title: string; reason: string; children?: ReactNode }) {
  const j = JT[kind]
  return (
    <div role="status" className="grid gap-1" data-testid="judge" data-kind={kind}>
      <p className={`m-0 flex items-center gap-2 text-title font-bold ${j.c}`}><span className={`grid size-8 place-items-center rounded-full ${j.bg}`}><j.Icon aria-hidden className="size-5" strokeWidth={2.6} /></span>{title}</p>
      {reason && <p className="m-0 text-body leading-snug text-ink-muted">{reason}</p>}
      {children}
    </div>
  )
}
function Checkpoints({ q, cps, cur }: { q: NonNullable<Step['q']>; cps: { ok: boolean }[]; cur: number }) {
  return (
    <ol className="m-0 grid list-none gap-1.5 p-0" data-testid="checkpoints">
      {(q.checkpoints ?? []).map((c, k) => {
        const r = cps[k]
        const stt = r ? (r.ok ? 'ok' : 'bad') : k === cur ? 'now' : 'todo'
        return (
          <li key={c.id} data-state={stt} className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 ${stt === 'now' ? 'bg-mint-subtle' : 'bg-surface'}`}>
            <span className={`grid size-6 shrink-0 place-items-center rounded-full text-caption font-extrabold ${stt === 'ok' ? 'bg-success-fg text-on-strong' : stt === 'bad' ? 'bg-danger-fg text-on-strong' : stt === 'now' ? 'bg-action text-on-action' : 'bg-line text-ink-muted'}`}>{k + 1}</span>
            <span className={`text-body leading-snug font-bold ${stt === 'todo' ? 'text-ink-disabled' : ''}`}>{c.prompt}</span>
          </li>
        )
      })}
    </ol>
  )
}
