// (CP-011 프리뷰) 교육 단계 공통 부품 — 같은 타격 데이터(shots.ts)로 위·옆·함께 시점을 그림(C-46, AC-198·199·200).
// SideView(CMP-062 TrajectoryView 옆), FlatCourt(위 평면, 옆 시점과 같은 거리축), PlaybackBar(CMP-061), ChoiceCards·ChoiceList·BigChoice(CMP-063),
// Scoreboard(CMP-064), CompareView(CMP-065), LessonCard(CMP-066). 프리뷰 전용(제품 코드 아님) — 제품은 lesson 엔진으로 옮겨 구현.
import { Check, Eye, EyeOff, Gauge, Pause, Play, RotateCcw, SkipBack, SkipForward, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { COURT_L, COURT_W, heightAtNet, NET_H, PRESETS, sample, sidePath, TECHNIQUE_LABEL, type Shot } from './shots'

const reduce = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
export const TONES = ['var(--color-action-primary)', 'var(--color-team-blue-fg)', 'var(--color-status-warning-fg)', 'var(--color-status-danger-fg)'] as const
export const shotMs = (s: Shot) => s.ms ?? PRESETS[s.technique].ms

/** 재생 시계(ms). 정지·재개·속도·반복(끝에서 잠깐 멈춤)·다시 보기. 동작 줄이기 설정이면 바로 끝 장면 */
export function useClock({ playing, speed = 1, loop = false, total, hold = 700, resetKey }: { playing: boolean; speed?: number; loop?: boolean; total: number; hold?: number; resetKey?: unknown }) {
  const [ms, setMs] = useState(() => (reduce() ? total : 0))
  const ref = useRef(ms)
  useEffect(() => { ref.current = reduce() ? total : 0; setMs(ref.current) }, [resetKey, total])
  useEffect(() => {
    if (!playing || reduce()) return
    let raf = 0, last = performance.now()
    const tick = (now: number) => {
      let n = ref.current + (now - last) * speed
      last = now
      if (n >= total + hold) n = loop ? 0 : total
      ref.current = n
      setMs(Math.min(n, total))
      if (loop || n < total) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed, loop, total, hold])
  return ms
}

// ---------------- 옆 시점(거리 m × 높이 m, 실제 비율) ----------------
const HMAX = 7.6
const Y = (h: number) => HMAX - h
const dOf = (y: number) => (1 - y) * COURT_L

export function SideView({ shots, ms, showPath = true, compact = false, labels = true, className = '' }: {
  shots: Shot[]; ms: number; showPath?: boolean; compact?: boolean; labels?: boolean; className?: string
}) {
  const sw = compact ? 0.09 : 0.06
  return (
    <svg viewBox={`-0.6 ${compact ? 0.6 : -0.2} 14.6 ${compact ? 7.4 : 8.7}`} className={`block h-full w-full ${className}`} role="img" aria-label="옆에서 본 셔틀 궤적" data-cmp="CMP-062" data-view="side">
      <rect x={-0.6} y={Y(0)} width={14.6} height={0.5} fill="var(--color-court-surface)" />
      <line x1={0} x2={COURT_L} y1={Y(0)} y2={Y(0)} stroke="var(--color-court-line)" strokeWidth={0.08} />
      {[0.76, 4.72, 8.68, 12.64].map((d) => <line key={d} x1={d} x2={d} y1={Y(0) - 0.12} y2={Y(0) + 0.12} stroke="var(--color-court-line)" strokeWidth={0.06} />)}
      <line x1={0} x2={0} y1={Y(0) - 0.25} y2={Y(0) + 0.2} stroke="var(--color-court-line)" strokeWidth={0.08} />
      <line x1={COURT_L} x2={COURT_L} y1={Y(0) - 0.25} y2={Y(0) + 0.2} stroke="var(--color-court-line)" strokeWidth={0.08} />
      {/* 네트: 기둥 1.55m, 그물 0.76m 깊이, 위 흰 띠 */}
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
      {shots.map((s, i) => {
        const pts = sidePath(s, 48)
        const t = Math.min(1, ms / shotMs(s))
        const k = Math.max(1, Math.round(t * 48))
        const cur = sample(s, t), d = dOf(cur.y)
        const tone = TONES[i % TONES.length]
        const done = t >= 1
        return (
          <g key={i} data-testid="side-shot" data-technique={s.technique}>
            {showPath && <polyline points={pts.map((q) => `${q.d},${Y(q.h)}`).join(' ')} fill="none" stroke={tone} strokeOpacity={0.3} strokeWidth={sw} strokeDasharray={`${sw * 2} ${sw * 2}`} />}
            <polyline points={pts.slice(0, k + 1).map((q) => `${q.d},${Y(q.h)}`).join(' ')} fill="none" stroke={tone} strokeWidth={sw * 1.4} strokeLinecap="round" strokeLinejoin="round" />
            <circle cx={pts[0].d} cy={Y(pts[0].h)} r={compact ? 0.22 : 0.16} fill="var(--color-bg-page)" stroke={tone} strokeWidth={sw} />
            {done && <Cross x={pts[pts.length - 1].d} y={Y(0)} c={tone} r={compact ? 0.32 : 0.24} w={sw * 1.4} />}
            {!done && <ellipse cx={d} cy={Y(0)} rx={0.32} ry={0.07} fill="var(--color-text-primary)" opacity={Math.max(0.08, 0.3 - cur.h * 0.035)} />}
            {!done && <ShuttleIcon x={d} y={Y(cur.h)} s={compact ? 1.4 : 1} dir={pts[pts.length - 1].d > pts[0].d ? 1 : -1} />}
          </g>
        )
      })}
    </svg>
  )
}

function Cross({ x, y, c, r, w }: { x: number; y: number; c: string; r: number; w: number }) {
  return <path d={`M${x - r},${y - r}L${x + r},${y + r}M${x + r},${y - r}L${x - r},${y + r}`} stroke={c} strokeWidth={w} strokeLinecap="round" />
}
/** 셔틀 모양(코르크 + 깃털 원뿔), 진행 방향으로 코르크가 앞 */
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
export type Dot = { id: string; x: number; y: number; side: 'me' | 'partner' | 'opp'; label?: string }
export function FlatCourt({ shots = [], ms = 0, showPath = true, dots = [], zones = [], compact = false, className = '' }: {
  shots?: Shot[]; ms?: number; showPath?: boolean; dots?: Dot[]; zones?: { x0: number; y0: number; x1: number; y1: number; tone: 'mint' | 'warn' | 'danger' | 'blue'; label?: string }[]
  compact?: boolean; className?: string
}) {
  const P = (x: number, y: number) => [dOf(y), x * COURT_W] as const
  const ln = 'var(--color-court-line)'
  const fillOf = { mint: 'var(--color-accent-mint)', warn: 'var(--color-status-warning-bg)', danger: 'var(--color-status-danger-bg)', blue: 'var(--color-team-blue-bg)' }
  return (
    <svg viewBox={`-0.6 -0.5 14.6 ${COURT_W + 1}`} className={`block h-full w-full ${className}`} role="img" aria-label="위에서 본 코트" data-view="top-flat">
      <rect x={0} y={0} width={COURT_L} height={COURT_W} rx={0.1} fill="var(--color-court-surface)" />
      {zones.map((z, i) => {
        const [a, b] = P(z.x0, z.y1), [c, d] = P(z.x1, z.y0)
        return (
          <g key={i} data-testid="flat-zone">
            <rect x={Math.min(a, c)} y={Math.min(b, d)} width={Math.abs(c - a)} height={Math.abs(d - b)} fill={fillOf[z.tone]} fillOpacity={0.55} />
            {z.label && !compact && <text x={(a + c) / 2} y={(b + d) / 2} fontSize={0.42} fontWeight={800} textAnchor="middle" dominantBaseline="central" fill="var(--color-text-primary)">{z.label}</text>}
          </g>
        )
      })}
      <g stroke={ln} strokeWidth={0.06} fill="none">
        <rect x={0} y={0} width={COURT_L} height={COURT_W} />
        <line x1={0} x2={COURT_L} y1={0.46} y2={0.46} /><line x1={0} x2={COURT_L} y1={5.64} y2={5.64} />
        <line x1={4.72} x2={4.72} y1={0} y2={COURT_W} /><line x1={8.68} x2={8.68} y1={0} y2={COURT_W} />
        <line x1={0.76} x2={0.76} y1={0} y2={COURT_W} /><line x1={12.64} x2={12.64} y1={0} y2={COURT_W} />
        <line x1={0} x2={4.72} y1={3.05} y2={3.05} /><line x1={8.68} x2={COURT_L} y1={3.05} y2={3.05} />
      </g>
      <line x1={6.7} x2={6.7} y1={-0.25} y2={COURT_W + 0.25} stroke="var(--color-text-primary)" strokeWidth={0.12} />
      {shots.map((s, i) => {
        const t = Math.min(1, ms / shotMs(s))
        const pts = Array.from({ length: 33 }, (_, k) => sample(s, (k / 32) * 1)).map((q) => P(q.x, q.y))
        const cur = sample(s, t), [cx, cy] = P(cur.x, cur.y)
        const tone = TONES[i % TONES.length]
        return (
          <g key={i}>
            {showPath && <polyline points={pts.map((q) => q.join(',')).join(' ')} fill="none" stroke={tone} strokeWidth={0.07} strokeDasharray="0.16 0.14" strokeOpacity={0.55} />}
            {t >= 1 ? <Cross x={pts[32][0]} y={pts[32][1]} c={tone} r={0.24} w={0.09} /> : <circle cx={cx} cy={cy} r={0.17} fill="var(--color-bg-page)" stroke={tone} strokeWidth={0.07} />}
          </g>
        )
      })}
      {dots.map((d) => {
        const [x, y] = P(d.x, d.y)
        const fill = d.side === 'opp' ? 'var(--color-court-opponent)' : 'var(--color-court-me)'
        return (
          <g key={d.id} className="lv-dot" style={{ transform: `translate(${x}px, ${y}px)` }} data-testid="flat-dot">
            <circle r={compact ? 0.42 : 0.34} fill={fill} stroke="var(--color-bg-page)" strokeWidth={0.08} />
            {d.label && <text y={0.02} fontSize={compact ? 0.42 : 0.32} fontWeight={800} textAnchor="middle" dominantBaseline="central" fill="var(--color-bg-page)">{d.label}</text>}
          </g>
        )
      })}
    </svg>
  )
}

// ---------------- 재생 막대(CMP-061): 자동으로 다음 단계로 넘어가지 않음 ----------------
export function PlaybackBar({ playing, onToggle, onReplay, speed, onSpeed, showPath, onPath, onPrev, onNext }: {
  playing: boolean; onToggle: () => void; onReplay: () => void; speed: number; onSpeed: () => void; showPath: boolean; onPath: () => void; onPrev?: () => void; onNext?: () => void
}) {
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

/** 재생 상태 묶음: 재생/정지·다시·속도·궤적선 */
export function usePlayback(total: number, loop = false) {
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [showPath, setShowPath] = useState(true)
  const [round, setRound] = useState(0)
  const ms = useClock({ playing, speed, loop, total, resetKey: round })
  useEffect(() => { if (!loop && ms >= total) setPlaying(false) }, [ms, total, loop])
  const bar = {
    playing, speed, showPath,
    onToggle: () => { if (!playing && ms >= total) setRound((r) => r + 1); setPlaying((p) => !p) },
    onReplay: () => { setRound((r) => r + 1); setPlaying(true) },
    onSpeed: () => setSpeed((s) => (s === 1 ? 0.5 : 1)),
    onPath: () => setShowPath((v) => !v),
  }
  return { ms, bar }
}

// ---------------- 시점 전환(위·옆·함께) ----------------
export type ViewKey = 'top' | 'side' | 'both'
export function ViewTabs({ value, onChange, dark }: { value: ViewKey; onChange: (v: ViewKey) => void; dark?: boolean }) {
  const items: [ViewKey, string][] = [['top', '경기장'], ['side', '옆에서'], ['both', '위+옆']]
  return (
    <div role="tablist" aria-label="보는 시점" className={`inline-flex rounded-full p-1 ${dark ? 'pl-pill' : 'bg-surface'}`} data-testid="view-tabs">
      {items.map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => onChange(k)}
          className={`h-9 rounded-full px-3.5 text-caption font-bold ${value === k ? 'bg-page text-ink-accent shadow-card' : dark ? 'text-on-strong' : 'text-ink-muted'}`}>
          {l}
        </button>
      ))}
    </div>
  )
}

