// (CP-011) SCR-102 교육 단계 화면 — 단계형 시나리오(설명·시연·비교·문제·해설·완료)를 자유롭게 조합하는 화면 상태(AC-196–208).
// 같은 부품을 단계 데이터로만 조합(하드코딩된 화면 분기 없음 — 제품은 단계 정의가 화면을 정함). 자동으로 다음 단계로 넘어가지 않음(AC-200).
// 상태: ST16 설명 · ST17 기술 시연(경기장/옆/위+옆) · ST18 기술 비교 · ST19 기술 판별(글 보기) · ST20 궤적 카드 · ST21 여러 개 고르기
//       ST22 IN/OUT · ST23 서브 판정(서버+위치) · ST24 선수 선택 · ST25 순차 체크포인트 · ST26 코트 없는 퀴즈 · ST27 완료·복습 · ST28 대형 카드
import { BookOpen, Check, ChevronRight, CircleHelp, Lightbulb, Sparkles, Trophy, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { COLUMN } from '../components/smapsh/Layout'
import { defaultShot, sample, TECHNIQUE_LABEL, type Shot } from '../components/smapsh/lesson/shots'
import {
  BigChoice, ChoiceCards, ChoiceList, CompareView, FlatCourt, LessonCard, PlaybackBar, Scoreboard, SideView, shotMs, usePlayback, ViewTabs,
  type Dot, type Verdict, type ViewKey,
} from '../components/smapsh/lesson/views'
import { StadiumCourt } from '../components/smapsh/StadiumCourt'

type Pt = readonly [number, number]
const toCourt = (p: { x: number; y: number }): Pt => [p.x * 61, p.y * 134]
const OPP: Pt[] = [[20, 30], [42, 40]]

export function LessonScreen({ stateId }: { stateId: string }) {
  const V = VIEWS[stateId] ?? VIEWS['SCR-102-ST16']
  return <V key={stateId} stateId={stateId} />
}

// ---------------- 껍데기: 헤더(과정·챕터·문제 n/N·점수) → 단계 진행 → 본문 → 아래 시트(높이 자동) ----------------
function LShell({ stateId, chapter, kind, step, steps, q, score, plain, main, sheet }: {
  stateId: string; chapter: string; kind: string; step: number; steps: number; q?: [number, number]; score?: number; plain?: boolean; main: ReactNode; sheet: ReactNode
}) {
  return (
    <div className="smapsh flex h-dvh flex-col bg-surface [.pv-frame_&]:h-full" data-scr="SCR-102" data-st={stateId} data-platform="mobile" data-lesson={kind}>
      <div className={`${COLUMN} relative grid min-h-0 flex-1 grid-rows-[56px_auto_minmax(0,1fr)_auto] overflow-hidden shadow-card ${plain ? 'bg-surface' : ''}`} data-testid="column">
        {!plain && <div aria-hidden className="pl-atmo" />}
        <header data-cmp="CMP-026" data-variant="close" className={`relative z-[1] flex items-center gap-1.5 pr-3 pl-1 ${plain ? 'text-ink' : 'text-on-strong'}`}>
          <button type="button" className="flex h-11 shrink-0 items-center gap-0.5 rounded-md px-2 text-caption font-bold"><X aria-hidden className="size-5" />나가기</button>
          <span className="grid min-w-0 flex-1 leading-tight">
            <span className="truncate text-body font-bold tracking-tight">{chapter}</span>
            <span className="truncate text-caption opacity-90">{kind}</span>
          </span>
          {q && (
            <span className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-caption font-bold whitespace-nowrap tabular-nums ${plain ? 'bg-page text-ink-accent shadow-card' : 'pl-pill'}`}>
              <span>문제 {q[0]}/{q[1]}</span><span aria-hidden className="h-3 w-px bg-current opacity-50" /><span>{score ?? 0}점</span>
            </span>
          )}
        </header>
        <div className="relative z-[1] flex gap-1 px-4 pb-2" aria-label={`학습 단계 ${step}/${steps}`} role="progressbar" aria-valuemin={1} aria-valuemax={steps} aria-valuenow={step}>
          {Array.from({ length: steps }, (_, i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-full ${i < step ? 'bg-action' : plain ? 'bg-line' : 'pl-step-line'} ${i === step - 1 ? 'ring-2 ring-mint' : ''}`} />
          ))}
        </div>
        <div className="relative z-[1] flex min-h-0 flex-col" data-testid="lesson-main">{main}</div>
        <section data-testid="bottom-sheet" aria-live="polite" className="tu-sheet relative z-[2] flex max-h-[56dvh] flex-col gap-2.5 overflow-y-auto rounded-t-(--radius-sheet) bg-page px-4 pt-3 pb-4 [.pv-frame_&]:max-h-[58%]">
          {sheet}
        </section>
      </div>
    </div>
  )
}

