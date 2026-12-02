// (CP-011) 교육 단계 공통 부품 — 디자인 기준: 동작 프리뷰(SCR-102-ST16–ST28, 사용자 확인 2026-12-02), 04 CMP-061–066.
// 같은 궤적 데이터(shots.ts)로 옆(CMP-062)·위 평면 시점을 그리고, 경기장 시점은 CMP-046(StadiumCourt)이 그립니다.
// 색은 승인 토큰(var(--color-*))만 씁니다.
import { Check, Eye, EyeOff, Gauge, Pause, Play, RotateCcw, SkipBack, SkipForward, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import { reduce, shotMs, TONES, type usePlayback, useClock } from './playback'

import { COURT_L, COURT_W, heightAtNet, NET_H, sample, sidePath, zoneName } from '../shots'
import type { ChoiceMark, PlayerId, Pt, Rect, ShotSpec, Technique, Tone, View } from '../types'
import { TECHNIQUE_LABEL } from '../types'

// ---------------- CMP-062 옆 시점(거리 m × 높이 m, 실제 비율) ----------------
const HMAX = 7.6
const Y = (h: number) => HMAX - h
export type SideItem = { shot: ShotSpec; t: number }
export function SideView({ items, showPath = true, compact = false, labels = true }: { items: SideItem[]; showPath?: boolean; compact?: boolean; labels?: boolean }) {
  const sw = compact ? 0.09 : 0.06
  return (
    <svg viewBox={`-0.6 ${compact ? 0.6 : -0.2} 14.6 ${compact ? 7.4 : 8.7}`} className="block h-full w-full" role="img" aria-label="옆에서 본 셔틀 궤적" data-cmp="CMP-062" data-view="side">
      <rect x={-0.6} y={Y(0)} width={14.6} height={0.5} fill="var(--color-court-surface)" />
      <line x1={0} x2={COURT_L} y1={Y(0)} y2={Y(0)} stroke="var(--color-court-line)" strokeWidth={0.08} />
      {[0.76, 4.72, 8.68, 12.64].map((d) => <line key={d} x1={d} x2={d} y1={Y(0) - 0.12} y2={Y(0) + 0.12} stroke="var(--color-court-line)" strokeWidth={0.06} />)}
      {[0, COURT_L].map((d) => <line key={d} x1={d} x2={d} y1={Y(0) - 0.25} y2={Y(0) + 0.2} stroke="var(--color-court-line)" strokeWidth={0.08} />)}
      <line x1={6.7} x2={6.7} y1={Y(0)} y2={Y(1.55)} stroke="var(--color-text-secondary)" strokeWidth={0.07} />
      <rect x={6.62} y={Y(NET_H)} width={0.16} height={0.76} fill="color-mix(in srgb, var(--color-text-primary) 18%, transparent)" />
      <line x1={6.6} x2={6.8} y1={Y(NET_H)} y2={Y(NET_H)} stroke="var(--color-bg-page)" strokeWidth={0.1} />
      {!compact && <line x1={0} x2={COURT_L} y1={Y(NET_H)} y2={Y(NET_H)} stroke="var(--color-text-secondary)" strokeWidth={0.03} strokeDasharray="0.12 0.16" opacity={0.6} />}
      {labels && !compact && (
        <g fontSize={0.42} fontWeight={700} fill="var(--color-text-secondary)">
          <text x={3.35} y={Y(0) + 0.42} textAnchor="middle" dominantBaseline="hanging">우리 편</text>
          <text x={10.05} y={Y(0) + 0.42} textAnchor="middle" dominantBaseline="hanging">상대 편</text>
          <text x={6.95} y={Y(NET_H) - 0.15} fontSize={0.34}>네트 1.55m</text>
        </g>
      )}
      {items.map(({ shot, t }, i) => {
        const pts = sidePath(shot, 48)
        const k = Math.max(1, Math.round(Math.min(1, t) * 48))
        const cur = sample(shot, Math.min(1, t))
        const d = (1 - cur.y) * COURT_L
        const tone: string = TONES[i % TONES.length] ?? TONES[0]
        const done = t >= 1
        const last = pts[pts.length - 1]!
        return (
          <g key={i} data-testid="side-shot" data-done={done ? 'true' : 'false'}>
            {showPath && <polyline points={pts.map((q) => `${q.d},${Y(q.h)}`).join(' ')} fill="none" stroke={tone} strokeOpacity={0.3} strokeWidth={sw} strokeDasharray={`${sw * 2} ${sw * 2}`} />}
            {t > 0 && <polyline points={pts.slice(0, k + 1).map((q) => `${q.d},${Y(q.h)}`).join(' ')} fill="none" stroke={tone} strokeWidth={sw * 1.4} strokeLinecap="round" strokeLinejoin="round" />}
            <circle cx={pts[0]!.d} cy={Y(pts[0]!.h)} r={compact ? 0.22 : 0.16} fill="var(--color-bg-page)" stroke={tone} strokeWidth={sw} />
            {done && <Cross x={last.d} y={Y(0)} c={tone} r={compact ? 0.32 : 0.24} w={sw * 1.4} />}
            {!done && <ellipse cx={d} cy={Y(0)} rx={0.32} ry={0.07} fill="var(--color-text-primary)" opacity={Math.max(0.08, 0.3 - cur.h * 0.035)} />}
            {!done && <ShuttleIcon x={d} y={Y(cur.h)} s={compact ? 1.4 : 1} dir={last.d > pts[0]!.d ? 1 : -1} />}
          </g>
        )
      })}
    </svg>
  )
}
function Cross({ x, y, c, r, w }: { x: number; y: number; c: string; r: number; w: number }) {
  return <path d={`M${x - r},${y - r}L${x + r},${y + r}M${x + r},${y - r}L${x - r},${y + r}`} stroke={c} strokeWidth={w} strokeLinecap="round" />
}
function ShuttleIcon({ x, y, s = 1, dir = 1 }: { x: number; y: number; s?: number; dir?: number }) {
  const r = 0.13 * s
  return (
    <g transform={`translate(${x},${y}) scale(${dir},1)`}>
      <path d={`M${-r * 0.2},${-r * 0.75} L${-r * 3},${-r * 1.6} L${-r * 3},${r * 1.6} L${-r * 0.2},${r * 0.75}Z`} fill="var(--color-bg-page)" stroke="var(--color-text-secondary)" strokeWidth={0.03 * s} />
      <circle r={r} fill="var(--color-status-warning-fg)" />
    </g>
  )
}

// ---------------- 위 평면(가로로 눕힌 코트: 왼쪽 우리 편, 오른쪽 상대 편 — 옆 시점과 같은 거리축) ----------------
export type Dot = { id: string; at: Pt; side: 'our' | 'opp'; label?: string }
const FILL: Record<Tone, string> = { mint: 'var(--color-accent-mint)', warn: 'var(--color-status-warning-bg)', danger: 'var(--color-status-danger-bg)', blue: 'var(--color-team-blue-bg)' }
export function FlatCourt({ items = [], showPath = true, dots = [], zones = [], compact = false }: { items?: SideItem[]; showPath?: boolean; dots?: Dot[]; zones?: { rect: Rect; tone: Tone; label?: string }[]; compact?: boolean }) {
  const P = (x: number, y: number) => [(1 - y) * COURT_L, x * COURT_W] as const
  return (
    <svg viewBox={`-0.6 -0.5 14.6 ${COURT_W + 1}`} className="block h-full w-full" role="img" aria-label="위에서 본 코트" data-view="top-flat">
      <rect x={0} y={0} width={COURT_L} height={COURT_W} rx={0.1} fill="var(--color-court-surface)" />
      {zones.map((z, i) => {
        const [a, b] = P(z.rect.x0, z.rect.y1), [c, d] = P(z.rect.x1, z.rect.y0)
        return (
          <g key={i} data-testid="flat-zone">
            <rect x={Math.min(a, c)} y={Math.min(b, d)} width={Math.abs(c - a)} height={Math.abs(d - b)} fill={FILL[z.tone]} fillOpacity={0.55} />
            {z.label && !compact && <text x={(a + c) / 2} y={(b + d) / 2} fontSize={0.42} fontWeight={800} textAnchor="middle" dominantBaseline="central" fill="var(--color-text-primary)">{z.label}</text>}
          </g>
        )
      })}
      <g stroke="var(--color-court-line)" strokeWidth={0.06} fill="none">
        <rect x={0} y={0} width={COURT_L} height={COURT_W} />
        <line x1={0} x2={COURT_L} y1={0.46} y2={0.46} />
        <line x1={0} x2={COURT_L} y1={5.64} y2={5.64} />
        {[4.72, 8.68, 0.76, 12.64].map((x) => <line key={x} x1={x} x2={x} y1={0} y2={COURT_W} />)}
        <line x1={0} x2={4.72} y1={3.05} y2={3.05} />
        <line x1={8.68} x2={COURT_L} y1={3.05} y2={3.05} />
      </g>
      <line x1={6.7} x2={6.7} y1={-0.25} y2={COURT_W + 0.25} stroke="var(--color-text-primary)" strokeWidth={0.12} />
      {items.map(({ shot, t }, i) => {
        const pts = Array.from({ length: 33 }, (_, k) => sample(shot, k / 32)).map((q) => P(q.x, q.y))
        const cur = sample(shot, Math.min(1, t))
        const [cx, cy] = P(cur.x, cur.y)
        const tone: string = TONES[i % TONES.length] ?? TONES[0]
        const end = pts[32]!
        return (
          <g key={i}>
            {showPath && <polyline points={pts.map((q) => q.join(',')).join(' ')} fill="none" stroke={tone} strokeWidth={0.07} strokeDasharray="0.16 0.14" strokeOpacity={0.55} />}
            {t >= 1 ? <Cross x={end[0]} y={end[1]} c={tone} r={0.24} w={0.09} /> : <circle cx={cx} cy={cy} r={0.17} fill="var(--color-bg-page)" stroke={tone} strokeWidth={0.07} />}
          </g>
        )
      })}
      {dots.map((d) => {
        const [x, y] = P(d.at.x, d.at.y)
        return (
          <g key={d.id} className="lv-dot" style={{ transform: `translate(${x}px, ${y}px)` }} data-testid="flat-dot">
            <circle r={compact ? 0.42 : 0.34} fill={d.side === 'opp' ? 'var(--color-court-opponent)' : 'var(--color-court-me)'} stroke="var(--color-bg-page)" strokeWidth={0.08} />
            {d.label && <text y={0.02} fontSize={compact ? 0.42 : 0.32} fontWeight={800} textAnchor="middle" dominantBaseline="central" fill="var(--color-bg-page)">{d.label}</text>}
          </g>
        )
      })}
    </svg>
  )
}

// ---------------- CMP-061 재생 막대 ----------------
export type Bar = ReturnType<typeof usePlayback>['bar']
export function PlaybackBar({ playing, onToggle, onReplay, speed, onSpeed, showPath, onPath, onPrev, onNext }: Bar & { onPrev?: () => void; onNext?: () => void }) {
  const b = 'flex h-11 min-w-11 items-center justify-center gap-1 rounded-md px-2 text-caption font-bold text-ink-accent'
  return (
    <div className="flex items-center justify-between gap-1 rounded-md bg-surface px-1" data-cmp="CMP-061" data-testid="playback-bar">
      {onPrev ? <button type="button" className={b} onClick={onPrev} aria-label="이전 장면"><SkipBack aria-hidden className="size-5" /></button> : <span className="w-11" />}
      <button type="button" className={b} onClick={onReplay} aria-label="처음부터 다시"><RotateCcw aria-hidden className="size-5" /></button>
      <button type="button" className="grid size-12 place-items-center rounded-full bg-action text-on-action" onClick={onToggle} aria-label={playing ? '일시 정지' : '재생'} aria-pressed={playing}>
        {playing ? <Pause aria-hidden className="size-6 fill-current" /> : <Play aria-hidden className="size-6 fill-current" />}
      </button>
      <button type="button" className={b} onClick={onSpeed} aria-label={`재생 속도 ${speed}배`} aria-pressed={speed !== 1}><Gauge aria-hidden className="size-5" />{speed === 1 ? '1×' : '0.5×'}</button>
      <button type="button" className={b} onClick={onPath} aria-label={showPath ? '궤적선 숨기기' : '궤적선 보기'} aria-pressed={showPath}>{showPath ? <Eye aria-hidden className="size-5" /> : <EyeOff aria-hidden className="size-5" />}궤적</button>
      {onNext ? <button type="button" className={b} onClick={onNext} aria-label="다음 장면"><SkipForward aria-hidden className="size-5" /></button> : <span className="w-11" />}
    </div>
  )
}

const VIEW_LABEL: Record<Exclude<View, 'none'>, string> = { stadium: '경기장', side: '옆에서', both: '위+옆' }
export function ViewTabs({ views, value, onChange, dark }: { views: View[]; value: View; onChange: (v: View) => void; dark?: boolean }) {
  const list = views.filter((v): v is Exclude<View, 'none'> => v !== 'none')
  if (list.length < 2) return null
  return (
    <div role="tablist" aria-label="보는 시점" className={`inline-flex rounded-full p-1 ${dark ? 'pl-pill' : 'bg-page shadow-card'}`} data-testid="view-tabs">
      {list.map((k) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => onChange(k)}
          className={`h-11 min-w-11 rounded-full px-3.5 text-caption font-bold ${value === k ? 'bg-page text-ink-accent shadow-card' : dark ? 'text-on-strong' : 'text-ink-muted'}`}>
          {VIEW_LABEL[k]}
        </button>
      ))}
    </div>
  )
}

