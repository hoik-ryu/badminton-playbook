// 게임 미리보기: 시나리오 데이터만 받아 실제 사용자처럼 재생(재생 → 질문 정지 → 선택 → 이동 → 판정·피드백 → 권장 대형 → 후속·최종 → 다음 문제)
import { ChevronLeft, ChevronRight, Pause, PencilLine, Play, RotateCcw, SkipBack } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { Court, ENTITY_COLOR, type Marker } from '../editor/Court'
import { answersOf, planProblem, sampleAt, zoneAnswer } from '../engine/engine'
import { zoneNumbers } from '../geometry/zones'
import type { Doc, EntityId, Pt } from '../model/types'
import { PLAYER_LABEL, PLAYERS, VERDICT_LABEL } from '../model/types'

type Phase = 'run' | 'ask' | 'toFeedback' | 'feedback' | 'after' | 'done'

export function Player({ doc, sequence, startIndex, showAnswers, onEdit, toolbar }: { doc: Doc; sequence: string[]; startIndex: number; showAnswers: boolean; onEdit: (pid: string) => void; toolbar?: ReactNode }) {
  const [idx, setIdx] = useState(startIndex)
  const [choice, setChoice] = useState<number | null>(null)
  const [phase, setPhase] = useState<Phase>('run')
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [trails, setTrails] = useState(true)
  const pid = sequence[idx]
  const p = pid ? doc.problems[pid] : undefined
  const plan = useMemo(() => (pid ? planProblem(doc, pid, choice) : null), [doc, pid, choice])

  // 데이터가 바뀌면(편집 즉시 반영) 같은 문제 처음부터
  const docRef = useRef(doc)
  useEffect(() => {
    if (docRef.current !== doc) { docRef.current = doc; restart() }
  }) // eslint-disable-line react-hooks/exhaustive-deps

  const restart = (i = idx) => { setIdx(i); setChoice(null); setPhase('run'); setT(0); setPlaying(true) }

  // 재생 시계
  const tRef = useRef(t)
  tRef.current = t
  useEffect(() => {
    if (!playing || !plan) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = (now - last) * speed
      last = now
      let nt = tRef.current + dt
      let stop: Phase | null = null
      if (phase === 'run') {
        if (plan.askTime != null && nt >= plan.askTime) { nt = plan.askTime; stop = 'ask' }
        else if (plan.askTime == null && nt >= plan.end) { nt = plan.end; stop = 'done' }
      } else if (phase === 'toFeedback' && plan.tFeedback != null && nt >= plan.tFeedback) { nt = plan.tFeedback; stop = 'feedback' }
      else if (phase === 'after' && nt >= plan.end) { nt = plan.end; stop = 'done' }
      tRef.current = nt
      setT(nt)
      if (stop) { setPhase(stop); setPlaying(false); return }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, plan, phase, speed])

  const trailPts = useTrails(plan, t, trails)
  if (!p || !plan) return <section className="panel" style={{ gridColumn: 'span 2' }}><div className="empty"><div className="note bad">재생할 수 없습니다(시작 상태를 계산할 수 없음 — 연결·초기 상태를 확인하세요)</div></div></section>

  const state = sampleAt(plan.tracks, plan.start, t)
  const g = p.grids.answer
  const answered = choice != null && phase !== 'run' && phase !== 'ask'
  const za = choice != null ? zoneAnswer(p, choice) : undefined
  const zoneClass: Record<number, string> = {}
  if (showAnswers || answered) for (const z of zoneNumbers(g)) {
    const v = answersOf(p)[String(z)]?.verdict
    if (showAnswers || z === choice || v === 'correct') zoneClass[z] = v ? `v-${v}` : 'missing'
  }
  const reveal = phase === 'feedback' || phase === 'after' || phase === 'done'
  const formation = za?.formation && Object.keys(za.formation).length ? za.formation : p.recommended
  const markers: Marker[] = []
  if (reveal && choice != null) {
    for (const id of PLAYERS) { const f = formation[id]; if (f) markers.push({ key: `f-${id}`, pt: f, color: ENTITY_COLOR[id], label: id === 'me' ? '권장' : `${PLAYER_LABEL[id]} 권장`, kind: 'ghost' }) }
    if (plan.choiceTarget) markers.push({ key: 'choice', pt: plan.choiceTarget, color: '#fffbe0', label: '선택', kind: 'target' })
  }
  const next = sequence[idx + 1]
  const nextP = next ? doc.problems[next] : undefined
  const steps: [string, number | null][] = [['처음', 0], ['질문', plan.askTime], ['피드백', plan.tFeedback], ['끝', answered ? plan.end : null]]

  const jump = (lbl: string, v: number | null) => { if (v == null) return; setPlaying(false); setT(v); setPhase(lbl === '처음' ? 'run' : lbl === '질문' ? (choice == null ? 'ask' : 'toFeedback') : lbl === '피드백' ? 'feedback' : 'done') }
  const pick = (z: number) => { setChoice(z); setPhase('toFeedback'); setPlaying(true) }
  const status = phase === 'run' ? '재생 중 — 질문 시점에서 멈춥니다' : phase === 'ask' ? '위치를 고르세요' : phase === 'toFeedback' ? '선택한 위치로 이동 중' : phase === 'feedback' ? '판정·피드백' : phase === 'after' ? '후속 이동·최종 대형' : '문제 끝'
  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h2>{String(idx + 1).padStart(2, '0')}. {p.title}</h2>
          <span className="badge mint">미리보기 {idx + 1}/{sequence.length}</span>
          <span style={{ flex: 1 }} />
          {toolbar}
        </div>
        <div className="center-body">
          <div className="note">{p.situation || '(상황 설명 없음)'}</div>
          <div className="court-stage">
            <Court state={state} ourGrid={p.grids.our} oppGrid={p.grids.opp} answerGrid={phase === 'ask' || answered || showAnswers ? g : null} zoneClass={zoneClass} selectedZone={choice} markers={markers} trails={trailPts} onZone={phase === 'ask' ? pick : undefined} />
          </div>
          <div className="playbar">
            <button className="small" onClick={() => setPlaying(!playing)} disabled={phase === 'ask' || phase === 'feedback' || phase === 'done'}>{playing ? <><Pause size={13} />정지</> : <><Play size={13} />재생</>}</button>
            <button className="small ghost" onClick={() => restart()}><RotateCcw size={13} />타구 다시 보기</button>
            <span className="vsep" />
            {steps.map(([lbl, v]) => <button key={lbl} className="small ghost" disabled={v == null || (lbl !== '처음' && lbl !== '질문' && !answered)} onClick={() => jump(lbl, v)}>{lbl}</button>)}
            <input type="range" min={0} max={Math.max(1, plan.end)} value={t} readOnly tabIndex={-1} aria-label="재생 위치" />
            <span className="time">{(t / 1000).toFixed(2)}s / {(plan.end / 1000).toFixed(2)}s</span>
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="재생 속도" style={{ height: 26 }}><option value={0.25}>0.25×</option><option value={0.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option></select>
            <label className="inline muted"><input type="checkbox" checked={trails} onChange={(e) => setTrails(e.target.checked)} /> 이동 경로</label>
          </div>
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>{status}</h2>
          <span style={{ flex: 1 }} />
          <button className="small" onClick={() => onEdit(p.id)}><PencilLine size={13} />이 문제 편집</button>
        </div>
        <div className="panel-body play-panel">
          {p.link.mode === 'continued' && <div className="note ok">이전 문제의 최종 상태에서 이어집니다</div>}
          <div className="prompt">{p.prompt || '(질문 없음)'}</div>
          {phase === 'ask' && <div className="note ok">코트의 우리 쪽 번호 영역({g}분할)이나 아래 버튼으로 이동할 위치를 고르세요</div>}
          {phase === 'ask' && <div className="zone-grid" style={{ gridTemplateColumns: `repeat(${g === 6 ? 2 : 3}, 1fr)` }}>{zoneNumbers(g).map((z) => <button key={z} onClick={() => pick(z)}>{z}</button>)}</div>}
          {answered && choice != null && (
            <div className={`verdict-box v-${za?.verdict ?? 'wrong'}`} data-testid="verdict">
              <b>{choice}번 · {za?.verdict ? VERDICT_LABEL[za.verdict] : '판정 미입력'}</b>
              <div>{phase === 'toFeedback' ? '이동 중…' : za?.feedback || '(피드백 없음)'}</div>
            </div>
          )}
          {reveal && <div className="faint">점선 원 = 권장 대형{za?.formation && Object.keys(za.formation).length ? `(${choice}번 대응 대형)` : '(공통)'} · 노란 원 = 내가 고른 위치</div>}
          {phase === 'feedback' && (
            <div className="grid2">
              <button onClick={() => { setChoice(null); setT(plan.askTime ?? 0); setPhase('ask'); setPlaying(false) }}><RotateCcw size={14} />다른 위치 다시 선택</button>
              <button className="primary" onClick={() => { setPhase('after'); setPlaying(true) }}>계속<ChevronRight size={15} /></button>
            </div>
          )}
          {phase === 'done' && (
            <div className="stack">
              {plan.askTime == null && <div className="note bad">질문 시점이 없어 선택 없이 끝났습니다</div>}
              {nextP ? <button className="primary block" onClick={() => restart(idx + 1)}>다음 문제 {nextP.link.mode === 'continued' ? '(이어서)' : '(새 상황)'}<ChevronRight size={15} /></button> : <div className="note ok">랠리 끝</div>}
              <div className="grid2">
                <button onClick={() => restart()}><RotateCcw size={14} />이 문제 다시</button>
                <button onClick={() => restart(0)}><SkipBack size={14} />처음 문제부터</button>
              </div>
            </div>
          )}
          {idx > 0 && <button className="small ghost" onClick={() => restart(idx - 1)}><ChevronLeft size={13} />이전 문제</button>}
          {showAnswers && <div className="note warn">정답 미리 보기가 켜져 있습니다(실제 플레이에서는 숨김)</div>}
          {plan.issues.length > 0 && <div className="issues">{plan.issues.map((i, k) => <div key={k} className={`i ${i.level}`}>{i.message}</div>)}</div>}
        </div>
      </section>
    </>
  )
}

function useTrails(plan: ReturnType<typeof planProblem>, t: number, on: boolean) {
  return useMemo(() => {
    if (!on || !plan) return {}
    const out: Partial<Record<EntityId, Pt[]>> = { me: [], partner: [], oppA: [], oppB: [], shuttle: [] }
    for (let s = 0; s <= t; s += 40) {
      const st = sampleAt(plan.tracks, plan.start, s)
      for (const id of PLAYERS) out[id]!.push(st[id])
      out.shuttle!.push({ x: st.shuttle.x, y: st.shuttle.y })
    }
    return out
  }, [plan, Math.floor(t / 40), on]) // eslint-disable-line react-hooks/exhaustive-deps
}