const btnBase = 'flex h-14 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 font-bold whitespace-nowrap'
function Cta({ children, onClick, disabled }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} data-cmp="CMP-001" data-variant="primary-lg" className={`${btnBase} pl-cta bg-action text-heading tracking-tight text-on-action disabled:bg-line disabled:text-ink-disabled disabled:shadow-none`}>{children}<ChevronRight aria-hidden className="size-6" /></button>
}
function Ghost({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  return <button type="button" onClick={onClick} data-cmp="CMP-001" data-variant="outline" className={`${btnBase} max-w-[38%] border-[1.5px] border-ink-accent bg-page text-body text-ink-accent`}>{children}</button>
}
function Ask({ text, hint }: { text: string; hint?: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-mint-subtle text-ink-accent"><CircleHelp aria-hidden className="size-5" /></span>
      <div className="grid gap-0.5">
        {hint && <p className="text-caption font-bold text-ink-accent">{hint}</p>}
        <p className="text-title leading-snug font-bold tracking-tight">{text}</p>
      </div>
    </div>
  )
}
const JT = {
  correct: { Icon: Check, c: 'text-success-fg', bg: 'bg-success-bg', t: '정답이에요 · 1점' },
  near: { Icon: Lightbulb, c: 'text-warning-fg', bg: 'bg-warning-bg', t: '거의 맞았어요 · 빠뜨린 답이 있어요' },
  wrong: { Icon: X, c: 'text-danger-fg', bg: 'bg-danger-bg', t: '아쉬워요 · 0점' },
} as const
function Judge({ kind, title, reason, children }: { kind: keyof typeof JT; title?: string; reason: string; children?: ReactNode }) {
  const j = JT[kind]
  return (
    <div role="status" className="grid gap-1" data-testid="judge" data-kind={kind}>
      <p className={`flex items-center gap-2 text-title font-bold ${j.c}`}><span className={`grid size-8 place-items-center rounded-full ${j.bg}`}><j.Icon aria-hidden className="size-5" strokeWidth={2.6} /></span>{title ?? j.t}</p>
      <p className="text-body leading-snug text-ink-muted">{reason}</p>
      {children}
    </div>
  )
}
const Panel = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`min-h-0 rounded-md bg-page p-1.5 shadow-card ${className}`}>{children}</div>

// ---------------- ST16 설명 카드(코트 없음) ----------------
function St16({ stateId }: { stateId: string }) {
  const drop = defaultShot('drop')
  return (
    <LShell stateId={stateId} plain chapter="초보 · 2장 기술 이해" kind="설명" step={1} steps={6}
      main={
        <div className="min-h-0 overflow-y-auto px-4 pb-3">
          <LessonCard kicker="기술 알아보기" title="드롭 — 높은 곳에서 네트 앞으로 살짝" points={[
            { k: '치는 곳', v: '머리 위 높은 타점(뒤쪽)' },
            { k: '궤적', v: '네트를 살짝 넘은 뒤 급하게 떨어짐' },
            { k: '떨어지는 곳', v: '상대 숏서비스 라인 근처(전위)' },
            { k: '언제', v: '상대가 뒤로 물러나 앞이 비었을 때' },
          ]}>
            <div className="h-[184px] rounded-md bg-surface p-1"><SideView shots={[drop]} ms={99999} /></div>
          </LessonCard>
        </div>
      }
      sheet={<div className="flex gap-2"><Ghost>이전</Ghost><Cta>시연 보기</Cta></div>} />
  )
}

// ---------------- ST17 기술 시연: 같은 타격을 경기장·옆·위+옆으로 ----------------
function St17({ stateId }: { stateId: string }) {
  const [view, setView] = useState<ViewKey>('top')
  const shot = defaultShot('drop', 0.62)
  const { ms, bar } = usePlayback(shotMs(shot))
  const t = Math.min(1, ms / shotMs(shot)), cur = sample(shot, t)
  const path = Array.from({ length: 25 }, (_, k) => toCourt(sample(shot, k / 24)))
  const me: Pt = [shot.from.x * 61 + 4, shot.from.y * 134 + 4]
  return (
    <LShell stateId={stateId} chapter="초보 · 2장 기술 이해" kind="기술 시연 · 드롭" step={2} steps={6}
      main={
        <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-2 px-3 pb-2">
          <div className="flex justify-center"><ViewTabs value={view} onChange={setView} dark /></div>
          {view === 'top' && (
            <div className="flex min-h-0" data-view="stadium">
              <StadiumCourt grid={6} mode="playing" interactive={false} label="드롭 시연" me={me} partner={[18, 96]} opponents={OPP}
                shuttle={{ at: toCourt(cur), h: cur.h * 10 }} flyMs={0} path={bar.showPath ? path : undefined} />
            </div>
          )}
          {view === 'side' && <Panel className="flex items-center"><SideView shots={[shot]} ms={ms} showPath={bar.showPath} /></Panel>}
          {view === 'both' && (
            <div className="grid min-h-0 grid-rows-2 gap-2">
              <Panel><FlatCourt shots={[shot]} ms={ms} showPath={bar.showPath} dots={[{ id: 'me', ...shot.from, side: 'me', label: '나' }, { id: 'o1', x: 0.3, y: 0.25, side: 'opp' }, { id: 'o2', x: 0.7, y: 0.3, side: 'opp' }]} /></Panel>
              <Panel><SideView shots={[shot]} ms={ms} showPath={bar.showPath} /></Panel>
            </div>
          )}
        </div>
      }
      sheet={
        <>
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-title font-bold">{TECHNIQUE_LABEL.drop}</p>
            <p className="text-caption text-ink-muted tabular-nums">비행 {(shotMs(shot) / 1000).toFixed(1)}초 · 네트 위 1.8m</p>
          </div>
          <PlaybackBar {...bar} onPrev={() => undefined} onNext={() => undefined} />
          <Cta>다음 · 기술 비교</Cta>
        </>
      } />
  )
}

