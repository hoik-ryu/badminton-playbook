import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'

import { sideOf, zoneLabel } from '../geometry/zones'
import type { Grid, Pt } from '../model/types'

export function Section({ title, children, open = true, extra }: { title: ReactNode; children: ReactNode; open?: boolean; extra?: ReactNode }) {
  return (
    <details className="section" open={open}>
      <summary><ChevronRight size={14} className="chev" />{title}<span style={{ flex: 1 }} />{extra}</summary>
      <div className="body">{children}</div>
    </details>
  )
}

export function Seg<T extends string | number>({ value, options, onChange, testid, full }: { value: T; options: [T, string][]; onChange: (v: T) => void; testid?: string; full?: boolean }) {
  return (
    <div className={`seg${full ? ' full' : ''}`} data-testid={testid}>
      {options.map(([v, l]) => <button key={String(v)} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  )
}

export function Num({ value, onChange, step = 50, min = 0, max, suffix, placeholder }: { value: number | null | undefined; onChange: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string; placeholder?: string }) {
  return (
    <span className="inline">
      <input type="number" value={value ?? ''} placeholder={placeholder} step={step} min={min} max={max} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(v) }} />
      {suffix && <span className="muted">{suffix}</span>}
    </span>
  )
}

export function Text({ label, value, onChange, area, placeholder }: { label: string; value: string; onChange: (v: string) => void; area?: boolean; placeholder?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {area ? <textarea value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} /> : <input type="text" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}
    </label>
  )
}

export function ptLabel(p: Pt | null | undefined, ourGrid: Grid, oppGrid: Grid) {
  if (!p) return '미지정'
  const side = sideOf(p)
  const g = side === 'our' ? ourGrid : oppGrid
  return `${side === 'our' ? '우리' : '상대'} ${g}분할 ${zoneLabel(p, side, g)}번 (${p.x.toFixed(2)}, ${p.y.toFixed(2)})`
}

export function Modal({ title, children, actions, onClose }: { title: string; children: ReactNode; actions: ReactNode; onClose: () => void }) {
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <h3>{title}</h3>
        {children}
        <div className="actions">{actions}</div>
      </div>
    </div>
  )
}
