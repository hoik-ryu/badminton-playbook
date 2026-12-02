// (CP-009) 튜토리얼 시나리오 공통 모듈 — 제품 게임(실제 원근 경기장)과 콘텐츠 편집기(CP-010부터 Studio, features/studio)가 함께 씀(같은 데이터·같은 선택이면 같은 흐름, AC-185).
import type { Grid, Pt, Side } from './types'

// 실제 복식 코트(m). 정규화 좌표 1 = 코트 전체 폭·길이
export const COURT_W = 6.1
export const COURT_L = 13.4
export const ROWS = 3
export const cols = (g: Grid) => (g === 6 ? 2 : 3)

export const sideOf = (p: Pt): Side => (p.y < 0.5 ? 'opp' : 'our')
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** 두 점 사이 실제 거리(m) */
export const meters = (a: Pt, b: Pt) => Math.hypot((a.x - b.x) * COURT_W, (a.y - b.y) * COURT_L)
export const samePt = (a: Pt, b: Pt, eps = 1e-6) => Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps

// 반 코트를 열 × 3행으로 균등 분할. 번호는 양쪽 코트 모두 화면 왼쪽 위부터(상대 코트: 위=후위, 우리 코트: 위=전위)
const y0 = (side: Side) => (side === 'opp' ? 0 : 0.5)
const H = 0.5 / ROWS

export function zoneRect(n: number, side: Side, g: Grid) {
  const c = cols(g)
  const i = n - 1
  const r = Math.floor(i / c)
  const k = i % c
  return { x0: k / c, x1: (k + 1) / c, y0: y0(side) + r * H, y1: y0(side) + (r + 1) * H }
}

export function zoneCenter(n: number, side: Side, g: Grid): Pt {
  const r = zoneRect(n, side, g)
  return { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 }
}

export function zoneOf(p: Pt, side: Side, g: Grid): number {
  const c = cols(g)
  const k = Math.min(c - 1, Math.max(0, Math.floor(clamp01(p.x) * c)))
  const ry = (Math.min(Math.max(p.y, y0(side)), y0(side) + 0.5) - y0(side)) / H
  const r = Math.min(ROWS - 1, Math.max(0, Math.floor(ry)))
  return r * c + k + 1
}

export const zoneCount = (g: Grid) => g
export const zoneNumbers = (g: Grid) => Array.from({ length: g }, (_, i) => i + 1)

/** 영역 경계 위(±eps)에 있으면 '3|4'처럼 표시 — 좌표는 바꾸지 않음 */
export function zoneLabel(p: Pt, side: Side, g: Grid, eps = 0.004): string {
  const near = new Set<number>()
  for (const dx of [-eps, 0, eps]) for (const dy of [-eps, 0, eps]) near.add(zoneOf({ x: p.x + dx, y: p.y + dy }, side, g))
  return [...near].sort((a, b) => a - b).join('|')
}

export const inSide = (p: Pt, side: Side) => (side === 'opp' ? p.y <= 0.5 : p.y >= 0.5)
export const inCourt = (p: Pt) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1