// ---------------- ST18 기술 비교 ----------------
const PAIRS: [string, Shot[]][] = [
  ['드롭 vs 하이클리어', [defaultShot('drop'), defaultShot('clear')]],
  ['스매시 vs 커트', [defaultShot('smash'), defaultShot('cut_smash')]],
  ['헤어핀 vs 리프트', [defaultShot('hairpin'), defaultShot('lift')]],
]
function St18({ stateId }: { stateId: string }) {
  const [pi, setPi] = useState(0)
  const shots = PAIRS[pi][1]
  const { ms, bar } = usePlayback(Math.max(...shots.map(shotMs)))
  return (
    <LShell stateId={stateId} plain chapter="초보 · 2장 기술 이해" kind="기술 비교" step={3} steps={6}
      main={
        <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-2 px-3 pb-2">
          <div className="flex gap-1.5 overflow-x-auto" role="tablist" aria-label="비교할 기술">
            {PAIRS.map(([l], i) => (
              <button key={l} type="button" role="tab" aria-selected={i === pi} onClick={() => { setPi(i); bar.onReplay() }}
                className={`h-9 shrink-0 rounded-full px-3 text-caption font-bold ${i === pi ? 'bg-action text-on-action' : 'bg-page text-ink-muted shadow-card'}`}>{l}</button>
            ))}
          </div>
          <CompareView shots={shots} ms={ms} showPath={bar.showPath} />
        </div>
      }
      sheet={<><PlaybackBar {...bar} /><Cta>문제 풀기</Cta></>} />
  )
}

// ---------------- 판정 공통 ----------------
function useSingle(answer: string) {
  const [sel, setSel] = useState<string>()
  const [done, setDone] = useState(false)
  const verdicts: Record<string, Verdict> | undefined = done && sel ? { [sel]: sel === answer ? 'correct' : 'wrong', ...(sel === answer ? {} : { [answer]: 'correct' }) } : undefined
  const pick = (k: string) => { setSel(k); setDone(true) }
  return { sel, setSel: pick, done, reset: () => { setDone(false); setSel(undefined) }, ok: sel === answer, verdicts }
}
// 단일·기술·대형·IN/OUT·규칙은 고르면 바로 판정(AC-200·201). 오답이면 연결된 설명·시연 다시 보기(AC-206)
function SubmitOrJudge({ s, okText, badText, hint = '보기를 누르면 바로 판정해요' }: { s: ReturnType<typeof useSingle>; okText: string; badText: string; hint?: string }) {
  if (!s.done) return <p className="py-2 text-center text-body text-ink-muted">{hint}</p>
  return (
    <>
      <Judge kind={s.ok ? 'correct' : 'wrong'} reason={s.ok ? okText : badText} />
      <div className="flex gap-2">{s.ok ? <Ghost onClick={s.reset}>다시 풀기</Ghost> : <Ghost>설명 다시 보기</Ghost>}<Cta>다음 문제</Cta></div>
    </>
  )
}

// ---------------- ST19 기술 판별: 경기장에서 상대 타격 반복 재생 → 글 보기 ----------------
function St19({ stateId }: { stateId: string }) {
  const shot: Shot = { technique: 'smash', from: { x: 0.35, y: 0.1 }, to: { x: 0.6, y: 0.78 } }
  const { ms } = usePlayback(shotMs(shot), true)
  const cur = sample(shot, Math.min(1, ms / shotMs(shot)))
  const s = useSingle('smash')
  const opts = (['drop', 'smash', 'clear', 'drive'] as const).map((k) => ({ id: k, label: TECHNIQUE_LABEL[k] }))
  return (
    <LShell stateId={stateId} chapter="초보 · 2장 기술 이해" kind="문제 · 기술 판별" step={4} steps={6} q={[1, 8]} score={0}
      main={
        <div className="flex min-h-0 flex-1">
          <StadiumCourt grid={6} mode="playing" interactive={false} label="상대의 타격" me={[40, 100]} partner={[20, 108]} opponents={[[20, 10], [42, 40]]}
            shuttle={{ at: toCourt(cur), h: cur.h * 10 }} flyMs={0} path={Array.from({ length: 21 }, (_, k) => toCourt(sample(shot, k / 20)))} />
        </div>
      }
      sheet={
        <>
          <Ask hint="반복 재생 중" text="상대가 친 기술은 무엇일까요?" />
          <ChoiceList cols={2} options={opts} selected={s.sel ? [s.sel] : []} onToggle={(id) => s.setSel(id)} verdicts={s.verdicts} />
          <SubmitOrJudge s={s} okText="높은 타점에서 아래로 빠르게 꽂히는 궤적이 스매시예요." badText="높은 곳에서 아래로 빠르게(0.5초 안) 꽂혔어요. 이건 스매시예요." />
        </>
      } />
  )
}

