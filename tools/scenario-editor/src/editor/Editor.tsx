// 가운데 코트 + 오른쪽 상세 편집. 단계(1 초기 배치 / 2 타구·이동 / 3 정답 설정 / 4 최종 대형)별로 코트 클릭의 의미가 바뀝니다.
import { CircleX, MousePointerClick, Play, SkipForward, TriangleAlert } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { answersOf, correctZones, moveMs, posAt, representativeChoice, sampleAt, shuttleAt, toState, zoneAnswer, type Plan } from '../engine/engine'
import { sideOf, zoneCenter, zoneNumbers } from '../geometry/zones'
import { defaultState, inheritedState, newMove, newShot } from '../model/ops'
import type { EntityId, Formation, Grid, PlayerId, Problem, Pt, ShuttleStatus, State, Verdict } from '../model/types'
import { PLAYER_LABEL, PLAYERS, VERDICT_LABEL } from '../model/types'
import { loadProductSnapshot } from '../product/source'
import { problemStatus, revertToProduct, STATUS_LABEL } from '../product/sync'
import { validateProblem } from '../validate/validate'
import { Court, ENTITY_COLOR, type Marker, type PathLine } from './Court'
import { EventList } from './EventList'
import { findEvent, nearestPlayer, PHASE_LABEL, sideOk, snapPt, type Ctx, type Phase } from './state'
import { Num, ptLabel, Section, Seg, Text } from './ui'

const ENTITIES: EntityId[] = ['me', 'partner', 'oppA', 'oppB', 'shuttle']

function EntityChips({ ctx }: { ctx: Ctx }) {
  const { ui, setUi } = ctx
  const chip = (id: EntityId, key: string) => (
    <button key={id} className={`ent${ui.entity === id ? ' on' : ''}`} onClick={() => setUi({ entity: ui.entity === id ? null : id })} title={`단축키 ${key}`}>
      <span className="swatch" style={{ background: id === 'shuttle' ? '#fff' : ENTITY_COLOR[id] }} />{PLAYER_LABEL[id]}
    </button>
  )
  return (
    <div className="toolbar" data-testid="entity-chips">
      <span className="tgroup"><span className="lbl">우리 팀</span>{chip('me', '1')}{chip('partner', '2')}</span>
      <span className="vsep" />
      <span className="tgroup"><span className="lbl">상대 팀</span>{chip('oppA', '3')}{chip('oppB', '4')}</span>
      <span className="vsep" />
      <span className="tgroup">{chip('shuttle', 'S')}</span>
    </div>
  )
}

function pathsFor(plan: Plan | null, phase: 'pre' | 'after', selId: string | null): PathLine[] {
  if (!plan) return []
  const out: PathLine[] = []
  for (const it of plan.items.filter((i) => i.phase === phase)) {
    const segs = Object.entries(plan.tracks).flatMap(([id, ss]) => ss.filter((s) => s.ev === it.id).map((s) => ({ id: id as EntityId, s })))
    for (const { id, s } of segs) out.push({ key: `${it.id}-${id}`, from: s.from, to: s.to, color: id === 'shuttle' ? '#ffffff' : ENTITY_COLOR[id], dashed: it.id !== selId })
  }
  return out
}

