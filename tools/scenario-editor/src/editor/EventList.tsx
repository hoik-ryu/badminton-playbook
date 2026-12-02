// 이벤트 목록 편집(타임라인 편집기 대신): 추가·삭제·순서·동시 실행·지연·재생 시간·이벤트 단위 미리보기
import { ArrowDown, ArrowUp, Play, Plus, Trash2 } from 'lucide-react'

import { moveMs, posAt, SHOT_PRESET, type Item, type Plan } from '../engine/engine'
import { newShot, uid } from '../model/ops'
import type { GameEvent, PlayerId, ShotEvent, ShotType } from '../model/types'
import { PLAYER_LABEL, PLAYERS, SHOT_LABEL } from '../model/types'
import { ENTITY_COLOR } from './Court'
import { findEvent, nearestPlayer, type Ctx } from './state'
import { Num, ptLabel, Seg } from './ui'

const SHOT_TYPES: ShotType[] = ['clear', 'drop', 'smash', 'drive', 'hairpin', 'lift', 'push', 'serve', 'none']

export function summary(ev: GameEvent, ctx: Ctx) {
  const { p } = ctx
  const where = (pt: { x: number; y: number } | null) => (pt ? ptLabel(pt, p.grids.our, p.grids.opp).split(' (')[0] : '도착 미지정')
  if (ev.kind === 'shot') return `${ev.hitter ? PLAYER_LABEL[ev.hitter] : '타구자?'} ${ev.shotType ? SHOT_LABEL[ev.shotType] : '종류?'} → ${where(ev.to)}${ev.after === 'grounded' ? ' (바닥)' : ''}`
  if (ev.kind === 'move') return `${PLAYER_LABEL[ev.player]} 이동 → ${where(ev.to)}`
  return `셔틀 상태 → ${where(ev.to)} · ${ev.status}`
}