// ---------------- ST20 궤적 카드 퀴즈(이미지 레퍼런스: 드롭 A–D) ----------------
function St20({ stateId }: { stateId: string }) {
  const s = useSingle('C')
  const options = [
    { key: 'A', shot: defaultShot('clear') },
    { key: 'B', shot: defaultShot('smash') },
    { key: 'C', shot: defaultShot('drop') },
    { key: 'D', shot: defaultShot('drive') },
  ]
  return (
    <LShell stateId={stateId} plain chapter="초보 · 2장 기술 이해" kind="문제 · 궤적 고르기" step={4} steps={6} q={[2, 8]} score={1}
      main={
        <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-3 pt-1 pb-2">
          <Ask hint="카드 안에서 궤적이 움직여요" text="드롭의 궤적은 어느 것일까요?" />
          <ChoiceCards options={options} selected={s.sel} onSelect={s.setSel} verdicts={s.verdicts} reveal={s.done} />
        </div>
      }
      sheet={<SubmitOrJudge s={s} hint="카드를 누르면 바로 판정해요" okText="높은 곳에서 출발해 네트를 살짝 넘고 네트 앞에 떨어지는 C가 드롭이에요." badText="드롭은 네트를 살짝 넘어 상대 앞쪽에 떨어져요(C). A는 클리어, B는 스매시, D는 드라이브예요." />} />
  )
}

// ---------------- ST21 여러 개 고르기: 빠뜨림 = 거의 맞음(0점·다시), 틀린 보기 포함 = 오답 ----------------
const MULTI = [
  { id: 'a', label: '서버·리시버 모두 대각선 서비스 코트 안에 선다', ok: true },
  { id: 'b', label: '치는 순간 셔틀 전체가 1.15m 아래에 있다', ok: true },
  { id: 'c', label: '서브가 끝날 때까지 두 발이 바닥에 닿아 있다', ok: true },
  { id: 'd', label: '서브 전에 한 발을 들고 뛰어도 된다', ok: false },
  { id: 'e', label: '라인을 밟고 서도 된다', ok: false },
]
function St21({ stateId }: { stateId: string }) {
  const [sel, setSel] = useState<string[]>(['a', 'b'])
  const [res, setRes] = useState<'correct' | 'near' | 'wrong'>()
  const submit = () => {
    const wrong = sel.some((id) => !MULTI.find((m) => m.id === id)!.ok)
    const missing = MULTI.some((m) => m.ok && !sel.includes(m.id))
    setRes(wrong ? 'wrong' : missing ? 'near' : 'correct')
  }
  const verdicts = res && res !== 'near' ? Object.fromEntries(MULTI.map((m) => [m.id, (sel.includes(m.id) ? (m.ok ? 'correct' : 'wrong') : m.ok ? 'missed' : undefined) as Verdict])) : undefined
  return (
    <LShell stateId={stateId} plain chapter="왕초보 · 3장 서브 규칙" kind="문제 · 여러 개 고르기" step={4} steps={6} q={[3, 8]} score={2}
      main={
        <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-4 pb-3">
          <Ask hint="정답을 모두 골라 주세요" text="복식 서브에서 지켜야 할 것은?" />
          <ChoiceList multi options={MULTI} selected={sel} onToggle={(id) => { if (res === 'near') setRes(undefined); setSel((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id])) }} verdicts={verdicts} />
        </div>
      }
      sheet={
        !res ? <Cta disabled={!sel.length} onClick={submit}>선택 완료 ({sel.length}개)</Cta>
          : res === 'near' ? (
            <Judge kind="near" title="빠진 정답이 있어요 · 0점" reason="고른 답은 모두 맞아요. 하나를 더 골라야 해요. 다시 골라 정답과 해설을 확인하세요.">
              <Cta onClick={() => setRes(undefined)}>다시 고르기</Cta>
            </Judge>
          ) : (
            <Judge kind={res} title={res === 'wrong' ? '정답이 아닌 보기를 골랐어요 · 0점' : undefined} reason={res === 'correct' ? '세 가지 모두 맞혔어요.' : '서브가 끝날 때까지 두 발은 바닥에, 라인을 밟으면 폴트예요.'}>
              <div className="flex gap-2"><Ghost onClick={() => { setRes(undefined); setSel([]) }}>다시 보기</Ghost><Cta>다음 문제</Cta></div>
            </Judge>
          )
      } />
  )
}

