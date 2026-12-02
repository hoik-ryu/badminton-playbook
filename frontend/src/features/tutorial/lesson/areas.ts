// (CP-011, FR-032·AC-207) 코트 강조 프리셋·대형 프리셋(정규화 좌표). Studio 선택지와 게임이 같은 표를 씀.
// 실제 코트 비율: 길이 13.4m(y), 폭 6.1m(x). 라인 위치를 비율로 둠(단식 사이드라인 0.46m, 숏서비스 라인 네트에서 1.98m, 복식 롱서비스 라인 뒤 라인에서 0.76m).
import { serverOf } from './serve'
import type { Highlight, PlayerId, Players, Pt, Rect, Score } from './types'

const L = 13.4, W = 6.1
const SS = 0.46 / W // 단식 사이드라인
const SHORT = 1.98 / L // 네트 ~ 숏서비스 라인
const LONG_D = 0.76 / L // 뒤 라인 ~ 복식 롱서비스 라인
const NET = 0.5
const R = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x0, y0, x1, y1 })

/** 프리셋 영역: 이름(Studio 표시) + 사각형. 우리 편 = 아래(y 0.5–1), 상대 편 = 위. 좌우는 그 편 선수가 네트를 보고 선 기준 */
export const AREAS: Record<string, { label: string; rect: Rect }> = {
  our_half: { label: '우리 코트 전체', rect: R(0, NET, 1, 1) },
  opp_half: { label: '상대 코트 전체', rect: R(0, 0, 1, NET) },
  our_front: { label: '우리 전위', rect: R(0, NET, 1, NET + SHORT) },
  our_mid: { label: '우리 중위', rect: R(0, NET + SHORT, 1, 0.82) },
  our_back: { label: '우리 후위', rect: R(0, 0.82, 1, 1) },
  opp_front: { label: '상대 전위', rect: R(0, NET - SHORT, 1, NET) },
  opp_mid: { label: '상대 중위', rect: R(0, 0.18, 1, NET - SHORT) },
  opp_back: { label: '상대 후위', rect: R(0, 0, 1, 0.18) },
  our_left: { label: '우리 왼쪽 절반', rect: R(0, NET, 0.5, 1) },
  our_right: { label: '우리 오른쪽 절반', rect: R(0.5, NET, 1, 1) },
  opp_left: { label: '상대 왼쪽 절반(상대 기준)', rect: R(0.5, 0, 1, NET) },
  opp_right: { label: '상대 오른쪽 절반(상대 기준)', rect: R(0, 0, 0.5, NET) },
  our_serve_right: { label: '우리 오른쪽 서비스 코트(복식)', rect: R(0.5, NET + SHORT, 1, 1 - LONG_D) },
  our_serve_left: { label: '우리 왼쪽 서비스 코트(복식)', rect: R(0, NET + SHORT, 0.5, 1 - LONG_D) },
  opp_serve_right: { label: '상대 오른쪽 서비스 코트(복식)', rect: R(0, LONG_D, 0.5, NET - SHORT) },
  opp_serve_left: { label: '상대 왼쪽 서비스 코트(복식)', rect: R(0.5, LONG_D, 1, NET - SHORT) },
  our_serve_valid: { label: '우리 복식 서브 유효 범위', rect: R(0, NET + SHORT, 1, 1 - LONG_D) },
  opp_serve_valid: { label: '상대 복식 서브 유효 범위', rect: R(0, LONG_D, 1, NET - SHORT) },
  our_rally_doubles: { label: '우리 복식 랠리 유효 범위', rect: R(0, NET, 1, 1) },
  opp_rally_doubles: { label: '상대 복식 랠리 유효 범위', rect: R(0, 0, 1, NET) },
  our_doubles_alley_left: { label: '우리 왼쪽 복식 옆줄 구역', rect: R(0, NET, SS, 1) },
  our_doubles_alley_right: { label: '우리 오른쪽 복식 옆줄 구역', rect: R(1 - SS, NET, 1, 1) },
  our_back_alley: { label: '우리 롱서비스 라인 뒤(서브 OUT·랠리 IN)', rect: R(0, 1 - LONG_D, 1, 1) },
  opp_back_alley: { label: '상대 롱서비스 라인 뒤(서브 OUT·랠리 IN)', rect: R(0, 0, 1, LONG_D) },
  net_zone: { label: '네트 주변', rect: R(0, NET - 0.03, 1, NET + 0.03) },
}
// 6·9분할 칸(우리 편, CP-009 zones와 같은 순서: 네트 쪽부터, 왼쪽부터)
for (const g of [6, 9] as const) {
  const cols = g === 6 ? 2 : 3
  for (let z = 1; z <= g; z++) {
    const r = Math.floor((z - 1) / cols), c = (z - 1) % cols
    AREAS[`zone${g}_${z}`] = { label: `${g}분할 ${z}번`, rect: R(c / cols, NET + (r * 0.5) / 3, (c + 1) / cols, NET + ((r + 1) * 0.5) / 3) }
  }
}

