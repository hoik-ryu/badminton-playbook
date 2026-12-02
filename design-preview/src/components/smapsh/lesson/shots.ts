// (CP-011 프리뷰) 기술 궤적 — 같은 타격 데이터로 위 시점(코트 좌표)·옆 시점(거리·높이)을 함께 계산(C-46, AC-198).
// 좌표: 코트 정규화(x 0–1 가로, y 0–1 세로, 위 = 상대 편, 네트 y 0.5). 높이 h는 m. 실제 코트 13.4m × 6.1m, 네트 1.524m.
// 궤적 = (진행 거리, 높이) 평면의 2차 베지어: 출발(타점) → 조절점 → 도착(낙하). 조절점 위치·높이가 기술 모양을 정함.
// 프리셋 값은 실제 기술 특성(타점·정점·네트 통과·비행 시간·낙하)을 기준으로 잡은 기본값이며 단계마다 고칠 수 있음.
export type Technique =
  | 'short_serve' | 'long_serve' | 'hairpin' | 'lift' | 'push' | 'drive' | 'clear' | 'drop' | 'smash' | 'cut_drop' | 'cut_smash'

export const TECHNIQUE_LABEL: Record<Technique, string> = {
  short_serve: '숏서브', long_serve: '롱서브', hairpin: '헤어핀', lift: '언더(리프트)', push: '푸시', drive: '드라이브',
  clear: '하이클리어', drop: '드롭', smash: '스매시', cut_drop: '커트(드롭)', cut_smash: '커트(스매시)',
}

export type Preset = {
  /** 타점 높이(m) */ h0: number
  /** 도착 높이(m, 바닥 0) */ h1: number
  /** 조절점: 출발→도착 거리 비율, 높이(m) */ ctrl: [number, number]
  /** 비행 시간(ms) */ ms: number
  /** 시간 흐름: out = 처음 빠르고 끝에서 느려짐(셔틀 감속), linear = 일정 */ ease: 'out' | 'linear'
  /** 대표 출발·도착(y, 정규화) — 비교·카드에서 쓰는 기본 장면 */ from: number; to: number
  note: string
}

export const COURT_L = 13.4
export const COURT_W = 6.1
export const NET_H = 1.524

// 기본 장면은 우리 편(아래, y > 0.5)에서 상대 편(위)으로 치는 공
export const PRESETS: Record<Technique, Preset> = {
  short_serve: { h0: 1.1, h1: 0, ctrl: [0.875, 2.7], ms: 1000, ease: 'out', from: 0.66, to: 0.33, note: '네트를 낮게 넘어 상대 숏서비스 라인 근처' },
  long_serve: { h0: 1.0, h1: 0, ctrl: [0.42, 8.6], ms: 1500, ease: 'out', from: 0.66, to: 0.07, note: '높이 올려 복식 롱서비스 라인 앞까지' },
  hairpin: { h0: 0.45, h1: 0, ctrl: [0.5, 2.85], ms: 900, ease: 'out', from: 0.54, to: 0.455, note: '네트 바로 아래 낮은 타점에서 네트 위로 살짝 넘겨 네트 앞' },
  lift: { h0: 0.5, h1: 0, ctrl: [0.38, 10.5], ms: 1500, ease: 'out', from: 0.55, to: 0.05, note: '낮은 타점에서 높이 올려 상대 후위로(시간을 범)' },
  push: { h0: 2.0, h1: 0, ctrl: [0.35, 2.25], ms: 600, ease: 'linear', from: 0.57, to: 0.25, note: '네트보다 높은 타점에서 빠르고 평평하게 밀어 상대 중위' },
  drive: { h0: 1.35, h1: 0.6, ctrl: [0.5, 2.1], ms: 650, ease: 'linear', from: 0.72, to: 0.2, note: '어깨 높이에서 네트를 낮게 넘는 빠르고 평평한 궤적' },
  clear: { h0: 2.7, h1: 0, ctrl: [0.5, 12.5], ms: 1700, ease: 'out', from: 0.93, to: 0.04, note: '머리 위 높은 타점에서 매우 높고 깊게 상대 후위' },
  drop: { h0: 2.7, h1: 0, ctrl: [0.55, 4.7], ms: 1150, ease: 'out', from: 0.92, to: 0.39, note: '높은 타점에서 네트를 살짝 넘어 상대 전위에 떨어짐' },
  smash: { h0: 3.1, h1: 0, ctrl: [0.175, 3.25], ms: 450, ease: 'linear', from: 0.9, to: 0.16, note: '높은 타점에서 아래로 강하고 빠르게' },
  cut_drop: { h0: 2.7, h1: 0, ctrl: [0.9, 3.1], ms: 1000, ease: 'out', from: 0.92, to: 0.42, note: '깎아 쳐 속도를 줄이고 네트 앞에 더 가깝게 떨어뜨림' },
  cut_smash: { h0: 3.0, h1: 0, ctrl: [0.475, 2.7], ms: 600, ease: 'linear', from: 0.9, to: 0.22, note: '깎아 쳐 각도를 바꾼 빠른 공격(스매시보다 느리고 짧게)' },
}