// ---------------- ST22 IN/OUT: 떨어진 곳 + 판정 뒤 유효 범위 강조 ----------------
function St22({ stateId }: { stateId: string }) {
  const [sel, setSel] = useState<string>()
  const done = !!sel
  const landing: Pt = [58.7, 117]
  return (
    <LShell stateId={stateId} chapter="왕초보 · 4장 랠리 규칙" kind="문제 · IN/OUT" step={4} steps={6} q={[4, 8]} score={3}
      main={
        <div className="flex min-h-0 flex-1">
          <StadiumCourt grid={6} mode="playing" interactive={false} label="떨어진 곳" me={[34, 96]} partner={[16, 104]} opponents={OPP}
            shuttle={{ at: landing, h: 0 }} ring={landing}
            highlights={done ? [{ rect: [0, 67, 61, 134], tone: 'mint', label: '복식 랠리 범위', dashed: true }, { rect: [56.4, 67, 61, 134], tone: 'blue' }] : [{ rect: [53, 110, 61, 124], tone: 'warn', label: '여기' }]} />
        </div>
      }
      sheet={
        <>
          <Ask hint="복식 랠리 중" text="우리 코트 옆줄 근처에 떨어졌어요. IN일까요, OUT일까요?" />
          <BigChoice options={[{ id: 'in', label: 'IN' }, { id: 'out', label: 'OUT' }]} selected={sel} onSelect={setSel} verdicts={sel ? { [sel]: sel === 'in' ? 'correct' : 'wrong', ...(sel === 'in' ? {} : { in: 'correct' }) } : undefined} />
          {done && <Judge kind={sel === 'in' ? 'correct' : 'wrong'} reason="복식 랠리는 바깥 옆줄(복식 사이드라인)까지 IN이에요. 단식 옆줄과 복식 옆줄 사이에 떨어져 IN." />}
        </>
      } />
  )
}

// ---------------- ST23 서브 판정: 점수판 + 서버 고르기 → 서는 쪽 고르기 ----------------
function St23({ stateId }: { stateId: string }) {
  const [who, setWho] = useState<string>()
  const [side, setSide] = useState<string>()
  const done = !!who && !!side
  const ok = who === 'me' && side === 'left'
  const serve: Shot = { technique: 'short_serve', from: { x: 0.4, y: 0.69 }, to: { x: 0.7, y: 0.335 } }
  const [go, setGo] = useState(false)
  useEffect(() => { if (!ok) return; const t = window.setTimeout(() => setGo(true), 700); return () => window.clearTimeout(t) }, [ok])
  const { ms } = usePlayback(shotMs(serve) + 300, true)
  const cur = sample(serve, Math.min(1, ms / shotMs(serve)))
  return (
    <LShell stateId={stateId} chapter="왕초보 · 3장 서브 규칙" kind="문제 · 서브 판정(서버+위치)" step={4} steps={6} q={[5, 8]} score={4}
      main={
        <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-1.5">
          <div className="px-3"><Scoreboard us={7} them={5} serving="us" note="6점에서 내가 오른쪽에서 서브했고, 우리가 이겨 7점이 됐어요" /></div>
          <div className="flex min-h-0">
            <StadiumCourt grid={6} mode="playing" interactive={false} label="서브 직전" me={ok ? [22, 94] : [46, 96]} partner={ok ? [44, 114] : [16, 112]} opponents={[[16, 40], [44, 30]]}
              shuttle={go ? { at: toCourt(cur), h: cur.h * 10 } : undefined} flyMs={0} path={go ? Array.from({ length: 21 }, (_, k) => toCourt(sample(serve, k / 20))) : undefined}
              highlights={done ? [{ rect: [0, 86.8, 30.5, 126.4], tone: ok ? 'mint' : 'danger', label: '왼쪽 서비스 코트' }] : undefined}
              pickPlayers={!done || !side ? { ids: ['me', 'partner'], selected: who, onPick: setWho } : undefined} />
          </div>
        </div>
      }
      sheet={
        <>
          <Ask hint={who ? '② 어느 쪽에서 설까요?' : '① 서브할 선수를 코트에서 누르세요'} text="다음 서브는 누가, 어디서?" />
          <div className="flex items-center gap-2 text-caption font-bold">
            <span className={`rounded-full px-2.5 py-1 ${who ? 'bg-mint-subtle text-ink-accent' : 'bg-surface text-ink-muted'}`}>서버: {who === 'me' ? '나' : who === 'partner' ? '파트너' : '—'}</span>
            <span className={`rounded-full px-2.5 py-1 ${side ? 'bg-mint-subtle text-ink-accent' : 'bg-surface text-ink-muted'}`}>위치: {side === 'left' ? '왼쪽' : side === 'right' ? '오른쪽' : '—'}</span>
          </div>
          {who && <BigChoice options={[{ id: 'left', label: '왼쪽' }, { id: 'right', label: '오른쪽' }]} selected={side} onSelect={setSide} verdicts={side ? { [side]: side === 'left' ? 'correct' : 'wrong' } : undefined} />}
          {done && <Judge kind={ok ? 'correct' : 'wrong'} reason="서브권을 가진 팀이 이기면 같은 서버가 계속 서브하고 자리를 바꿔요. 점수 7(홀수)이니 왼쪽 서비스 코트예요." />}
        </>
      } />
  )
}

