// (CP-011, FR-031·ASM-040) 복식 서브 규칙(BWF 공식 규칙 — SMAPSH 청백전 자체 설정과 구분).
//  - 서브 팀 점수가 짝수(0 포함)면 오른쪽, 홀수면 왼쪽 서비스 코트에서 서브. 서버는 그 서비스 코트에 서 있는 선수
//  - 서브 팀이 랠리를 이기면: 1점, 같은 서버가 계속 서브하고 두 선수가 좌우를 바꿈
//  - 리시브 팀이 랠리를 이기면: 1점, 서브권이 넘어감, 아무도 좌우를 바꾸지 않음(새 서버 = 점수 짝·홀에 맞는 쪽 선수)
//  - 서브는 대각선 상대 서비스 코트로, 그 코트에 선 선수(지정 리시버)만 받음
// 서버 판정(backend serve 계산)과 같은 규칙 — 골든 JSON으로 일치 확인(lesson.test.ts·test_tutorial_lesson.py).
import type { PlayerId, Players, Pt, Score, Team } from './types'

export const side = (n: number): 'right' | 'left' => (n % 2 === 0 ? 'right' : 'left')
const other = <T extends string>(a: T, b: T, x: T) => (x === a ? b : a)
const leftOfUs = (s: Score) => other('me', 'partner', s.usRight)
const leftOfThem = (s: Score) => other('oppA', 'oppB', s.themRight)

/** 지금 서버와 서는 쪽, 리시버 */
export function serverOf(s: Score): { team: Team; server: PlayerId; side: 'left' | 'right'; receiver: PlayerId } {
  if (s.serving === 'us') {
    const sd = side(s.us)
    const server = sd === 'right' ? s.usRight : leftOfUs(s)
    // 대각선: 우리 오른쪽 ↔ 상대 오른쪽(서로 마주 보므로 대각선은 같은 '오른쪽')
    const receiver = sd === 'right' ? s.themRight : leftOfThem(s)
    return { team: 'us', server, side: sd, receiver }
  }
  const sd = side(s.them)
  const server = sd === 'right' ? s.themRight : leftOfThem(s)
  const receiver = sd === 'right' ? s.usRight : leftOfUs(s)
  return { team: 'them', server, side: sd, receiver }
}

/** 랠리 결과를 규칙대로 반영 */
export function afterRally(s: Score, winner: Team): Score {
  if (winner === 'us') {
    if (s.serving === 'us') return { ...s, us: s.us + 1, usRight: leftOfUs(s) as 'me' | 'partner' }
    return { ...s, us: s.us + 1, serving: 'us' }
  }
  if (s.serving === 'them') return { ...s, them: s.them + 1, themRight: leftOfThem(s) as 'oppA' | 'oppB' }
  return { ...s, them: s.them + 1, serving: 'them' }
}

// 서비스 코트 안 서는 자리(정규화). 우리 편은 네트를 위로 보고 서므로 오른쪽 = x 큼, 상대 편은 반대
const US = { serveY: 0.69, backY: 0.85, rx: 0.72, lx: 0.28 }
const THEM = { serveY: 0.31, backY: 0.15, rx: 0.28, lx: 0.72 }

/** 서브 직전 네 선수 자리: 서버·리시버는 서비스 코트 앞쪽, 파트너들은 뒤 가운데 쪽 */
export function servePositions(s: Score): Players {
  const sv = serverOf(s)
  const usSide = (p: 'me' | 'partner') => (p === s.usRight ? 'r' : 'l')
  const themSide = (p: 'oppA' | 'oppB') => (p === s.themRight ? 'r' : 'l')
  const place = (p: PlayerId): Pt => {
    if (p === 'me' || p === 'partner') {
      const x = usSide(p) === 'r' ? US.rx : US.lx
      const front = sv.server === p || sv.receiver === p
      return front ? { x, y: US.serveY } : { x: x === US.rx ? 0.6 : 0.4, y: US.backY }
    }
    const x = themSide(p) === 'r' ? THEM.rx : THEM.lx
    const front = sv.server === p || sv.receiver === p
    return front ? { x, y: THEM.serveY } : { x: x === THEM.rx ? 0.4 : 0.6, y: THEM.backY }
  }
  return { me: place('me'), partner: place('partner'), oppA: place('oppA'), oppB: place('oppB') }
}

export const SIDE_LABEL = { left: '왼쪽', right: '오른쪽' } as const
