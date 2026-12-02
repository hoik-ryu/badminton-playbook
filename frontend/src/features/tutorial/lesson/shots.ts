// (CP-011, C-46·AC-198) 기술 궤적 — 같은 궤적 값(Traj)으로 위(코트 좌표)·옆(거리 × 높이)을 함께 계산.
// 궤적 = (진행 거리, 높이) 평면의 2차 베지어: 출발(타점 h0) → 조절점(거리 비율 cf, 높이 ch) → 도착(h1). 시간 흐름 out = 셔틀 감속.
// 프리셋은 실제 기술 특성(타점·정점·네트 통과·비행 시간·낙하)을 기준으로 잡은 기본값이며, Studio에서 단계마다 고칠 수 있음(C-46).
// 모든 프리셋은 기본 장면에서 네트(1.524m)를 넘음(lesson.test.ts).
import type { Pt, ShotSpec, Technique, Traj } from './types'

export const COURT_L = 13.4
export const COURT_W = 6.1
export const NET_H = 1.524
export const TECHNIQUES: Technique[] = ['short_serve', 'long_serve', 'hairpin', 'lift', 'push', 'drive', 'clear', 'drop', 'smash', 'cut_drop', 'cut_smash']

type Preset = Traj & { from: number; to: number; note: string }
// 기본 장면은 우리 편(y > 0.5)에서 상대 편으로 치는 공
export const PRESETS: Record<Technique, Preset> = {
  short_serve: { h0: 1.1, h1: 0, cf: 0.875, ch: 2.7, ms: 1000, ease: 'out', from: 0.66, to: 0.33, note: '네트를 낮게 넘어 상대 숏서비스 라인 근처' },
  long_serve: { h0: 1.0, h1: 0, cf: 0.42, ch: 8.6, ms: 1500, ease: 'out', from: 0.66, to: 0.07, note: '높이 올려 복식 롱서비스 라인 앞까지' },
  hairpin: { h0: 0.45, h1: 0, cf: 0.5, ch: 2.85, ms: 900, ease: 'out', from: 0.54, to: 0.455, note: '네트 바로 아래 낮은 타점에서 네트 위로 살짝 넘겨 네트 앞' },
  lift: { h0: 0.5, h1: 0, cf: 0.38, ch: 10.5, ms: 1500, ease: 'out', from: 0.55, to: 0.05, note: '낮은 타점에서 높이 올려 상대 후위로(시간을 범)' },
  push: { h0: 2.0, h1: 0, cf: 0.35, ch: 2.25, ms: 600, ease: 'linear', from: 0.57, to: 0.25, note: '네트보다 높은 타점에서 빠르고 평평하게 밀어 상대 중위' },
  drive: { h0: 1.35, h1: 0.6, cf: 0.5, ch: 2.1, ms: 650, ease: 'linear', from: 0.72, to: 0.2, note: '어깨 높이에서 네트를 낮게 넘는 빠르고 평평한 궤적' },
  clear: { h0: 2.7, h1: 0, cf: 0.5, ch: 12.5, ms: 1700, ease: 'out', from: 0.93, to: 0.04, note: '머리 위 높은 타점에서 매우 높고 깊게 상대 후위' },
  drop: { h0: 2.7, h1: 0, cf: 0.55, ch: 4.7, ms: 1150, ease: 'out', from: 0.92, to: 0.39, note: '높은 타점에서 네트를 살짝 넘어 상대 전위에 떨어짐' },
  smash: { h0: 3.1, h1: 0, cf: 0.175, ch: 3.25, ms: 450, ease: 'linear', from: 0.9, to: 0.16, note: '높은 타점에서 아래로 강하고 빠르게' },
  cut_drop: { h0: 2.7, h1: 0, cf: 0.9, ch: 3.1, ms: 1000, ease: 'out', from: 0.92, to: 0.42, note: '깎아 쳐 속도를 줄이고 네트 앞에 더 가깝게 떨어뜨림' },
  cut_smash: { h0: 3.0, h1: 0, cf: 0.475, ch: 2.7, ms: 600, ease: 'linear', from: 0.9, to: 0.22, note: '깎아 쳐 각도를 바꾼 빠른 공격(스매시보다 느리고 짧게)' },
}

export const trajOf = (t: Technique): Traj => { const p = PRESETS[t]; return { h0: p.h0, h1: p.h1, cf: p.cf, ch: p.ch, ms: p.ms, ease: p.ease } }
/** 기술 프리셋으로 타격 만들기(우리 편 → 상대 편 기본 장면, x 고정) */
export const presetShot = (t: Technique, x = 0.5): ShotSpec => ({ technique: t, from: { x, y: PRESETS[t].from }, to: { x, y: PRESETS[t].to }, traj: trajOf(t) })
/** 상대가 치는 장면(위아래 뒤집기) */
export const mirrorShot = (s: ShotSpec): ShotSpec => ({ ...s, from: { x: 1 - s.from.x, y: 1 - s.from.y }, to: { x: 1 - s.to.x, y: 1 - s.to.y } })

const easeT = (k: 'out' | 'linear', t: number) => (k === 'linear' ? t : 1 - Math.pow(1 - t, 1.6))

/** 거리 비율 p에서 베지어 매개변수 s(조절점 비율 cf가 0.5가 아니면 정점이 앞·뒤로 치우침) */
function bezierParam(p: number, cf: number) {
  const a = 1 - 2 * cf, b = 2 * cf, c = -p
  if (Math.abs(a) < 1e-6) return p / b
  return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a)
}

/** t(0–1 시간) → 위치(정규화)·높이(m)·진행 비율 */
export function sample(shot: ShotSpec, t: number): Pt & { h: number; p: number } {
  const { traj: r } = shot
  const p = Math.min(1, Math.max(0, easeT(r.ease, Math.min(1, Math.max(0, t)))))
  const s = bezierParam(p, r.cf)
  const h = (1 - s) * (1 - s) * r.h0 + 2 * (1 - s) * s * r.ch + s * s * r.h1
  return { x: shot.from.x + (shot.to.x - shot.from.x) * p, y: shot.from.y + (shot.to.y - shot.from.y) * p, h: Math.max(0, h), p }
}

/** 네트를 지나는 순간의 높이(m). 네트를 지나지 않으면 null */
export function heightAtNet(shot: ShotSpec): number | null {
  const y0 = shot.from.y, y1 = shot.to.y
  if ((y0 - 0.5) * (y1 - 0.5) > 0 || y0 === y1) return null
  const pNet = (0.5 - y0) / (y1 - y0)
  let lo = 0, hi = 1
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (sample(shot, m).p < pNet) lo = m; else hi = m }
  return sample(shot, lo).h
}

/** 가장 높은 점(m) */
export const apexOf = (shot: ShotSpec) => Math.max(...Array.from({ length: 41 }, (_, i) => sample(shot, i / 40).h))

/** 옆 시점 좌표: 우리 편 뒤 라인을 0으로 한 진행 거리(m) */
export const sideD = (y: number) => (1 - y) * COURT_L
export const sidePath = (shot: ShotSpec, n = 40) => Array.from({ length: n + 1 }, (_, i) => { const s = sample(shot, i / n); return { d: sideD(s.y), h: s.h } })

const MID = 0.5
/** 떨어지는 구역 이름(네트에서 거리) */
export function zoneName(y: number) {
  const m = Math.abs(MID - y) * COURT_L
  return m < 2 ? '네트 앞(전위)' : m < 4.6 ? '가운데(중위)' : '뒤쪽(후위)'
}