// ---------------- ST24 선수 선택 ----------------
function St24({ stateId }: { stateId: string }) {
  const [who, setWho] = useState<string>()
  const shot: Shot = { technique: 'clear', from: { x: 0.6, y: 0.18 }, to: { x: 0.2, y: 0.93 } }
  const { ms } = usePlayback(shotMs(shot), true)
  const cur = sample(shot, Math.min(1, ms / shotMs(shot)))
  return (
    <LShell stateId={stateId} chapter="초보 · 4장 대형" kind="문제 · 선수 고르기" step={4} steps={6} q={[6, 8]} score={4}
      main={
        <div className="flex min-h-0 flex-1">
          <StadiumCourt grid={6} mode="playing" interactive={false} label="수비 대형" me={[45, 100]} partner={[16, 100]} opponents={[[36, 24], [24, 50]]}
            shuttle={{ at: toCourt(cur), h: cur.h * 10 }} flyMs={0} path={Array.from({ length: 21 }, (_, k) => toCourt(sample(shot, k / 20)))}
            highlights={who ? [{ rect: [0, 67, 30.5, 134], tone: who === 'partner' ? 'mint' : 'danger', label: '파트너 담당' }] : undefined}
            pickPlayers={{ ids: ['me', 'partner'], selected: who, onPick: setWho }} />
        </div>
      }
      sheet={
        <>
          <Ask hint="좌우(수비) 대형" text="왼쪽 뒤로 오는 공, 누가 받아야 할까요?" />
          {who ? <Judge kind={who === 'partner' ? 'correct' : 'wrong'} reason="좌우 대형에서는 자기 쪽 반 코트를 앞뒤로 맡아요. 왼쪽 뒤 공은 왼쪽 선수(파트너) 담당이에요." /> : <p className="text-body text-ink-muted">코트에서 받을 선수를 누르세요.</p>}
        </>
      } />
  )
}

