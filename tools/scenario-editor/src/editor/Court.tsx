// 위에서 내려다본 2D 복식 코트(SVG). 1 단위 = 1cm. 상대 코트 위, 우리 코트 아래.
// 실제 코트 라인(흰 실선)과 게임용 선택 영역(점선·번호)을 시각적으로 구분합니다.
import { useRef } from 'react'

import { COURT_L, COURT_W, zoneNumbers, zoneRect } from '../geometry/zones'
import type { EntityId, Grid, PlayerId, Pt, Side, State } from '../model/types'
import { PLAYERS } from '../model/types'

export const W = COURT_W * 100
export const L = COURT_L * 100
const PAD = 70
export const ENTITY_COLOR: Record<EntityId, string> = { me: 'var(--c-me)', partner: 'var(--c-partner)', oppA: 'var(--c-oppA)', oppB: 'var(--c-oppB)', shuttle: '#ffffff' }
export const ENTITY_SHORT: Record<EntityId, string> = { me: '나', partner: '파', oppA: 'A', oppB: 'B', shuttle: '셔틀' }
const H_PX = 35 // 셔틀 높이 1m의 화면 위 오프셋(시각 표현)

export interface PathLine { from: Pt; to: Pt; color: string; dashed?: boolean; key: string }
export interface Marker { pt: Pt; color: string; label: string; key: string; kind?: 'ghost' | 'target' | 'choice' }
export type ShuttleView = State['shuttle'] & { flying?: boolean }
export interface CourtProps {
  state: Record<PlayerId, Pt> & { shuttle: ShuttleView }
  ourGrid: Grid
  oppGrid: Grid
  answerGrid?: Grid | null
  zoneClass?: Record<number, string>
  selectedZone?: number | null
  selectedEntity?: EntityId | null
  paths?: PathLine[]
  markers?: Marker[]
  trails?: Partial<Record<EntityId, Pt[]>>
  showNumbers?: boolean
  onCourt?: (pt: Pt) => void
  onZone?: (zone: number) => void
  onEntity?: (id: EntityId) => void
  dimEntities?: boolean
}

const X = (p: Pt) => p.x * W
const Y = (p: Pt) => p.y * L

function CourtLines() {
  const sl = 46 // 단식 사이드라인 0.46m
  const ss = 198 // 숏 서비스 라인(네트에서 1.98m)
  const lsd = 76 // 복식 롱 서비스 라인(뒤 라인에서 0.76m)
  const net = L / 2
  const line = { stroke: '#fff', strokeWidth: 4, fill: 'none' }
  return (
    <g>
      <rect x={0} y={0} width={W} height={L} fill="var(--court)" />
      <rect x={0} y={0} width={W} height={L} {...line} />
      <line x1={sl} y1={0} x2={sl} y2={L} {...line} />
      <line x1={W - sl} y1={0} x2={W - sl} y2={L} {...line} />
      <line x1={0} y1={net - ss} x2={W} y2={net - ss} {...line} />
      <line x1={0} y1={net + ss} x2={W} y2={net + ss} {...line} />
      <line x1={0} y1={lsd} x2={W} y2={lsd} {...line} />
      <line x1={0} y1={L - lsd} x2={W} y2={L - lsd} {...line} />
      <line x1={W / 2} y1={0} x2={W / 2} y2={net - ss} {...line} />
      <line x1={W / 2} y1={net + ss} x2={W / 2} y2={L} {...line} />
      <line x1={-30} y1={net} x2={W + 30} y2={net} stroke="#1a1d23" strokeWidth={9} />
      <text x={W + 34} y={net + 8} fontSize={24} fill="#545a65">네트</text>
      <text x={W / 2} y={-26} fontSize={28} fontWeight={700} textAnchor="middle" fill="#545a65">상대 코트</text>
      <text x={W / 2} y={L + 48} fontSize={28} fontWeight={700} textAnchor="middle" fill="#545a65">우리 코트</text>
    </g>
  )
}

function ZoneGrid({ side, grid, cls, sel, numbers, onZone, answer }: { side: Side; grid: Grid; cls?: Record<number, string>; sel?: number | null; numbers: boolean; onZone?: (z: number) => void; answer?: boolean }) {
  return (
    <g>
      {zoneNumbers(grid).map((z) => {
        const r = zoneRect(z, side, grid)
        const c = cls?.[z]
        const fill = c === 'v-correct' ? 'rgb(27 110 53 / 0.38)' : c === 'v-near' ? 'rgb(242 193 78 / 0.45)' : c === 'v-wrong' ? 'rgb(179 38 30 / 0.28)' : c === 'missing' ? 'rgb(255 255 255 / 0.08)' : 'transparent'
        return (
          <g key={z}>
            <rect
              x={r.x0 * W} y={r.y0 * L} width={(r.x1 - r.x0) * W} height={(r.y1 - r.y0) * L}
              fill={fill}
              stroke={answer ? '#fffbe0' : 'rgb(255 255 255 / 0.55)'}
              strokeWidth={answer ? (sel === z ? 9 : 4) : 2}
              strokeDasharray={answer ? (sel === z ? undefined : '14 8') : '6 10'}
              style={{ cursor: onZone ? 'pointer' : undefined }}
              onClick={onZone ? (e) => { e.stopPropagation(); onZone(z) } : undefined}
            />
            {numbers && (
              <text x={r.x0 * W + 14} y={r.y0 * L + (answer ? 42 : 34)} fontSize={answer ? 38 : 28} fontWeight={800} fill={answer ? '#fffbe0' : 'rgb(255 255 255 / 0.82)'} stroke="rgb(0 0 0 / 0.18)" strokeWidth={3} paintOrder="stroke" pointerEvents="none">{z}</text>
            )}
          </g>
        )
      })}
    </g>
  )
}