// ---------------- CMP-063 보기 ----------------
const MARK_CLS: Record<ChoiceMark, string> = {
  correct: 'border-success-fg bg-success-bg',
  wrong: 'border-danger-fg bg-danger-bg',
  missed: 'border-warning-fg border-dashed bg-warning-bg',
}
export function MarkBadge({ v }: { v?: ChoiceMark }) {
  if (!v) return null
  const Icon = v === 'wrong' ? X : Check
  const cls = v === 'correct' ? 'bg-success-fg' : v === 'wrong' ? 'bg-danger-fg' : 'bg-warning-fg'
  return <span className={`grid size-6 shrink-0 place-items-center rounded-full text-on-strong ${cls}`} aria-label={v === 'correct' ? '정답' : v === 'wrong' ? '오답' : '빠뜨린 정답'}><Icon aria-hidden className="size-4" strokeWidth={3} /></span>
}

/** 궤적 카드 2×2(카드 안에서 같은 시계로 반복 재생, 판정 전 기술 이름 숨김) */
export function ChoiceCards({ options, selected, onSelect, marks, names, disabled }: {
  options: { id: string; shot: ShotSpec }[]; selected?: string; onSelect: (id: string) => void; marks?: Record<string, ChoiceMark>; names?: Record<string, Technique>; disabled?: boolean
}) {
  const total = Math.max(...options.map((o) => shotMs(o.shot)))
  const ms = useClock({ playing: true, loop: true, total, hold: 900 })
  return (
    <div className="grid grid-cols-2 content-start gap-2" data-cmp="CMP-063" data-variant="trajectory" role="radiogroup" aria-label="궤적 보기">
      {options.map((o) => {
        const v = marks?.[o.id], on = selected === o.id
        return (
          <button key={o.id} type="button" role="radio" aria-checked={on} onClick={() => onSelect(o.id)} disabled={disabled} data-testid={`card-${o.id}`}
            className={`relative flex aspect-[5/4] min-h-0 flex-col overflow-hidden rounded-md border-2 bg-page text-left transition-colors ${v ? MARK_CLS[v] : on ? 'border-action bg-mint-subtle' : 'border-line'}`}>
            <span className="flex items-center gap-1.5 px-2 pt-1.5">
              <span className={`grid size-6 place-items-center rounded-full text-caption font-extrabold ${on ? 'bg-action text-on-action' : 'bg-surface text-ink'}`}>{o.id}</span>
              <span className="min-w-0 flex-1 truncate text-caption font-bold text-ink-muted" data-testid={`card-name-${o.id}`}>{names?.[o.id] ? TECHNIQUE_LABEL[names[o.id]!] : ''}</span>
              <MarkBadge v={v} />
            </span>
            <span className="min-h-0 flex-1 px-1 pb-1">
              <SideView items={[{ shot: o.shot, t: Math.min(1, ms / shotMs(o.shot)) }]} compact />
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** 대형 카드 2×2(위 평면 코트에서 기본 자리 → 대형으로 이동) */
export function FormationCards({ options, selected, onSelect, marks, reveal, disabled }: {
  options: { id: string; label: string; formation: Partial<Record<PlayerId, Pt>> }[]; selected?: string; onSelect: (id: string) => void; marks?: Record<string, ChoiceMark>; reveal?: boolean; disabled?: boolean
}) {
  const [moved, setMoved] = useState(reduce())
  useEffect(() => {
    const t = window.setTimeout(() => setMoved(true), 400)
    return () => window.clearTimeout(t)
  }, [])
  return (
    <div className="grid grid-cols-2 content-start gap-2" role="radiogroup" data-cmp="CMP-063" data-variant="formation">
      {options.map((o, i) => {
        const v = marks?.[o.id], on = selected === o.id
        const f = o.formation
        const dots: Dot[] = [
          { id: 'me', at: moved && f.me ? f.me : { x: 0.6, y: 0.75 }, side: 'our', label: '나' },
          { id: 'pt', at: moved && f.partner ? f.partner : { x: 0.4, y: 0.78 }, side: 'our', label: '파' },
          { id: 'o1', at: f.oppA ?? { x: 0.4, y: 0.12 }, side: 'opp' },
          { id: 'o2', at: f.oppB ?? { x: 0.6, y: 0.35 }, side: 'opp' },
        ]
        return (
          <button key={o.id} type="button" role="radio" aria-checked={on} aria-label={reveal ? o.label : `${String.fromCharCode(65 + i)} 대형`} disabled={disabled} onClick={() => onSelect(o.id)} data-testid={`form-${o.id}`}
            className={`flex aspect-[5/4] min-h-0 flex-col rounded-md border-2 bg-page p-1.5 text-left ${v ? MARK_CLS[v] : on ? 'border-action bg-mint-subtle' : 'border-line'}`}>
            <span className="flex items-center gap-1.5 text-caption font-bold">
              <span className={`grid size-6 place-items-center rounded-full ${on ? 'bg-action text-on-action' : 'bg-surface'}`}>{String.fromCharCode(65 + i)}</span>
              <span className="min-w-0 flex-1 truncate">{reveal ? o.label : ''}</span>
              <MarkBadge v={v} />
            </span>
            <span className="grid min-h-0 flex-1 place-items-center"><FlatCourt dots={dots} compact /></span>
          </button>
        )
      })}
    </div>
  )
}

/** 글 보기: 하나 고르기·여러 개 고르기(체크) */
export function ChoiceList({ options, selected, onToggle, multi, marks, cols = 1, disabled }: {
  options: { id: string; label: string }[]; selected: string[]; onToggle: (id: string) => void; multi?: boolean; marks?: Record<string, ChoiceMark>; cols?: 1 | 2; disabled?: boolean
}) {
  return (
    <div role={multi ? 'group' : 'radiogroup'} className={`grid gap-2 ${cols === 2 ? 'grid-cols-2' : ''}`} data-cmp="CMP-063" data-variant={multi ? 'multi' : 'single'}>
      {options.map((o) => {
        const on = selected.includes(o.id), v = marks?.[o.id]
        return (
          <button key={o.id} type="button" role={multi ? 'checkbox' : 'radio'} aria-checked={on} onClick={() => onToggle(o.id)} disabled={disabled}
            className={`flex min-h-12 items-center gap-2.5 rounded-md border-2 px-3 py-2 text-left text-body font-bold transition-colors ${v ? MARK_CLS[v] : on ? 'border-action bg-mint-subtle' : 'border-line bg-page'}`}>
            <span aria-hidden className={`grid size-5 shrink-0 place-items-center border-2 ${multi ? 'rounded-[6px]' : 'rounded-full'} ${on ? 'border-action bg-action text-on-action' : 'border-line-strong'}`}>{on && <Check className="size-3.5" strokeWidth={3.2} />}</span>
            <span className="min-w-0 flex-1 leading-snug">{o.label}</span>
            <MarkBadge v={v} />
          </button>
        )
      })}
    </div>
  )
}

/** 큰 두 버튼(IN/OUT, 정상/반칙, 왼쪽/오른쪽) */
export function BigChoice({ options, selected, onSelect, marks, disabled }: { options: { id: string; label: string }[]; selected?: string; onSelect: (id: string) => void; marks?: Record<string, ChoiceMark>; disabled?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-2" role="radiogroup" data-cmp="CMP-063" data-variant="big">
      {options.map((o) => {
        const v = marks?.[o.id], on = selected === o.id
        return (
          <button key={o.id} type="button" role="radio" aria-checked={on} onClick={() => onSelect(o.id)} disabled={disabled}
            className={`relative grid h-16 place-items-center rounded-md border-2 text-heading font-extrabold tracking-tight ${v ? MARK_CLS[v] : on ? 'border-action bg-mint-subtle text-ink-accent' : 'border-line bg-page'}`}>
            {o.label}
            {v && <span className="absolute top-1.5 right-1.5"><MarkBadge v={v} /></span>}
          </button>
        )
      })}
    </div>
  )
}

// ---------------- CMP-064 점수판 ----------------
export function Scoreboard({ us, them, serving, note }: { us: number; them: number; serving: 'us' | 'them'; note?: string }) {
  const Side = ({ name, n, on }: { name: string; n: number; on: boolean }) => (
    <span className={`flex flex-1 items-center justify-between gap-2 rounded-md px-3 py-1.5 ${on ? 'bg-page text-ink' : 'text-on-strong'}`}>
      <span className="flex items-center gap-1.5 text-caption font-bold">{on && <span aria-label="서브권" className="size-2.5 rounded-full bg-warning-fg" />}{name}</span>
      <span className="text-heading font-extrabold tabular-nums">{n}</span>
    </span>
  )
  return (
    <div className="grid gap-1" data-cmp="CMP-064" data-testid="scoreboard">
      <div className="pl-pill flex items-center gap-1 rounded-md p-1">
        <Side name="우리 팀" n={us} on={serving === 'us'} />
        <span className="text-caption font-bold text-on-strong opacity-80">:</span>
        <Side name="상대 팀" n={them} on={serving === 'them'} />
      </div>
      {note && <p className="m-0 px-1 text-caption font-bold text-on-strong opacity-90">{note}</p>}
    </div>
  )
}

// ---------------- CMP-065 비교 ----------------
export function CompareView({ items, showPath, labels }: { items: SideItem[]; showPath: boolean; labels: string[] }) {
  return (
    <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-2" data-cmp="CMP-065">
      <div className="min-h-0 rounded-md bg-page p-1.5 shadow-card"><SideView items={items} showPath={showPath} /></div>
      <table className="w-full text-caption">
        <thead>
          <tr className="text-ink-muted"><th className="py-1 text-left font-bold">기술</th><th className="font-bold">네트 위 높이</th><th className="font-bold">걸리는 시간</th><th className="text-right font-bold">떨어지는 곳</th></tr>
        </thead>
        <tbody>
          {items.map(({ shot }, i) => (
            <tr key={i} className="border-t border-line">
              <td className="py-1.5 font-bold"><span className="mr-1.5 inline-block size-2.5 rounded-full align-middle" style={{ background: TONES[i % TONES.length] }} />{labels[i]}</td>
              <td className="text-center tabular-nums">{(heightAtNet(shot) ?? 0).toFixed(1)}m</td>
              <td className="text-center tabular-nums">{(shotMs(shot) / 1000).toFixed(1)}초</td>
              <td className="text-right">{zoneName(shot.to.y)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ---------------- CMP-066 설명 카드 ----------------
export function LessonCard({ kicker, title, children, points }: { kicker?: string; title: string; children?: ReactNode; points?: { k: string; v: string }[] }) {
  return (
    <article className="tab-card grid gap-3 rounded-md bg-page p-4" data-cmp="CMP-066">
      <header className="grid gap-0.5">
        {kicker && <p className="m-0 text-caption font-bold text-ink-accent">{kicker}</p>}
        <h2 className="m-0 text-heading font-extrabold tracking-tight">{title}</h2>
      </header>
      {children}
      {points && points.length > 0 && (
        <dl className="m-0 grid gap-1.5">
          {points.map((p) => (
            <div key={p.k} className="grid grid-cols-[88px_1fr] gap-2 text-body">
              <dt className="font-bold text-ink-muted">{p.k}</dt>
              <dd className="m-0 leading-snug">{p.v}</dd>
            </div>
          ))}
        </dl>
      )}
    </article>
  )
}