// ---------------- 보기(CMP-063) ----------------
export type Verdict = 'correct' | 'wrong' | 'missed' | undefined
const VERDICT_CLS: Record<Exclude<Verdict, undefined>, string> = {
  correct: 'border-success-fg bg-success-bg',
  wrong: 'border-danger-fg bg-danger-bg',
  missed: 'border-warning-fg border-dashed bg-warning-bg',
}
function VerdictBadge({ v }: { v: Verdict }) {
  if (!v) return null
  const Icon = v === 'wrong' ? X : Check
  const cls = v === 'correct' ? 'bg-success-fg' : v === 'wrong' ? 'bg-danger-fg' : 'bg-warning-fg'
  return <span className={`grid size-6 shrink-0 place-items-center rounded-full text-on-strong ${cls}`} aria-label={v === 'correct' ? '정답' : v === 'wrong' ? '오답' : '빠뜨린 정답'}><Icon aria-hidden className="size-4" strokeWidth={3} /></span>
}

/** 궤적 카드 2×2: 카드 안에서 각 궤적이 반복 재생(같은 시계). 판정 뒤 기술 이름 공개 */
export function ChoiceCards({ options, selected, onSelect, verdicts, reveal, view = 'side' }: {
  options: { key: string; shot: Shot }[]; selected?: string; onSelect: (k: string) => void; verdicts?: Record<string, Verdict>; reveal?: boolean; view?: 'side' | 'top'
}) {
  const total = Math.max(...options.map((o) => shotMs(o.shot)))
  const ms = useClock({ playing: true, loop: true, total, hold: 900 })
  return (
    <div className="grid grid-cols-2 content-start gap-2" data-cmp="CMP-063" data-variant="trajectory" role="radiogroup" aria-label="궤적 보기">
      {options.map((o) => {
        const v = verdicts?.[o.key]
        const on = selected === o.key
        return (
          <button key={o.key} type="button" role="radio" aria-checked={on} onClick={() => onSelect(o.key)} disabled={!!verdicts}
            className={`relative flex aspect-[5/4] min-h-0 flex-col overflow-hidden rounded-md border-2 bg-page text-left transition-colors ${v ? VERDICT_CLS[v] : on ? 'border-action bg-mint-subtle' : 'border-line'}`} data-testid={`card-${o.key}`}>
            <span className="flex items-center gap-1.5 px-2 pt-1.5">
              <span className={`grid size-6 place-items-center rounded-full text-caption font-extrabold ${on ? 'bg-action text-on-action' : 'bg-surface text-ink'}`}>{o.key}</span>
              <span className="min-w-0 flex-1 truncate text-caption font-bold text-ink-muted">{reveal ? TECHNIQUE_LABEL[o.shot.technique] : ''}</span>
              <VerdictBadge v={v} />
            </span>
            <span className="min-h-0 flex-1 px-1 pb-1">
              {view === 'side' ? <SideView shots={[o.shot]} ms={Math.min(ms, shotMs(o.shot))} compact /> : <FlatCourt shots={[o.shot]} ms={ms} compact />}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** 글 보기: 하나 고르기·여러 개 고르기. 판정 뒤 보기마다 정답·오답·빠뜨림 표시 */
export function ChoiceList({ options, selected, onToggle, multi, verdicts, cols = 1 }: {
  options: { id: string; label: string; sub?: string }[]; selected: string[]; onToggle: (id: string) => void; multi?: boolean; verdicts?: Record<string, Verdict>; cols?: 1 | 2
}) {
  return (
    <div role={multi ? 'group' : 'radiogroup'} className={`grid gap-2 ${cols === 2 ? 'grid-cols-2' : ''}`} data-cmp="CMP-063" data-variant={multi ? 'multi' : 'single'}>
      {options.map((o) => {
        const on = selected.includes(o.id), v = verdicts?.[o.id]
        return (
          <button key={o.id} type="button" role={multi ? 'checkbox' : 'radio'} aria-checked={on} onClick={() => onToggle(o.id)} disabled={!!verdicts}
            className={`flex min-h-12 items-center gap-2.5 rounded-md border-2 px-3 py-2 text-left text-body font-bold transition-colors ${v ? VERDICT_CLS[v] : on ? 'border-action bg-mint-subtle' : 'border-line bg-page'}`}>
            <span aria-hidden className={`grid size-5 shrink-0 place-items-center border-2 ${multi ? 'rounded-[6px]' : 'rounded-full'} ${on ? 'border-action bg-action text-on-action' : 'border-line-strong'}`}>{on && <Check className="size-3.5" strokeWidth={3.2} />}</span>
            <span className="grid min-w-0 flex-1 leading-snug">{o.label}{o.sub && <span className="text-caption font-normal text-ink-muted">{o.sub}</span>}</span>
            <VerdictBadge v={v} />
          </button>
        )
      })}
    </div>
  )
}

/** 큰 두 버튼(IN/OUT, 정상/폴트, 오른쪽/왼쪽) */
export function BigChoice({ options, selected, onSelect, verdicts }: { options: { id: string; label: string; sub?: string }[]; selected?: string; onSelect: (id: string) => void; verdicts?: Record<string, Verdict> }) {
  return (
    <div className="grid grid-cols-2 gap-2" role="radiogroup" data-cmp="CMP-063" data-variant="big">
      {options.map((o) => {
        const v = verdicts?.[o.id], on = selected === o.id
        return (
          <button key={o.id} type="button" role="radio" aria-checked={on} onClick={() => onSelect(o.id)} disabled={!!verdicts}
            className={`relative grid h-16 place-items-center rounded-md border-2 text-heading font-extrabold tracking-tight ${v ? VERDICT_CLS[v] : on ? 'border-action bg-mint-subtle text-ink-accent' : 'border-line bg-page'}`}>
            <span className="grid leading-tight">{o.label}{o.sub && <span className="text-caption font-bold text-ink-muted">{o.sub}</span>}</span>
            {v && <span className="absolute top-1.5 right-1.5"><VerdictBadge v={v} /></span>}
          </button>
        )
      })}
    </div>
  )
}

// ---------------- 점수판(CMP-064): 서브권·서버·서는 쪽 ----------------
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
      {note && <p className="px-1 text-caption font-bold text-on-strong opacity-90">{note}</p>}
    </div>
  )
}

// ---------------- 기술 비교(CMP-065): 같은 옆 시점에 겹쳐 재생 + 숫자 비교 ----------------
const zoneOf = (y: number) => { const m = Math.abs(0.5 - y) * COURT_L; return m < 2 ? '네트 앞(전위)' : m < 4.6 ? '가운데(중위)' : '뒤쪽(후위)' }
export function CompareView({ shots, ms, showPath }: { shots: Shot[]; ms: number; showPath: boolean }) {
  return (
    <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-2" data-cmp="CMP-065">
      <div className="min-h-0 rounded-md bg-page p-1.5"><SideView shots={shots} ms={ms} showPath={showPath} /></div>
      <table className="w-full text-caption">
        <thead><tr className="text-ink-muted"><th className="py-1 text-left font-bold">기술</th><th className="font-bold">네트 위 높이</th><th className="font-bold">걸리는 시간</th><th className="text-right font-bold">떨어지는 곳</th></tr></thead>
        <tbody>
          {shots.map((s, i) => (
            <tr key={i} className="border-t border-line">
              <td className="py-1.5 font-bold"><span className="mr-1.5 inline-block size-2.5 rounded-full align-middle" style={{ background: TONES[i] }} />{TECHNIQUE_LABEL[s.technique]}</td>
              <td className="text-center tabular-nums">{(heightAtNet(s) ?? 0).toFixed(1)}m</td>
              <td className="text-center tabular-nums">{(shotMs(s) / 1000).toFixed(1)}초</td>
              <td className="text-right">{zoneOf(s.to.y)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ---------------- 설명 카드(CMP-066) ----------------
export function LessonCard({ kicker, title, children, points }: { kicker: string; title: string; children?: ReactNode; points?: { k: string; v: string }[] }) {
  return (
    <article className="tu-soft grid gap-3 rounded-md bg-page p-4" data-cmp="CMP-066">
      <header className="grid gap-0.5">
        <p className="text-caption font-bold text-ink-accent">{kicker}</p>
        <h2 className="text-heading font-extrabold tracking-tight">{title}</h2>
      </header>
      {children}
      {points && (
        <dl className="grid gap-1.5">
          {points.map((p) => (
            <div key={p.k} className="grid grid-cols-[88px_1fr] gap-2 text-body">
              <dt className="font-bold text-ink-muted">{p.k}</dt>
              <dd className="leading-snug">{p.v}</dd>
            </div>
          ))}
        </dl>
      )}
    </article>
  )
}