// ---------------- ST25 순차 체크포인트: 단계마다 판정·해설, 모두 첫 시도 정답이어야 1점 ----------------
const CPS = [
  { q: '숏서브를 넣은 뒤 나는?', opts: [['front', '앞으로 나가 네트 준비'], ['back', '뒤로 물러남']], a: 'front', why: '숏서브 뒤 서버는 네트 앞을 지켜요(공격 대형의 앞).', me: [34, 84] as Pt, pt: [30, 116] as Pt },
  { q: '상대가 리프트로 높이 올렸어요. 우리 대형은?', opts: [['attack', '앞뒤(공격)'], ['defense', '좌우(수비)']], a: 'attack', why: '우리가 높은 공을 받으면 공격 — 뒤에서 치고 앞에서 마무리하는 앞뒤 대형.', me: [30, 80] as Pt, pt: [30, 120] as Pt },
  { q: '파트너가 스매시했어요. 나는?', opts: [['net', '네트 앞에서 짧은 리턴 대비'], ['side', '옆으로 빠져 쉼']], a: 'net', why: '스매시 뒤 짧게 돌아오는 공을 앞 선수가 마무리해요.', me: [32, 78] as Pt, pt: [32, 118] as Pt },
] as const
function St25({ stateId }: { stateId: string }) {
  const [ans, setAns] = useState<string[]>(['front', 'defense'])
  const i = Math.min(ans.length, CPS.length - 1)
  const finished = ans.length === CPS.length
  const cp = CPS[finished ? CPS.length - 1 : i]
  const allOk = finished && ans.every((a, k) => a === CPS[k].a)
  const last = CPS[Math.max(0, ans.length - 1)]
  return (
    <LShell stateId={stateId} chapter="초보 · 5장 서브 후 3구" kind="문제 · 순서대로 판단" step={4} steps={6} q={[7, 8]} score={5}
      main={
        <div className="flex min-h-0 flex-1">
          <StadiumCourt grid={6} mode="playing" interactive={false} label="서브 후 3구" me={ans.length ? last.me : [40, 92]} partner={ans.length ? last.pt : [20, 112]} opponents={OPP}
            routes={ans.length ? [{ from: [40, 92], to: last.me }] : undefined} />
        </div>
      }
      sheet={
        <>
          <ol className="grid gap-1.5" data-testid="checkpoints">
            {CPS.map((c, k) => {
              const a = ans[k], st = a === undefined ? (k === ans.length ? 'now' : 'todo') : a === c.a ? 'ok' : 'bad'
              return (
                <li key={k} className={`flex items-start gap-2 rounded-md px-2.5 py-1.5 ${st === 'now' ? 'bg-mint-subtle' : 'bg-surface'}`} data-state={st}>
                  <span className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-caption font-extrabold ${st === 'ok' ? 'bg-success-fg text-on-strong' : st === 'bad' ? 'bg-danger-fg text-on-strong' : st === 'now' ? 'bg-action text-on-action' : 'bg-line text-ink-muted'}`}>
                    {st === 'ok' ? <Check className="size-4" strokeWidth={3} /> : st === 'bad' ? <X className="size-4" strokeWidth={3} /> : k + 1}
                  </span>
                  <span className="grid min-w-0 gap-0.5 text-body leading-snug">
                    <b className={st === 'todo' ? 'text-ink-disabled' : ''}>{c.q}</b>
                    {a !== undefined && <span className={`text-caption ${a === c.a ? 'text-success-fg' : 'text-danger-fg'}`}>{a === c.a ? '맞아요 · ' : '아니에요 · '}{c.why}</span>}
                  </span>
                </li>
              )
            })}
          </ol>
          {!finished ? (
            <ChoiceList cols={2} options={cp.opts.map(([id, label]) => ({ id, label }))} selected={[]} onToggle={(id) => setAns((v) => [...v, id])} />
          ) : (
            <Judge kind={allOk ? 'correct' : 'wrong'} title={allOk ? '모든 단계 정답 · 1점' : `세부 ${ans.filter((a, k) => a === CPS[k].a).length}/${CPS.length} 맞음 · 문제 0점`} reason="순서 문제는 모든 단계를 처음에 맞혀야 1점이에요. 단계별 결과는 결과 화면에 따로 남아요.">
              <div className="flex gap-2"><Ghost onClick={() => setAns([])}>다시 보기</Ghost><Cta>다음 문제</Cta></div>
            </Judge>
          )}
        </>
      } />
  )
}

// ---------------- ST26 코트 없는 퀴즈(규칙) ----------------
function St26({ stateId }: { stateId: string }) {
  const s = useSingle('b')
  return (
    <LShell stateId={stateId} plain chapter="왕초보 · 1장 경기 기본" kind="문제 · 규칙" step={4} steps={6} q={[8, 8]} score={6}
      main={
        <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-4 pt-2 pb-3">
          <div className="tu-soft grid gap-3 rounded-md bg-page p-4">
            <p className="flex items-center gap-1.5 text-caption font-bold text-ink-accent"><BookOpen aria-hidden className="size-4" />규칙 문제 · 코트 없이</p>
            <p className="text-heading leading-snug font-extrabold tracking-tight">한 게임은 몇 점을 먼저 내면 이길까요?</p>
            <p className="text-body text-ink-muted">20 : 20 동점은 생각하지 않아요.</p>
          </div>
          <ChoiceList options={[{ id: 'a', label: '11점' }, { id: 'b', label: '21점' }, { id: 'c', label: '25점' }, { id: 'd', label: '30점' }]} selected={s.sel ? [s.sel] : []} onToggle={s.setSel} verdicts={s.verdicts} />
        </div>
      }
      sheet={<SubmitOrJudge s={s} okText="한 게임은 21점. 20:20이면 2점 차가 날 때까지, 29:29면 30점을 먼저 낸 쪽이 이겨요." badText="한 게임은 21점이에요. 20:20이면 2점 차, 최대 30점까지." />} />
  )
}

// ---------------- ST28 대형 카드(위 평면, 카드 안에서 기본 자리 → 대형으로 이동) ----------------
const FORMS: { key: string; name: string; me: [number, number]; pt: [number, number] }[] = [
  { key: 'A', name: '앞뒤(공격)', me: [0.5, 0.62], pt: [0.5, 0.86] },
  { key: 'B', name: '좌우(수비)', me: [0.75, 0.76], pt: [0.25, 0.76] },
  { key: 'C', name: '둘 다 앞', me: [0.3, 0.6], pt: [0.7, 0.6] },
  { key: 'D', name: '둘 다 뒤', me: [0.3, 0.9], pt: [0.7, 0.9] },
]
function St28({ stateId }: { stateId: string }) {
  const s = useSingle('B')
  const [moved, setMoved] = useState(false)
  useEffect(() => { const t = window.setTimeout(() => setMoved(true), 400); return () => window.clearTimeout(t) }, [])
  return (
    <LShell stateId={stateId} plain chapter="초보 · 4장 대형" kind="문제 · 대형 고르기" step={4} steps={6} q={[4, 8]} score={3}
      main={
        <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-3 pt-1 pb-2">
          <Ask hint="우리가 공을 높이 올렸어요" text="상대가 스매시할 때 우리 대형은?" />
          <div className="grid grid-cols-2 content-start gap-2" role="radiogroup" data-cmp="CMP-063" data-variant="formation">
            {FORMS.map((f) => {
              const v = s.verdicts?.[f.key], on = s.sel === f.key
              const dots: Dot[] = [
                { id: 'me', x: moved ? f.me[0] : 0.6, y: moved ? f.me[1] : 0.75, side: 'me', label: '나' },
                { id: 'pt', x: moved ? f.pt[0] : 0.4, y: moved ? f.pt[1] : 0.78, side: 'partner', label: '파' },
                { id: 'o1', x: 0.4, y: 0.12, side: 'opp' }, { id: 'o2', x: 0.6, y: 0.35, side: 'opp' },
              ]
              return (
                <button key={f.key} type="button" role="radio" aria-checked={on} disabled={s.done} onClick={() => s.setSel(f.key)}
                  className={`flex aspect-[5/4] min-h-0 flex-col rounded-md border-2 bg-page p-1.5 text-left ${v === 'correct' ? 'border-success-fg bg-success-bg' : v === 'wrong' ? 'border-danger-fg bg-danger-bg' : v === 'missed' ? 'border-dashed border-warning-fg bg-warning-bg' : on ? 'border-action bg-mint-subtle' : 'border-line'}`}>
                  <span className="flex items-center gap-1.5 text-caption font-bold"><span className={`grid size-6 place-items-center rounded-full ${on ? 'bg-action text-on-action' : 'bg-surface'}`}>{f.key}</span>{s.done ? f.name : ''}</span>
                  <span className="grid min-h-0 flex-1 place-items-center"><FlatCourt dots={dots} compact /></span>
                </button>
              )
            })}
          </div>
        </div>
      }
      sheet={<SubmitOrJudge s={s} okText="상대가 공격할 때는 좌우로 나란히 서서 각자 반 코트를 지켜요(B)." badText="수비할 때는 좌우(B) 대형이에요. 앞뒤(A)는 우리가 공격할 때예요." />} />
  )
}

// ---------------- ST27 완료·복습 ----------------
function St27({ stateId }: { stateId: string }) {
  return (
    <LShell stateId={stateId} plain chapter="초보 · 2장 기술 이해" kind="완료 · 복습" step={6} steps={6} q={[8, 8]} score={6}
      main={
        <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-4 pb-3">
          <div className="tu-soft-lg grid justify-items-center gap-1 rounded-md bg-page px-4 py-5 text-center">
            <span className="grid size-14 place-items-center rounded-full bg-mint-subtle text-ink-accent"><Trophy aria-hidden className="size-8" /></span>
            <p className="text-heading font-extrabold">2장을 마쳤어요</p>
            <p className="text-body text-ink-muted">첫 시도 정답 <b className="text-ink">6/8</b> · 통과 기준 70%</p>
          </div>
          <p className="flex items-center gap-1.5 px-1 text-caption font-bold text-ink-accent"><Sparkles aria-hidden className="size-4" />오늘 배운 것</p>
          {(['drop', 'clear', 'smash'] as const).map((k) => (
            <div key={k} className="grid grid-cols-[96px_1fr] items-center gap-3 rounded-md bg-page p-2 shadow-card">
              <div className="h-14 rounded-[10px] bg-surface"><SideView shots={[defaultShot(k)]} ms={99999} compact /></div>
              <div className="grid leading-snug"><b className="text-body">{TECHNIQUE_LABEL[k]}</b><span className="text-caption text-ink-muted">{k === 'drop' ? '네트를 살짝 넘어 앞에' : k === 'clear' ? '높고 깊게 상대 뒤로' : '높은 곳에서 아래로 빠르게'}</span></div>
            </div>
          ))}
        </div>
      }
      sheet={<div className="flex gap-2"><Ghost>복습하기</Ghost><Cta>결과 보기</Cta></div>} />
  )
}

const VIEWS: Record<string, (p: { stateId: string }) => ReactNode> = {
  'SCR-102-ST16': St16, 'SCR-102-ST17': St17, 'SCR-102-ST18': St18, 'SCR-102-ST19': St19, 'SCR-102-ST20': St20, 'SCR-102-ST21': St21,
  'SCR-102-ST22': St22, 'SCR-102-ST23': St23, 'SCR-102-ST24': St24, 'SCR-102-ST25': St25, 'SCR-102-ST26': St26, 'SCR-102-ST27': St27, 'SCR-102-ST28': St28,
}
export const LESSON_STATES: { id: string; label: string }[] = [
  { id: 'SCR-102-ST16', label: '교육 · 설명' }, { id: 'SCR-102-ST17', label: '교육 · 기술 시연(시점 전환)' }, { id: 'SCR-102-ST18', label: '교육 · 기술 비교' },
  { id: 'SCR-102-ST19', label: '문제 · 기술 판별' }, { id: 'SCR-102-ST20', label: '문제 · 궤적 카드' }, { id: 'SCR-102-ST21', label: '문제 · 여러 개 고르기' },
  { id: 'SCR-102-ST22', label: '문제 · IN/OUT' }, { id: 'SCR-102-ST23', label: '문제 · 서브 판정' }, { id: 'SCR-102-ST24', label: '문제 · 선수 고르기' },
  { id: 'SCR-102-ST25', label: '문제 · 순서대로 판단' }, { id: 'SCR-102-ST26', label: '문제 · 코트 없는 규칙' }, { id: 'SCR-102-ST28', label: '문제 · 대형 카드' },
  { id: 'SCR-102-ST27', label: '교육 · 완료·복습' },
]