export function EventList({ ctx, listKey, plan, onPreview }: { ctx: Ctx; listKey: 'events' | 'afterEvents'; plan: Plan | null; onPreview: (t0: number, t1: number) => void }) {
  const { p, ui, setUi, edit } = ctx
  const list = p[listKey]
  const items: Item[] = plan?.items.filter((i) => (listKey === 'events' ? i.phase === 'pre' : i.phase === 'after')) ?? []
  const issues = plan?.issues ?? []
  const endT = items.reduce((m, i) => Math.max(m, i.t1), listKey === 'events' ? 0 : plan?.tFeedback ?? 0)
  const sel = findEvent(p, ui.eventId)

  const add = (ev: GameEvent) => { edit((q) => { q[listKey].push(ev) }); setUi({ eventId: ev.id }) }
  const addShot = () => {
    const hitter = nearestPlayer(plan, endT)
    const ev = newShot(hitter, null, ui.lastShot, false)
    add(ev)
    setUi({ eventId: ev.id, entity: 'shuttle', pickFrom: false })
  }
  const addMove = () => {
    const player: PlayerId = ui.entity && ui.entity !== 'shuttle' ? ui.entity : 'partner'
    add({ id: uid('e'), kind: 'move', withPrev: list.length > 0, delayMs: 0, durationMs: 600, player, to: null })
    setUi({ entity: player })
  }
  const addShuttle = () => add({ id: uid('e'), kind: 'shuttle', withPrev: false, delayMs: 0, durationMs: 500, to: null, h: 1.0, status: 'ready' })
  const patch = (id: string, fn: (e: GameEvent) => void) => edit((q) => { const e = q[listKey].find((x) => x.id === id); if (e) fn(e) })
  const move = (i: number, d: -1 | 1) => edit((q) => { const l = q[listKey]; const j = i + d; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j]!, l[i]!] })
  const remove = (id: string) => edit((q) => {
    q[listKey] = q[listKey].filter((x) => x.id !== id)
    if (q.askAt?.eventId === id) q.askAt = { eventId: null, progress: 1 }
  })

  return (
    <div className="stack">
      <div className="btnrow">
        <button className="primary small" onClick={addShot} title="셔틀이 선택되고, 코트를 누르면 도착 위치가 됩니다"><Plus size={13} />타구</button>
        <button className="small" onClick={addMove} title="선택한 선수 이동 — 코트를 누르면 도착 위치"><Plus size={13} />선수 이동</button>
        <button className="small ghost" onClick={addShuttle} title="셔틀 줍기·서브 준비 등 명시적인 셔틀 위치·상태 변경"><Plus size={13} />셔틀 상태</button>
      </div>
      {list.length === 0 && <div className="note">선수를 고르고 코트를 누르면 이동, 셔틀을 고르고 누르면 타구가 추가됩니다</div>}
      <div className="evlist">
        {list.map((ev, i) => {
          const it = items.find((x) => x.id === ev.id)
          const bad = issues.filter((x) => x.eventId === ev.id)
          const isSel = ui.eventId === ev.id
          const color = ev.kind === 'move' ? ENTITY_COLOR[ev.player] : ev.kind === 'shot' && ev.hitter ? ENTITY_COLOR[ev.hitter] : '#c4c9d1'
          const [title, meta] = cardText(ev, ctx)
          const isAsk = listKey === 'events' && p.askAt?.eventId === ev.id
          return (
            <div key={ev.id} className={`ev${isSel ? ' sel' : ''}${ev.withPrev && i > 0 ? ' with' : ''}${bad.some((b) => b.level === 'error') ? ' issue' : ''}`} data-testid={`ev-${i}`}>
              <div className="head" onClick={() => setUi({ eventId: isSel ? null : ev.id, entity: ev.kind === 'move' ? ev.player : 'shuttle', pickFrom: false })}>
                <span className="idx">{String(i + 1).padStart(2, '0')}</span>
                <span className="swatch" style={{ background: color }} />
                <span className="ttl"><b>{title}</b><span>{meta} · {ev.durationMs}ms{ev.withPrev && i > 0 ? ' · 동시' : ''}{it ? ` · ${(it.t0 / 1000).toFixed(2)}–${(it.t1 / 1000).toFixed(2)}s` : ''}</span></span>
                {isAsk && <span className="badge mint">질문</span>}
                {bad.length > 0 && <span className={`dotc ${bad.some((b) => b.level === 'error') ? 'e' : 'w'}`}>{bad.length}</span>}
              </div>
              {isSel && (
                <div className="detail">
                  <div className="timing">
                    <span className="flabel">지연</span><Num value={ev.delayMs} onChange={(v) => patch(ev.id, (x) => { x.delayMs = v })} suffix="ms" />
                    <span className="flabel">시간</span><Num value={ev.durationMs} min={50} onChange={(v) => patch(ev.id, (x) => { x.durationMs = v })} suffix="ms" />
                  </div>
                  <label className="inline muted"><input type="checkbox" disabled={i === 0} checked={ev.withPrev && i > 0} onChange={(e) => patch(ev.id, (x) => { x.withPrev = e.target.checked })} /> 앞과 동시(같은 묶음)</label>
                  {sel && <EventDetail ctx={ctx} ev={sel} listKey={listKey} plan={plan} t0={it?.t0 ?? 0} />}
                  {bad.map((b, k) => <div key={k} className={`note ${b.level === 'error' ? 'bad' : 'warn'}`}>{b.message}</div>)}
                  <div className="btnrow">
                    <button className="small" onClick={() => it && onPreview(it.t0, it.t1)} disabled={!it}><Play size={12} />이 이벤트</button>
                    {listKey === 'events' && <button className={`small${isAsk ? ' on' : ''}`} onClick={() => edit((q) => { q.askAt = { eventId: ev.id, progress: q.askAt?.eventId === ev.id ? q.askAt.progress : 1 } })}>여기서 질문</button>}
                    <span style={{ flex: 1 }} />
                    <button className="small icon" onClick={() => move(i, -1)} disabled={i === 0} aria-label="위로"><ArrowUp size={13} /></button>
                    <button className="small icon" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label="아래로"><ArrowDown size={13} /></button>
                    <button className="small danger" onClick={() => remove(ev.id)}><Trash2 size={12} />삭제</button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {list.length > 1 && <div className="faint">'앞과 동시'로 묶인 이벤트는 한 묶음 · 다음 묶음은 앞 묶음의 모든 이벤트가 끝난 뒤 시작</div>}
    </div>
  )
}

function cardText(ev: GameEvent, ctx: Ctx): [string, string] {
  const { p } = ctx
  const where = (pt: { x: number; y: number } | null) => (pt ? ptLabel(pt, p.grids.our, p.grids.opp).split(' (')[0].replace(/ (\d)분할 /, ' ') : '도착 미지정')
  if (ev.kind === 'shot') return [`${ev.hitter ? PLAYER_LABEL[ev.hitter] : '타구자?'} · ${ev.shotType ? SHOT_LABEL[ev.shotType] : '종류?'}`, `${ev.from ? where(ev.from) : '현재 셔틀'} → ${where(ev.to)}${ev.after === 'grounded' ? '(바닥)' : ''}`]
  if (ev.kind === 'move') return [`${PLAYER_LABEL[ev.player]} 이동`, `→ ${where(ev.to)}`]
  return ['셔틀 상태 변경', `→ ${where(ev.to)} · ${ev.status === 'ready' ? '타구 대기' : ev.status === 'down' ? '바닥' : '받아칠 수 있음'}`]
}

function EventDetail({ ctx, ev, listKey, plan, t0 }: { ctx: Ctx; ev: GameEvent; listKey: 'events' | 'afterEvents'; plan: Plan | null; t0: number }) {
  const { p, ui, setUi, edit } = ctx
  const patch = (fn: (e: GameEvent) => void) => edit((q) => { const e = q[listKey].find((x) => x.id === ev.id); if (e) fn(e) })
  if (ev.kind === 'shot') {
    const pr = SHOT_PRESET[ev.shotType ?? 'drive']
    return (
      <div className="stack">
        <div className="field"><span>타구자</span><Seg value={ev.hitter ?? ('' as never)} options={PLAYERS.map((id) => [id, PLAYER_LABEL[id]] as [PlayerId, string])} onChange={(v) => patch((e) => { (e as ShotEvent).hitter = v })} /></div>
        <div className="field"><span>타구 종류 <span className="faint">(재생 시간은 프리셋으로)</span></span>
          <div className="grid3" data-testid="shot-types">{SHOT_TYPES.map((t) => <button key={t} className={ev.shotType === t ? 'on' : ''} onClick={() => { patch((e) => { const s = e as ShotEvent; s.shotType = t; s.durationMs = SHOT_PRESET[t].ms; s.endH = null; s.arc = null }); setUi({ lastShot: t }) }}>{SHOT_LABEL[t]}</button>)}</div>
        </div>
        <div className="field"><span>도착 후</span><Seg full value={ev.after} options={[['receivable', '받아칠 수 있음'], ['grounded', '바닥(랠리 종료)']]} onChange={(v) => patch((e) => { (e as ShotEvent).after = v })} /></div>
        <div className="faint">출발 {ev.from ? ptLabel(ev.from, p.grids.our, p.grids.opp) : '자동(그 시점 실제 셔틀 위치)'} · 도착 {ptLabel(ev.to, p.grids.our, p.grids.opp)}</div>
        <div className="seg full">
          <button className={!ui.pickFrom ? 'on' : ''} onClick={() => setUi({ pickFrom: false, entity: 'shuttle' })}>클릭 = 도착 위치</button>
          <button className={ui.pickFrom ? 'on' : ''} onClick={() => setUi({ pickFrom: true, entity: 'shuttle' })}>클릭 = 출발 위치</button>
        </div>
        {ev.from && <button className="small ghost" onClick={() => patch((e) => { (e as ShotEvent).from = null })}>출발 위치 자동으로</button>}
        <details><summary className="muted">세부(궤적 높이·도착 높이)</summary>
          <div className="inline"><span className="muted">궤적 높이</span><Num value={ev.arc ?? null} step={0.1} placeholder={String(pr.arc)} onChange={(v) => patch((e) => { (e as ShotEvent).arc = v })} suffix="m" />
            <span className="muted">도착 높이</span><Num value={ev.endH ?? null} step={0.1} placeholder={String(pr.endH)} onChange={(v) => patch((e) => { (e as ShotEvent).endH = v })} suffix="m" /></div>
        </details>
      </div>
    )
  }
  if (ev.kind === 'move') {
    const from = plan ? posAt(plan.tracks, plan.start, ev.player, t0) : null
    return (
      <div className="stack">
        <div className="field"><span>이동 선수</span><Seg value={ev.player} options={PLAYERS.map((id) => [id, PLAYER_LABEL[id]] as [PlayerId, string])} onChange={(v) => { patch((e) => { if (e.kind === 'move') e.player = v }); setUi({ entity: v }) }} /></div>
        <div className="muted">출발: 그 시점 실제 위치 {from ? `(${ptLabel(from, p.grids.our, p.grids.opp)})` : ''} · 도착: {ptLabel(ev.to, p.grids.our, p.grids.opp)}</div>
        <div className="inline">
          <span className="muted">코트를 누르면 도착 위치가 바뀝니다</span>
          {from && ev.to && <button className="small" onClick={() => patch((e) => { e.durationMs = moveMs(from, ev.to!) })}>거리 기준 시간({moveMs(from, ev.to)}ms)</button>}
        </div>
      </div>
    )
  }
  return (
    <div className="stack">
      <div className="muted">도착: {ptLabel(ev.to, p.grids.our, p.grids.opp)} (코트 클릭)</div>
      <div className="inline"><span className="muted">높이</span><Num value={ev.h} step={0.1} onChange={(v) => patch((e) => { if (e.kind === 'shuttle') e.h = v })} suffix="m" />
        <Seg value={ev.status} options={[['ready', '타구 대기'], ['receivable', '받아칠 수 있음'], ['down', '바닥']]} onChange={(v) => patch((e) => { if (e.kind === 'shuttle') e.status = v })} /></div>
    </div>
  )
}
