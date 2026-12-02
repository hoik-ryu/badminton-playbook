// 편집기 공용 표시 값(색·약칭·좌표 표기). 컴포넌트 파일과 분리(빠른 새로고침 규칙)
import { sideOf, zoneLabel } from '../geometry/zones'
import type { EntityId, Grid, Pt } from '../model/types'

export const ENTITY_COLOR: Record<EntityId, string> = { me: 'var(--c-me)', partner: 'var(--c-partner)', oppA: 'var(--c-oppA)', oppB: 'var(--c-oppB)', shuttle: '#ffffff' }
export const ENTITY_SHORT: Record<EntityId, string> = { me: '나', partner: '파', oppA: 'A', oppB: 'B', shuttle: '셔틀' }

export function ptLabel(p: Pt | null | undefined, ourGrid: Grid, oppGrid: Grid) {
  if (!p) return '미지정'
  const side = sideOf(p)
  const g = side === 'our' ? ourGrid : oppGrid
  return `${side === 'our' ? '우리' : '상대'} ${g}분할 ${zoneLabel(p, side, g)}번 (${p.x.toFixed(2)}, ${p.y.toFixed(2)})`
}