export type Shot = { technique: Technique; from: { x: number; y: number }; to: { x: number; y: number }; h0?: number; ctrlH?: number; ms?: number }

export const defaultShot = (t: Technique, x = 0.5): Shot => ({ technique: t, from: { x, y: PRESETS[t].from }, to: { x, y: PRESETS[t].to } })

/** 셔틀은 깃털 때문에 빨리 감속: out = 처음 빠르고 끝에서 느려짐 */
const ease = (k: 'out' | 'linear', t: number) => (k === 'linear' ? t : 1 - Math.pow(1 - t, 1.6))

/** t(0–1 시간) → 위치(정규화 x,y)·높이(m)·진행 비율 */
export function sample(shot: Shot, t: number) {
  const pr = PRESETS[shot.technique]
  const p = Math.min(1, Math.max(0, ease(pr.ease, t)))
  const h0 = shot.h0 ?? pr.h0, h1 = pr.h1, ch = shot.ctrlH ?? pr.ctrl[1], cf = pr.ctrl[0]
  // 진행 거리 비율 s의 베지어(거리축은 직선 보간, 높이축만 베지어 → 조절점 비율 cf로 정점 위치를 조정)
  const s = bezierParam(p, cf)
  const h = (1 - s) * (1 - s) * h0 + 2 * (1 - s) * s * ch + s * s * h1
  return { x: shot.from.x + (shot.to.x - shot.from.x) * p, y: shot.from.y + (shot.to.y - shot.from.y) * p, h: Math.max(0, h), p }
}

/** 거리 비율 p에서 베지어 매개변수 s(조절점 비율 cf가 0.5가 아니면 정점이 앞·뒤로 치우침) */
function bezierParam(p: number, cf: number) {
  // 거리 d(s) = 2(1-s)s·cf + s²  → d = p 인 s를 구함
  const a = 1 - 2 * cf, b = 2 * cf, c = -p
  if (Math.abs(a) < 1e-6) return p / b
  return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a)
}

/** 네트를 지나는 순간의 높이(m) — 기본 장면이 네트를 넘는지 검사용 */
export function heightAtNet(shot: Shot) {
  const y0 = shot.from.y, y1 = shot.to.y
  if ((y0 - 0.5) * (y1 - 0.5) > 0) return null
  const pNet = (0.5 - y0) / (y1 - y0)
  let lo = 0, hi = 1
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (sample(shot, m).p < pNet) lo = m; else hi = m }
  return sample(shot, lo).h
}

/** 옆 시점 경로(진행 거리 m, 높이 m) — 궤적선 그리기용 */
export function sidePath(shot: Shot, n = 40) {
  return Array.from({ length: n + 1 }, (_, i) => {
    const s = sample(shot, i / n)
    return { d: (1 - s.y) * COURT_L, h: s.h }
  })
}