export function Court(props: CourtProps) {
  const ref = useRef<SVGSVGElement>(null)
  const { state, ourGrid, oppGrid, answerGrid, showNumbers = true } = props
  const toPt = (e: React.MouseEvent): Pt | null => {
    const svg = ref.current
    const m = svg?.getScreenCTM()
    if (!svg || !m) return null
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    return { x: Math.min(1.05, Math.max(-0.05, p.x / W)), y: Math.min(1.03, Math.max(-0.03, p.y / L)) }
  }
  const sh = state.shuttle
  return (
    <svg ref={ref} viewBox={`${-PAD} ${-PAD} ${W + PAD * 2 + 40} ${L + PAD * 2}`} onClick={(e) => { const p = toPt(e); if (p && props.onCourt) props.onCourt(p) }} style={{ cursor: props.onCourt ? 'crosshair' : 'default' }} data-testid="court">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="context-stroke" /></marker>
      </defs>
      <CourtLines />
      <ZoneGrid side="opp" grid={oppGrid} numbers={showNumbers} />
      {answerGrid
        ? <ZoneGrid side="our" grid={answerGrid} numbers={showNumbers} cls={props.zoneClass} sel={props.selectedZone} onZone={props.onZone} answer />
        : <ZoneGrid side="our" grid={ourGrid} numbers={showNumbers} />}
      {Object.entries(props.trails ?? {}).map(([id, pts]) => pts && pts.length > 1 && (
        <polyline key={`tr-${id}`} points={pts.map((p) => `${X(p)},${Y(p)}`).join(' ')} fill="none" stroke={id === 'shuttle' ? '#ffffff' : ENTITY_COLOR[id as EntityId]} strokeWidth={4} strokeOpacity={0.7} strokeDasharray={id === 'shuttle' ? '4 8' : undefined} pointerEvents="none" />
      ))}
      {props.paths?.map((p) => (
        <line key={p.key} x1={X(p.from)} y1={Y(p.from)} x2={X(p.to)} y2={Y(p.to)} stroke={p.color} strokeWidth={5} strokeDasharray={p.dashed ? '12 9' : undefined} markerEnd="url(#arrow)" opacity={0.9} pointerEvents="none" />
      ))}
      {props.markers?.map((m) => (
        <g key={m.key} pointerEvents="none" opacity={m.kind === 'ghost' ? 0.6 : 1}>
          <circle cx={X(m.pt)} cy={Y(m.pt)} r={m.kind === 'target' ? 16 : 24} fill={m.kind === 'ghost' ? 'none' : m.kind === 'target' ? '#fffbe0' : 'none'} stroke={m.color} strokeWidth={5} strokeDasharray={m.kind === 'ghost' ? '8 6' : undefined} />
          <text x={X(m.pt)} y={Y(m.pt) - 32} fontSize={22} fontWeight={700} textAnchor="middle" fill="#fff" stroke="#1a1d23" strokeWidth={4} paintOrder="stroke">{m.label}</text>
        </g>
      ))}
      {PLAYERS.map((id) => {
        const p = state[id]
        const sel = props.selectedEntity === id
        return (
          <g key={id} style={{ cursor: props.onEntity ? 'pointer' : undefined }} onClick={props.onEntity ? (e) => { e.stopPropagation(); props.onEntity!(id) } : undefined} opacity={props.dimEntities ? 0.5 : 1} data-entity={id}>
            {sel && <circle cx={X(p)} cy={Y(p)} r={40} fill="rgb(255 251 224 / 0.25)" stroke="#fffbe0" strokeWidth={6} />}
            <circle cx={X(p)} cy={Y(p) + 3} r={28} fill="rgb(0 0 0 / 0.22)" />
            <circle className="ent-body" cx={X(p)} cy={Y(p)} r={28} fill={ENTITY_COLOR[id]} stroke={id === 'me' || id === 'partner' ? '#ffffff' : '#fff3d6'} strokeWidth={5} />
            <text x={X(p)} y={Y(p) + 9} fontSize={25} fontWeight={800} fill="#fff" textAnchor="middle" pointerEvents="none">{ENTITY_SHORT[id]}</text>
          </g>
        )
      })}
      {!sh.hidden && (
        <g style={{ cursor: props.onEntity ? 'pointer' : undefined }} onClick={props.onEntity ? (e) => { e.stopPropagation(); props.onEntity!('shuttle') } : undefined} data-entity="shuttle">
          <ellipse cx={X(sh)} cy={Y(sh)} rx={13} ry={7} fill="rgb(0 0 0 / 0.35)" />
          {sh.h > 0.05 && <line x1={X(sh)} y1={Y(sh)} x2={X(sh)} y2={Y(sh) - sh.h * H_PX} stroke="rgb(255 255 255 / 0.5)" strokeWidth={2} strokeDasharray="3 4" />}
          {props.selectedEntity === 'shuttle' && <circle cx={X(sh)} cy={Y(sh) - sh.h * H_PX} r={26} fill="none" stroke="#fffbe0" strokeWidth={6} />}
          <circle cx={X(sh)} cy={Y(sh) - sh.h * H_PX} r={13} fill={sh.status === 'down' ? '#d5d9e0' : '#fff'} stroke="#1a1d23" strokeWidth={3} />
          <path d={`M${X(sh) - 7} ${Y(sh) - sh.h * H_PX - 7} L${X(sh)} ${Y(sh) - sh.h * H_PX + 4} L${X(sh) + 7} ${Y(sh) - sh.h * H_PX - 7}`} fill="none" stroke="#1a1d23" strokeWidth={2} />
        </g>
      )}
    </svg>
  )
}