export const rectOf = (h: Highlight): Rect | null => (h.area ? AREAS[h.area]?.rect ?? null : h.rect ?? null)

/** 대형 프리셋(우리 편 두 선수). Studio '대형 프리셋'과 대형 카드에 씀 */
export const FORMATIONS: Record<string, { label: string; me: Pt; partner: Pt }> = {
  attack: { label: '앞뒤(공격) — 나 앞', me: { x: 0.5, y: 0.62 }, partner: { x: 0.5, y: 0.86 } },
  attack_back: { label: '앞뒤(공격) — 나 뒤', me: { x: 0.5, y: 0.86 }, partner: { x: 0.5, y: 0.62 } },
  defense: { label: '좌우(수비) — 나 오른쪽', me: { x: 0.75, y: 0.76 }, partner: { x: 0.25, y: 0.76 } },
  defense_left: { label: '좌우(수비) — 나 왼쪽', me: { x: 0.25, y: 0.76 }, partner: { x: 0.75, y: 0.76 } },
  both_front: { label: '둘 다 앞', me: { x: 0.7, y: 0.6 }, partner: { x: 0.3, y: 0.6 } },
  both_back: { label: '둘 다 뒤', me: { x: 0.7, y: 0.9 }, partner: { x: 0.3, y: 0.9 } },
  both_left: { label: '둘 다 왼쪽', me: { x: 0.3, y: 0.7 }, partner: { x: 0.22, y: 0.86 } },
  both_right: { label: '둘 다 오른쪽', me: { x: 0.78, y: 0.86 }, partner: { x: 0.7, y: 0.7 } },
  ready: { label: '기본 자리', me: { x: 0.62, y: 0.74 }, partner: { x: 0.38, y: 0.78 } },
}
/** 상대 편 대형(위아래·좌우 뒤집기) */
export const mirrorPt = (p: Pt): Pt => ({ x: 1 - p.x, y: 1 - p.y })
export const OPP_FORMATIONS: Record<string, { oppA: Pt; oppB: Pt }> = Object.fromEntries(
  Object.entries(FORMATIONS).map(([k, f]) => [k, { oppA: mirrorPt(f.me), oppB: mirrorPt(f.partner) }]),
)

/** 서브 판단: 지금 서버의 서비스 코트 강조 */
export function serveHighlight(s: Score): Highlight {
  const sv = serverOf(s)
  const ours = sv.team === 'us'
  return { area: `${ours ? 'our' : 'opp'}_serve_${sv.side}`, tone: 'mint', label: `${sv.side === 'right' ? '오른쪽' : '왼쪽'} 서비스 코트` }
}

export const PLAYER_KO: Record<PlayerId, string> = { me: '나', partner: '파트너', oppA: '상대 A', oppB: '상대 B' }
export const DEFAULT_PLAYERS: Players = { me: FORMATIONS.ready!.me, partner: FORMATIONS.ready!.partner, oppA: { x: 0.38, y: 0.26 }, oppB: { x: 0.62, y: 0.22 } }