export function Editor({ ctx }: { ctx: Ctx }) {
  const { doc, p, ui, setUi, edit, plan, rep, start } = ctx
  const g = p.grids.answer
  const anim = useRef(0)
  useEffect(() => () => cancelAnimationFrame(anim.current), [])
  const previewRange = (t0: number, t1: number) => {
    cancelAnimationFrame(anim.current)
    const s = performance.now()
    const step = (now: number) => {
      const t = Math.min(t1, t0 + (now - s))
      setUi({ scrub: t })
      if (t < t1) anim.current = requestAnimationFrame(step)
    }
    anim.current = requestAnimationFrame(step)
  }
  const issues = validateProblem(doc, p)
  const sel = findEvent(p, ui.eventId)

  // ── 단계별 코트 상태·경로·클릭 동작
  let state: State | ReturnType<typeof sampleAt> = start ?? defaultState()
  let paths: PathLine[] = []
  const markers: Marker[] = []
  let onCourt: ((pt: Pt) => void) | undefined
  let onZone: ((z: number) => void) | undefined
  let answerGrid: Grid | null = null
  const zoneClass: Record<number, string> = {}
  let hint = ''
  const preEnd = plan?.askTime ?? plan?.preEnd ?? 0
  const setPos = (s: State, id: EntityId, pt: Pt) => {
    if (id === 'shuttle') { s.shuttle = { ...s.shuttle, x: pt.x, y: pt.y } } else s[id] = pt
  }

  if (ui.phase === 'A') {
    const continued = p.link.mode === 'continued'
    hint = continued ? '연속 문제: 이전 문제 최종 상태를 그대로 이어받습니다(여기서는 수정 불가)' : ui.entity ? `${PLAYER_LABEL[ui.entity]} 선택됨 — 코트를 누르면 위치가 바뀝니다` : '선수나 셔틀을 고르세요(코트의 원을 눌러도 됨)'
    if (!continued) onCourt = (raw) => {
      if (!ui.entity) return
      const pt = snapPt(raw, p, ui.snap)
      if (ui.entity !== 'shuttle' && !sideOk(ui.entity, pt)) { alert(`${PLAYER_LABEL[ui.entity]}는 ${ui.entity === 'me' || ui.entity === 'partner' ? '우리' : '상대'} 코트에만 놓을 수 있습니다`); return }
      edit((q) => { if (q.initial) setPos(q.initial, ui.entity!, pt) })
    }
  } else if (ui.phase === 'B') {
    const t = ui.scrub ?? preEnd
    if (plan) state = sampleAt(plan.tracks, plan.start, t)
    paths = pathsFor(plan, 'pre', ui.eventId)
    if (start) for (const id of PLAYERS) if (plan && posAt(plan.tracks, start, id, t) !== start[id]) markers.push({ key: `g-${id}`, pt: start[id], color: ENTITY_COLOR[id], label: '', kind: 'ghost' })
    hint = ui.entity === 'shuttle' ? (sel?.kind === 'shot' ? (ui.pickFrom ? '코트를 누르면 타구 출발 위치(지정)' : '코트를 누르면 타구 도착 위치') : '셔틀 선택됨 — 코트를 누르면 새 타구가 추가됩니다') : ui.entity ? `${PLAYER_LABEL[ui.entity]} 선택됨 — 코트를 누르면 ${sel?.kind === 'move' && sel.player === ui.entity ? '이 이동의 도착 위치' : '새 이동(앞 이벤트와 동시)'}` : '선수(이동) 또는 셔틀(타구)을 고르고 코트를 누르세요'
    onCourt = (raw) => onTimelineClick(ctx, 'events', raw, plan, preEnd)
  } else if (ui.phase === 'C') {
    if (plan?.frozen) state = plan.frozen
    answerGrid = g
    const ans = answersOf(p)
    for (const z of zoneNumbers(g)) zoneClass[z] = ans[String(z)]?.verdict ? `v-${ans[String(z)]!.verdict}` : 'missing'
    for (const id of PLAYERS) { const f = p.recommended[id]; if (f) markers.push({ key: `r-${id}`, pt: f, color: ENTITY_COLOR[id], label: '권장', kind: 'ghost' }) }
    const za = ui.zone ? zoneAnswer(p, ui.zone) : undefined
    if (ui.zone) {
      for (const id of PLAYERS) { const f = za?.formation?.[id]; if (f) markers.push({ key: `z-${id}`, pt: f, color: ENTITY_COLOR[id], label: `${ui.zone}번 대응`, kind: 'ghost' }) }
      markers.push({ key: 'tg', pt: za?.target ?? zoneCenter(ui.zone, 'our', g), color: '#fffbe0', label: za?.target ? '세부 위치' : '이동 위치', kind: 'target' })
    }
    const mode = ui.cMode
    if (mode === 'zones' || !ui.entity && mode !== 'target') {
      onZone = (z) => setUi({ zone: z })
      hint = '영역을 누르면 그 위치의 판정·피드백을 편집합니다(숫자키 1–9)'
    } else if (mode === 'target') {
      hint = ui.zone ? `코트를 누르면 ${ui.zone}번을 골랐을 때 '나'가 이동할 세부 위치` : '먼저 영역을 고르세요'
      onCourt = (raw) => { if (!ui.zone) return; if (raw.y < 0.5) return alert('우리 코트 안을 누르세요'); edit((q) => { const a = (q.answers[String(g) as '6' | '9'][String(ui.zone)] ??= { verdict: null, feedback: '' }); a.target = raw }) }
    } else {
      const target = mode === 'zoneFormation' && ui.zone ? `${ui.zone}번 대응 대형` : '공통 권장 대형'
      hint = ui.entity && ui.entity !== 'shuttle' ? `코트를 누르면 ${PLAYER_LABEL[ui.entity]}의 ${target} 위치` : '선수를 고르세요'
      onCourt = (raw) => {
        if (!ui.entity || ui.entity === 'shuttle') return
        const pt = snapPt(raw, p, ui.snap)
        if (!sideOk(ui.entity, pt)) return alert('그 선수의 코트 안을 누르세요')
        edit((q) => {
          if (mode === 'zoneFormation' && ui.zone) { const a = (q.answers[String(g) as '6' | '9'][String(ui.zone)] ??= { verdict: null, feedback: '' }); a.formation = { ...(a.formation ?? {}), [ui.entity as PlayerId]: pt } }
          else q.recommended = { ...q.recommended, [ui.entity as PlayerId]: pt }
        })
      }
    }
  } else {
    const repEnd = rep?.afterEnd ?? null
    if (ui.dMode === 'after') {
      const t = ui.scrub ?? repEnd ?? 0
      if (rep) state = sampleAt(rep.tracks, rep.start, t)
      paths = pathsFor(rep, 'after', ui.eventId)
      hint = rep ? '선수를 고르고 코트를 누르면 후속 이동, 셔틀은 후속 타구(대표 정답 선택 기준으로 표시)' : '정답 위치를 먼저 정하세요(대표 정답 기준으로 후속 이벤트를 표시)'
      if (rep) onCourt = (raw) => onTimelineClick(ctx, 'afterEvents', raw, rep, repEnd ?? 0)
    } else {
      const base = rep && repEnd != null ? toState(sampleAt(rep.tracks, rep.start, repEnd)) : plan?.frozen ?? start
      state = p.final ?? base ?? defaultState()
      if (base && p.final) for (const id of PLAYERS) if (Math.hypot(base[id].x - p.final[id].x, base[id].y - p.final[id].y) > 1e-4) {
        markers.push({ key: `b-${id}`, pt: base[id], color: ENTITY_COLOR[id], label: '', kind: 'ghost' })
        paths.push({ key: `fm-${id}`, from: base[id], to: p.final[id], color: ENTITY_COLOR[id], dashed: true })
      }
      hint = p.final ? (ui.entity ? `코트를 누르면 ${PLAYER_LABEL[ui.entity]}의 최종 위치` : '선수나 셔틀을 고르세요') : '최종 대형이 없습니다 — 오른쪽에서 만들기 버튼을 누르세요'
      onCourt = (raw) => {
        if (!ui.entity) return
        const pt = ui.entity === 'shuttle' ? raw : snapPt(raw, p, ui.snap)
        if (ui.entity !== 'shuttle' && !sideOk(ui.entity, pt)) return alert('그 선수의 코트 안을 누르세요')
        edit((q) => { q.final ??= structuredClone(base ?? defaultState()); setPos(q.final, ui.entity!, pt) })
      }
    }
  }

  // 단축키
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey) return
      if (ui.phase === 'C' && /^[1-9]$/.test(e.key) && Number(e.key) <= g) { setUi({ zone: Number(e.key) }); return }
      const map: Record<string, EntityId> = { '1': 'me', '2': 'partner', '3': 'oppA', '4': 'oppB', s: 'shuttle', S: 'shuttle' }
      if (map[e.key]) setUi({ entity: map[e.key]! })
      if (e.key === 'Escape') setUi({ entity: null, eventId: null, pickFrom: false })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ui.phase, g, setUi])

  const scrubMax = ui.phase === 'D' ? rep?.end ?? 0 : preEnd
  const sc = doc.scenarios.find((x) => x.id === p.scenarioId)
  const st = sc ? doc.stages.find((x) => x.id === sc.stageId) : undefined
  const course = st ? doc.courses.find((x) => x.id === st.courseId) : undefined
  const idx = sc ? sc.problemIds.indexOf(p.id) : -1
  const errs = issues.filter((i) => i.level === 'error')
  const warns = issues.filter((i) => i.level === 'warning')
  const scrubNow = ui.scrub ?? (ui.phase === 'D' ? rep?.afterEnd ?? 0 : preEnd)
  return (
    <>
      <section className="panel">
        <div className="panel-head" style={{ flexWrap: 'wrap', rowGap: 4 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2>{String(idx + 1).padStart(2, '0')}. {p.title || '(제목 없음)'} {p.sample && <span className="badge sample">검증용 샘플</span>} <StatusBadge p={p} /></h2>
            <div className="sub">{course?.name ?? '-'} / {st?.title ?? '-'} / {sc?.title ?? '-'} · {p.link.mode === 'continued' ? '연속 문제' : '독립 문제'}</div>
          </div>
          <span className="grids" title="우리 팀 배치 · 상대 팀 배치 · 정답 선택 영역 분할">
            <span className="badge gray">우리 {p.grids.our}분할</span><span className="badge gray">상대 {p.grids.opp}분할</span><span className="badge mint">정답 {p.grids.answer}분할</span>
          </span>
        </div>
        <div className="center-body">
          <div className="tabs" role="tablist">
            {(['A', 'B', 'C', 'D'] as Phase[]).map((ph, i) => <button key={ph} role="tab" aria-selected={ui.phase === ph} className={ui.phase === ph ? 'on' : ''} onClick={() => setUi({ phase: ph, scrub: null, pickFrom: false, cMode: ph === 'C' ? 'zones' : ui.cMode })}><span className="step">{i + 1}</span>{PHASE_LABEL[ph]}</button>)}
          </div>
          <div className="toolbar"><EntityChips ctx={ctx} /><span style={{ flex: 1 }} /><label className="inline muted"><input type="checkbox" checked={ui.snap} onChange={(e) => setUi({ snap: e.target.checked })} /> 영역 중앙에 맞추기</label></div>
          <div className="court-hint"><MousePointerClick size={14} color="var(--mint-strong)" />{ui.entity && <b>{PLAYER_LABEL[ui.entity]}</b>}{sel && (ui.phase === 'B' || (ui.phase === 'D' && ui.dMode === 'after')) && <b>· 이벤트 {(p.events.indexOf(sel) >= 0 ? p.events.indexOf(sel) : p.afterEvents.indexOf(sel)) + 1}</b>}<span>{hint}</span></div>
          <div className="court-stage">
            <Court state={state} ourGrid={p.grids.our} oppGrid={p.grids.opp} answerGrid={answerGrid} zoneClass={zoneClass} selectedZone={ui.zone} selectedEntity={ui.entity} paths={paths} markers={markers} onCourt={onCourt} onZone={onZone} onEntity={(id) => setUi({ entity: id })} />
          </div>
          {(ui.phase === 'B' || (ui.phase === 'D' && ui.dMode === 'after')) && (
            <div className="playbar">
              <button className="small" onClick={() => previewRange(ui.phase === 'D' ? rep?.tFeedback ?? 0 : 0, ui.phase === 'D' ? rep?.afterEnd ?? 0 : preEnd)}><Play size={13} />이 단계 재생</button>
              <input type="range" min={0} max={Math.max(1, scrubMax)} step={10} value={scrubNow} onChange={(e) => setUi({ scrub: Number(e.target.value) })} aria-label="재생 위치" />
              <span className="time">{(scrubNow / 1000).toFixed(2)}s</span>
              <button className="small ghost" onClick={() => setUi({ scrub: null })}><SkipForward size={13} />{ui.phase === 'B' ? '질문 시점' : '끝'}</button>
            </div>
          )}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head"><h2>{PANEL_TITLE[ui.phase]}</h2></div>
        <div className="panel-body">
          <ProblemInfo ctx={ctx} />
          {ui.phase === 'A' && <PhaseA ctx={ctx} />}
          {ui.phase === 'B' && (
            <>
              <Section title="이벤트 목록" extra={<span className="faint">{p.events.length}개</span>}><EventList ctx={ctx} listKey="events" plan={plan} onPreview={previewRange} /></Section>
              <AskAt ctx={ctx} />
            </>
          )}
          {ui.phase === 'C' && <PhaseC ctx={ctx} />}
          {ui.phase === 'D' && <PhaseD ctx={ctx} onPreview={previewRange} />}
        </div>
        <details className="panel-foot">
          <summary className="vstatus" style={{ listStyle: 'none' }}>
            <span className={`dotc ${errs.length ? 'e' : 'ok'}`} />
            <b>{errs.length ? `검증 오류 ${errs.length}` : '검증 오류 없음'}</b>
            {warns.length > 0 && <span className="badge w">경고 {warns.length}</span>}
            <span style={{ flex: 1 }} /><span className="faint">펼쳐서 보기</span>
          </summary>
          <div className="issues">{issues.length === 0 ? <div className="muted">문제 없음</div> : issues.map((i, k) => (
            <div key={k} className={`i ${i.level}`} onClick={() => i.eventId && setUi({ eventId: i.eventId, phase: p.events.some((e) => e.id === i.eventId) ? 'B' : 'D', dMode: 'after' })}>
              {i.level === 'error' ? <CircleX size={13} /> : <TriangleAlert size={13} />}<span>{i.message}</span>
            </div>
          ))}</div>
        </details>
      </section>
    </>
  )
}

const PANEL_TITLE: Record<Phase, string> = { A: '초기 배치 설정', B: '타구 및 이동 설정', C: '정답 설정', D: '최종 대형 설정' }

/** B·D(후속) 단계 코트 클릭: 선수 → 이동 이벤트, 셔틀 → 타구 이벤트(선택한 이벤트가 있으면 그 도착 위치를 고침) */
function onTimelineClick(ctx: Ctx, key: 'events' | 'afterEvents', raw: Pt, plan: Plan | null, endT: number) {
  const { p, ui, setUi, edit } = ctx
  const sel = findEvent(p, ui.eventId)
  const inList = sel && p[key].some((e) => e.id === sel.id)
  if (ui.entity && ui.entity !== 'shuttle') {
    const id = ui.entity
    const pt = snapPt(raw, p, ui.snap)
    if (!sideOk(id, pt)) return alert(`${PLAYER_LABEL[id]}는 ${id === 'me' || id === 'partner' ? '우리' : '상대'} 코트에만 갈 수 있습니다`)
    if (inList && sel.kind === 'move' && sel.player === id) {
      const from = plan ? posAt(plan.tracks, plan.start, id, plan.items.find((i) => i.id === sel.id)?.t0 ?? endT) : null
      edit((q) => { const e = q[key].find((x) => x.id === sel.id); if (e && e.kind === 'move') { e.to = pt; if (from) e.durationMs = moveMs(from, pt) } })
      return
    }
    const from = plan ? posAt(plan.tracks, plan.start, id, endT) : pt
    const ev = newMove(id, from, pt, p[key].length > 0)
    edit((q) => { q[key].push(ev) })
    setUi({ eventId: ev.id })
    return
  }
  if (ui.entity === 'shuttle' || !ui.entity) {
    const pt = raw
    if (inList && (sel.kind === 'shot' || sel.kind === 'shuttle')) {
      edit((q) => { const e = q[key].find((x) => x.id === sel.id); if (!e) return; if (e.kind === 'shot' && ui.pickFrom) e.from = pt; else if (e.kind !== 'move') e.to = pt })
      if (ui.pickFrom) setUi({ pickFrom: false })
      return
    }
    if (ui.entity !== 'shuttle') return
    const ev = newShot(nearestPlayer(plan, endT), pt, ui.lastShot, false)
    edit((q) => { q[key].push(ev) })
    setUi({ eventId: ev.id })
  }
}

function ProblemInfo({ ctx }: { ctx: Ctx }) {
  const { doc, p, edit, setUi } = ctx
  const sc = doc.scenarios.find((s) => s.id === p.scenarioId)
  const idx = sc?.problemIds.indexOf(p.id) ?? -1
  const setGrid = (k: 'our' | 'opp' | 'answer', v: Grid) => {
    if (k === 'answer' && v !== p.grids.answer) {
      const cur = Object.keys(answersOf(p, p.grids.answer)).length
      const other = Object.keys(answersOf(p, v)).length
      if (cur && !confirm(`정답 선택 영역을 ${p.grids.answer} → ${v}분할로 바꿉니다.\n\n· ${p.grids.answer}분할 정답·피드백 ${cur}개는 지우거나 변환하지 않고 보존합니다(다시 ${p.grids.answer}분할로 바꾸면 복원).\n· ${v}분할 데이터: ${other ? `${other}개(이전에 작성한 것)` : '없음 — 새로 작성'}\n· 6분할과 9분할의 같은 번호는 서로 다른 위치입니다.\n· 선수·셔틀 좌표는 바뀌지 않습니다.`)) return
      setUi({ zone: null })
    }
    edit((q) => { q.grids[k] = v })
  }
  return (
    <>
    <OriginInfo ctx={ctx} />
    <Section title={<>문제 정보 <span className="faint">{String(idx + 1).padStart(2, '0')} · {p.link.mode === 'continued' ? '연속' : '독립'}</span></>} open={!p.prompt} extra={!p.prompt ? <span className="badge e">질문 없음</span> : undefined}>
      <div className="inline">
        <label className="field" style={{ flex: 1 }}><span>문제 ID</span><input type="text" defaultValue={p.id} key={p.id} onBlur={(e) => {
          const v = e.target.value.trim()
          if (!v || v === p.id) return
          if (doc.problems[v]) { alert('이미 있는 ID입니다'); e.target.value = p.id; return }
          ctx.renameProblem(p.id, v)
        }} /></label>
      </div>
      <Text label="문제 제목" value={p.title} onChange={(v) => edit((q) => { q.title = v })} />
      <Text label="경기 상황 설명" value={p.situation} area onChange={(v) => edit((q) => { q.situation = v })} />
      <Text label="사용자에게 보여 줄 질문" value={p.prompt} area onChange={(v) => edit((q) => { q.prompt = v })} />
      <Text label="학습 목표" value={p.goal} onChange={(v) => edit((q) => { q.goal = v })} />
      <Text label="힌트(선택)" value={p.hint} onChange={(v) => edit((q) => { q.hint = v })} />
      <div className="flabel">코트 분할</div>
      <div className="kv">
        <span className="muted">우리 팀 배치</span><Seg value={p.grids.our} options={[[6, '6분할'], [9, '9분할']]} onChange={(v) => setGrid('our', v)} />
        <span className="muted">상대 팀 배치</span><Seg value={p.grids.opp} options={[[6, '6분할'], [9, '9분할']]} onChange={(v) => setGrid('opp', v)} />
        <span className="muted">정답 선택 영역</span><Seg testid="answer-grid" value={p.grids.answer} options={[[6, '6분할'], [9, '9분할']]} onChange={(v) => setGrid('answer', v)} />
      </div>
      {p.notes && <div className="note warn">{p.notes}</div>}
      <Text label="제작 메모" value={p.notes ?? ''} area onChange={(v) => edit((q) => { q.notes = v })} />
    </Section>
    </>
  )
}

function StatusBadge({ p }: { p: Problem }) {
  const st = problemStatus(p)
  if (p.sample) return null
  const cls = st === 'product' ? 'gray' : st === 'edited' ? 'mint' : st === 'new' ? 'ok' : 'e'
  return <span className={`badge ${cls}`} data-testid="problem-status">{STATUS_LABEL[st]}</span>
}

/** 제품에서 가져온 문제: 출처·검토 필요 항목·원본 되돌리기 */
function OriginInfo({ ctx }: { ctx: Ctx }) {
  const { p, edit } = ctx
  const o = p.origin
  if (!o) return null
  const st = problemStatus(p)
  const revert = async () => {
    if (!confirm('이 문제의 편집 내용을 버리고 제품 원본 변환 상태로 되돌립니다.')) return
    const { snap } = await loadProductSnapshot()
    const d2 = revertToProduct(ctx.doc, p.id, snap)
    if (!d2) return alert('제품 원본에서 이 문제를 찾을 수 없습니다')
    edit((_q, d) => { d.problems[p.id] = d2.problems[p.id]! })
  }
  return (
    <Section title={<>제품 출처 <span className="faint">{o.stageId} · 상황 {o.situationNo}</span></>} open={st !== 'edited'} extra={<StatusBadge p={p} />}>
      <div className="faint">원본 backend/app/modules/tutorial/content/{o.stageId}.json · 가져온 시각 {new Date(o.importedAt).toLocaleString('ko-KR')}</div>
      {st === 'edited' && <div className="note ok">제품 원본에서 수정했습니다 — 제품 반영 시 이 상황을 교체하는 후보입니다</div>}
      {st === 'removed' && <div className="note bad">최근 가져오기에서 제품에 없던 문제입니다(지우지 않고 표시만)</div>}
      {o.review.length > 0 && (
        <div className="stack" style={{ gap: 4 }}>
          <div className="flabel">검토 필요(원본에 없어 비워 두었거나 기본값을 쓴 정보)</div>
          {o.review.map((r) => <div key={r} className="note warn" style={{ padding: '4px 8px' }}>{r}</div>)}
        </div>
      )}
      {st === 'edited' && <button className="small" onClick={() => void revert()}>제품 원본으로 되돌리기</button>}
    </Section>
  )
}

function StateRows({ ctx, state, onSet, editable }: { ctx: Ctx; state: State; onSet: (id: EntityId, pt: Pt) => void; editable: boolean }) {
  const { p, ui, setUi } = ctx
  return (
    <div className="stack" style={{ gap: 5 }}>
      {ENTITIES.map((id) => {
        const pt = id === 'shuttle' ? state.shuttle : state[id]
        const side = id === 'shuttle' ? sideOf(pt) : id === 'me' || id === 'partner' ? 'our' : 'opp'
        const gg = side === 'our' ? p.grids.our : p.grids.opp
        return (
          <div key={id} className="stack" style={{ gap: 4 }}>
            <div className={`srow${ui.entity === id ? ' sel' : ''}`} onClick={() => setUi({ entity: id })}>
              <span className="swatch" style={{ background: id === 'shuttle' ? '#fff' : ENTITY_COLOR[id] }} /><span className="who">{PLAYER_LABEL[id]}</span><span className="where">{ptLabel(pt, p.grids.our, p.grids.opp)}</span>
            </div>
            {editable && ui.entity === id && (
              <div className="inline" style={{ paddingLeft: 4 }}>
                <span className="faint">번호로 놓기 · {side === 'our' ? '우리' : '상대'} {gg}분할</span>
                <div className="numgrid" style={{ gridTemplateColumns: `repeat(${gg}, 1fr)`, width: '100%' }}>{zoneNumbers(gg).map((z) => <button key={z} onClick={() => onSet(id, zoneCenter(z, side, gg))}>{z}</button>)}</div>
                {id === 'shuttle' && <button className="small" onClick={() => onSet(id, { x: pt.x, y: 1 - pt.y })}>반대 코트로</button>}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function ShuttleFields({ s, onChange }: { s: State['shuttle']; onChange: (patch: Partial<State['shuttle']>) => void }) {
  return (
    <div className="stack">
      <div className="inline"><span className="flabel">셔틀 높이</span><Num value={s.h} step={0.1} onChange={(v) => onChange({ h: v })} suffix="m" />
      <label className="inline muted"><input type="checkbox" checked={!!s.hidden} onChange={(e) => onChange({ hidden: e.target.checked })} /> 숨김</label></div>
      <Seg full value={s.status} options={[['ready', '타구 대기'], ['receivable', '받아칠 수 있음'], ['down', '바닥(랠리 종료)']] as [ShuttleStatus, string][]} onChange={(v) => onChange({ status: v })} />
    </div>
  )
}

function PhaseA({ ctx }: { ctx: Ctx }) {
  const { doc, p, edit, setUi, start } = ctx
  const sc = doc.scenarios.find((s) => s.id === p.scenarioId)!
  const i = sc.problemIds.indexOf(p.id)
  const prevId = i > 0 ? sc.problemIds[i - 1] : null
  if (p.link.mode === 'continued') {
    return (
      <Section title="초기 배치 — 이전 문제에서 승계">
        <div className="note ok">이전 문제({doc.problems[p.link.prevId ?? '']?.title ?? '없음'})의 최종 상태를 그대로 씁니다. 이전 문제의 최종 상태를 고치면 여기에 바로 반영됩니다.</div>
        {start ? <StateRows ctx={ctx} state={start} onSet={() => {}} editable={false} /> : <div className="note bad">이전 문제를 찾을 수 없습니다</div>}
        <div className="btnrow">
          {p.link.prevId && <button className="soft" onClick={() => setUi({ pid: p.link.prevId, phase: 'D', dMode: 'final' })}>이전 문제 최종 상태 편집</button>}
          <button onClick={() => { if (confirm('연결을 끊고 독립 문제로 바꿉니다. 지금 이어받은 상태를 초기 상태로 복사합니다(이후 이전 문제를 고쳐도 반영되지 않음).')) ctx.unlink(p.id) }}>독립 문제로 전환</button>
        </div>
      </Section>
    )
  }
  const init = p.initial ?? defaultState()
  const set = (id: EntityId, pt: Pt) => edit((q) => { q.initial ??= defaultState(); if (id === 'shuttle') q.initial.shuttle = { ...q.initial.shuttle, ...pt }; else q.initial[id] = pt })
  return (
    <Section title="초기 배치(독립 문제)">
      <div className="faint">선수·셔틀을 고르고 코트를 누르거나 번호 버튼 · 단축키 <kbd>1</kbd>–<kbd>4</kbd> <kbd>S</kbd></div>
      <StateRows ctx={ctx} state={init} onSet={set} editable />
      <ShuttleFields s={init.shuttle} onChange={(patch) => edit((q) => { q.initial ??= defaultState(); q.initial.shuttle = { ...q.initial.shuttle, ...patch } })} />
      <div className="btnrow">
        {prevId && <button className="small" onClick={() => { const s = inheritedState({ ...doc, problems: { ...doc.problems, [p.id]: { ...p, link: { mode: 'continued', prevId } } } }, p.id); if (s) edit((q) => { q.initial = structuredClone(s) }) }}>앞 문제 최종 상태 복사</button>}
        {prevId && <button className="small" onClick={() => { if (confirm('앞 문제와 연결해 연속 문제로 바꿉니다. 지금 초기 상태 대신 앞 문제 최종 상태를 이어받습니다.')) ctx.linkPrev(p.id) }}>앞 문제와 연결(연속)</button>}
        <button className="small ghost" onClick={() => edit((q) => { q.initial = defaultState() })}>기본 배치로</button>
      </div>
    </Section>
  )
}

function AskAt({ ctx }: { ctx: Ctx }) {
  const { p, edit, plan } = ctx
  const a = p.askAt
  return (
    <Section title={<>질문 시점 {a ? '' : <span className="badge e">미설정</span>}</>}>
      <div className="field"><span>재생을 멈추고 위치를 물을 시점</span>
        <select style={{ width: '100%' }} value={a ? a.eventId ?? '__end' : ''} onChange={(e) => edit((q) => { q.askAt = e.target.value === '' ? null : { eventId: e.target.value === '__end' ? null : e.target.value, progress: e.target.value === '__end' ? 1 : q.askAt?.progress ?? 1 } })}>
          <option value="">(미설정)</option>
          <option value="__end">모든 이벤트가 끝난 뒤</option>
          {p.events.map((ev, i) => <option key={ev.id} value={ev.id}>{i + 1}번 이벤트 진행 중/끝</option>)}
        </select>
      </div>
      {a?.eventId && (
        <div className="inline">
          <span className="flabel">진행률</span>
          <input type="range" style={{ flex: 1 }} min={0} max={100} step={5} value={Math.round(a.progress * 100)} onChange={(e) => edit((q) => { if (q.askAt) q.askAt.progress = Number(e.target.value) / 100 })} />
          <b style={{ minWidth: 38, textAlign: 'right' }}>{Math.round(a.progress * 100)}%</b>
        </div>
      )}
      {a?.eventId && (
        <div className="seg full">
          {[0, 50, 100].map((v) => <button key={v} className={Math.round(a.progress * 100) === v ? 'on' : ''} onClick={() => edit((q) => { if (q.askAt) q.askAt.progress = v / 100 })}>{v === 0 ? '시작' : v === 100 ? '끝' : '중간'}</button>)}
        </div>
      )}
      <div className="faint">질문 시각 {plan?.askTime != null ? `${(plan.askTime / 1000).toFixed(2)}초` : '—'} · 그 순간의 위치·진행 상태 그대로 정지, 선택 뒤 남은 이벤트 이어서 재생('나'는 사용자 선택이 대신함)</div>
    </Section>
  )
}

function PhaseC({ ctx }: { ctx: Ctx }) {
  const { p, ui, setUi, edit } = ctx
  const g = p.grids.answer
  const key = String(g) as '6' | '9'
  const ans = answersOf(p)
  const z = ui.zone
  const za = z ? ans[String(z)] : undefined
  const setZ = (fn: (a: NonNullable<typeof za>) => void) => z && edit((q) => { const a = (q.answers[key][String(z)] ??= { verdict: null, feedback: '' }); fn(a) })
  const corrects = correctZones(p)
  return (
    <>
      <Section title={<>정답 선택 영역 <span className="badge mint">{g}분할</span></>} extra={<span className="faint">정답 {corrects.length}개{corrects.length > 1 ? ' · 복수' : ''}</span>}>
        <div className="zone-grid" style={{ gridTemplateColumns: `repeat(${g === 6 ? 2 : 3}, 1fr)` }} data-testid="zone-buttons">
          {zoneNumbers(g).map((n) => { const v = ans[String(n)]?.verdict; return <button key={n} className={`${v ? `v-${v}` : ''}${z === n ? ' on' : ''}`} onClick={() => setUi({ zone: n, cMode: 'zones' })}>{n}<small>{v ? VERDICT_LABEL[v] : '미입력'}</small></button> })}
        </div>
        <div className="inline">
          <button className="small" onClick={() => edit((q) => { for (const n of zoneNumbers(g)) { const a = (q.answers[key][String(n)] ??= { verdict: null, feedback: '' }); if (!a.verdict) a.verdict = 'wrong' } })}>빈 칸 모두 오답</button>
          <span className="faint">영역 선택: 코트·버튼·숫자키</span>
        </div>
        {z ? (
          <div className="stack" style={{ borderTop: '1px solid var(--border-soft)', paddingTop: 10 }}>
            <div className="flabel">{z}번 위치 판정</div>
            <div className="verdicts" data-testid="verdicts">
              {(['correct', 'near', 'wrong'] as Verdict[]).map((v) => <button key={v} className={za?.verdict === v ? `v-${v}` : ''} onClick={() => setZ((a) => { a.verdict = v })}>{VERDICT_LABEL[v]}</button>)}
            </div>
            <Text label="이 위치를 골랐을 때 피드백" area value={za?.feedback ?? ''} onChange={(v) => setZ((a) => { a.feedback = v })} placeholder="예: 너무 앞쪽에 위치했습니다." />
            <div className="field"><span>'나'가 이동할 위치</span>
              <div className="seg full">
                <button className={!za?.target && ui.cMode !== 'target' ? 'on' : ''} onClick={() => { setZ((a) => { a.target = null }); setUi({ cMode: 'zones' }) }}>영역 중앙(기본)</button>
                <button className={ui.cMode === 'target' || za?.target ? 'on' : ''} onClick={() => setUi({ cMode: 'target' })}>세부 좌표(코트 클릭)</button>
              </div>
              {za?.target && <span className="faint">지정 좌표 ({za.target.x.toFixed(2)}, {za.target.y.toFixed(2)})</span>}
            </div>
            <div className="field"><span>이 위치 전용 대응 대형 <span className="faint">(없으면 공통 권장 대형)</span></span>
              <div className="inline">
                <button className={`small${ui.cMode === 'zoneFormation' ? ' on' : ''}`} onClick={() => setUi({ cMode: 'zoneFormation', entity: ui.entity && ui.entity !== 'shuttle' ? ui.entity : 'partner' })}>선수 고르고 코트 클릭으로 배치</button>
                {za?.formation && <button className="small danger" onClick={() => setZ((a) => { a.formation = null })}>대응 대형 지우기</button>}
                {za?.formation && <span className="muted">{Object.keys(za.formation).map((k) => PLAYER_LABEL[k as PlayerId]).join(', ')}</span>}
              </div>
            </div>
          </div>
        ) : <div className="note">영역을 고르면 그 위치의 판정·피드백을 편집합니다</div>}
      </Section>
      <Section title="공통 권장 대형">
        <div className="faint">정답 공개 때 점선 원으로 표시 · 선수를 고르고 코트 클릭</div>
        <div className="btnrow">
          <button className={`small${ui.cMode === 'recommended' ? ' on' : ''}`} onClick={() => setUi({ cMode: 'recommended', entity: ui.entity && ui.entity !== 'shuttle' ? ui.entity : 'me' })}>코트 클릭 = 권장 위치</button>
          {corrects[0] && <button className="small" onClick={() => edit((q) => { q.recommended = { ...q.recommended, me: zoneAnswer(q, corrects[0]!)?.target ?? zoneCenter(corrects[0]!, 'our', g) } })}>'나' = 첫 정답 위치</button>}
          {ctx.plan?.frozen && <button className="small" onClick={() => edit((q) => { const f: Formation = {}; for (const id of PLAYERS) f[id] = ctx.plan!.frozen![id]; q.recommended = { ...f, ...q.recommended } })}>빈 선수는 질문 시점 위치로</button>}
          <button className="small danger" onClick={() => edit((q) => { q.recommended = {} })}>지우기</button>
        </div>
        <div className="faint">{PLAYERS.map((id) => `${PLAYER_LABEL[id]}: ${p.recommended[id] ? ptLabel(p.recommended[id], p.grids.our, p.grids.opp).split(' (')[0] : '—'}`).join(' · ')}</div>
        <div className="inline"><span className="flabel">선택 위치 이동 시간</span><Num value={p.choiceMoveMs} min={50} onChange={(v) => edit((q) => { q.choiceMoveMs = v })} suffix="ms" /></div>
      </Section>
      <Section title="전체 위치 표(빠른 입력)" open={false}>
        <table className="answers"><tbody>
          {zoneNumbers(g).map((n) => {
            const a = ans[String(n)]
            return (
              <tr key={n}><td><b>{n}</b></td>
                <td><select value={a?.verdict ?? ''} onChange={(e) => edit((q) => { const x = (q.answers[key][String(n)] ??= { verdict: null, feedback: '' }); x.verdict = (e.target.value || null) as Verdict | null })}><option value="">—</option><option value="correct">정답</option><option value="near">근접</option><option value="wrong">오답</option></select></td>
                <td style={{ width: '70%' }}><input type="text" value={a?.feedback ?? ''} onChange={(e) => edit((q) => { const x = (q.answers[key][String(n)] ??= { verdict: null, feedback: '' }); x.feedback = e.target.value })} /></td></tr>
            )
          })}
        </tbody></table>
        <div className="faint">{g === 6 ? 9 : 6}분할 데이터 {Object.keys(answersOf(p, g === 6 ? 9 : 6)).length}개 보존 중</div>
      </Section>
    </>
  )
}

function PhaseD({ ctx, onPreview }: { ctx: Ctx; onPreview: (t0: number, t1: number) => void }) {
  const { doc, p, ui, setUi, edit, rep, plan, start } = ctx
  const nexts = Object.values(doc.problems).filter((q) => q.link.mode === 'continued' && q.link.prevId === p.id)
  const repEndState = rep?.afterEnd != null ? toState(sampleAt(rep.tracks, rep.start, rep.afterEnd)) : null
  const rc = representativeChoice(p)
  const build = () => {
    const base = structuredClone(repEndState ?? plan?.frozen ?? start ?? defaultState())
    for (const id of PLAYERS) { const f = p.recommended[id]; if (f) base[id] = f }
    if (rc != null && !p.recommended.me) base.me = zoneAnswer(p, rc)?.target ?? zoneCenter(rc, 'our', p.grids.answer)
    edit((q) => { q.final = base })
  }
  const shuttleNow = rep ? shuttleAt(rep.tracks, rep.start, rep.afterEnd ?? 0) : null
  return (
    <>
      <div style={{ marginBottom: 10 }}><Seg full value={ui.dMode} options={[['final', '대표 최종 대형'], ['after', '정답 공개 뒤 후속 이벤트']]} onChange={(v) => setUi({ dMode: v, scrub: null, eventId: null })} /></div>
      {ui.dMode === 'after' ? (
        <Section title="후속 이벤트" extra={<span className="faint">사용자 선택·피드백 뒤 재생</span>}>
          {rc == null && <div className="note warn">정답 위치가 없어 대표 흐름을 계산할 수 없습니다(3 정답 설정 단계에서 정답을 정하세요)</div>}
          <EventList ctx={ctx} listKey="afterEvents" plan={rep} onPreview={onPreview} />
        </Section>
      ) : (
        <Section title={<>대표 최종 대형 {p.final ? <span className="badge ok">설정됨</span> : <span className="badge w">없음</span>}</>}>
          <div className="faint">다음 문제로 넘어가기 전 모든 선수·셔틀이 이 대형으로 이동(애니메이션) · 연속 문제는 여기서 시작 · 사용자 선택과 무관</div>
          {nexts.length > 0 ? <div className="note ok">다음 문제 「{nexts.map((q) => q.title).join(', ')}」가 이 상태를 이어받습니다</div> : <div className="faint">이 문제를 잇는 연속 문제가 없습니다</div>}
          <div className="btnrow">
            <button className="soft" onClick={build}>{p.final ? '다시 만들기' : '만들기'}(후속 끝 상태 + 권장 대형 + 첫 정답 위치)</button>
            {repEndState && <button className="small" onClick={() => edit((q) => { q.final = structuredClone(repEndState) })}>후속 이벤트 끝 상태 그대로</button>}
            {p.final && <button className="small danger" onClick={() => { if (confirm(nexts.length ? `다음 문제 ${nexts.length}개가 이 최종 대형을 이어받습니다. 지우면 대표 정답 기준 끝 상태를 이어받게 됩니다. 지울까요?` : '최종 대형을 지울까요?')) edit((q) => { q.final = null }) }}>지우기</button>}
          </div>
          {p.final && <StateRows ctx={ctx} state={p.final} editable onSet={(id, pt) => edit((q) => { if (!q.final) return; if (id === 'shuttle') q.final.shuttle = { ...q.final.shuttle, ...pt }; else q.final[id] = pt })} />}
          {p.final && <ShuttleFields s={p.final.shuttle} onChange={(patch) => edit((q) => { if (q.final) q.final.shuttle = { ...q.final.shuttle, ...patch } })} />}
          {p.final && shuttleNow && Math.hypot(shuttleNow.x - p.final.shuttle.x, shuttleNow.y - p.final.shuttle.y) > 0.01 && <div className="note warn">최종 셔틀 위치가 후속 이벤트 끝 위치와 다릅니다 — 최종 이동 애니메이션으로 옮겨집니다</div>}
          <div className="inline"><span className="flabel">최종 대형 이동 시간</span><Num value={p.finalMoveMs} min={50} onChange={(v) => edit((q) => { q.finalMoveMs = v })} suffix="ms" /></div>
          <button className="primary block" onClick={() => ctx.addContinuedAfter(p.id)}>+ 이 상태에서 이어지는 연속 문제 추가</button>
        </Section>
      )}
    </>
  )
}
