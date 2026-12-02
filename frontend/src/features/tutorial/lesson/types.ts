// (CP-011) 단계형 교육 시나리오(scenario-v2) 데이터 형식 — 게임(LessonGame)·Studio 단계 편집기·서버 검사(backend scenario_v2.py)가 같은 형식을 씀.
// 한 스테이지(챕터) = 단계 목록. 단계마다 '들어가면 재생할 동작'(배치·자동 이동·자동 타격·셔틀·점수·서브권·대기)과
// 내용(설명·시연·비교·문제·학습 완료)을 자유롭게 조합합니다(FR-028). 화면은 단계 데이터가 정하고 종류별 하드코딩 분기는 없습니다.
// 좌표: CP-009와 같은 코트 정규화 좌표(x 0 왼쪽 → 1 오른쪽, y 0 상대 뒤 → 0.5 네트 → 1 우리 뒤). 높이는 m.
import type { PlayerId, Pt, ShuttleStatus } from '../scenario/types'

export type { PlayerId, Pt, ShuttleStatus }
export const LESSON_FORMAT = 'scenario-v2'

export type Technique =
  | 'short_serve' | 'long_serve' | 'hairpin' | 'lift' | 'push' | 'drive' | 'clear' | 'drop' | 'smash' | 'cut_drop' | 'cut_smash'

/** 궤적 값(같은 값으로 위·옆 시점을 함께 그림): 타점 높이·도착 높이·조절점(거리 비율·높이)·비행 시간·시간 흐름 */
export interface Traj { h0: number; h1: number; cf: number; ch: number; ms: number; ease: 'out' | 'linear' }
/** 타격 한 번. technique은 이름표(공개 응답의 문제 단계에서는 지워짐 — 궤적 값만으로 재생) */
export interface ShotSpec { technique: Technique | null; from: Pt; to: Pt; traj: Traj }

export type Tone = 'mint' | 'blue' | 'warn' | 'danger'
export interface Rect { x0: number; y0: number; x1: number; y1: number }
/** 코트 강조: 프리셋 영역(areas.ts) 또는 사용자 정의 사각형 */
export interface Highlight { area: string | null; rect?: Rect | null; tone: Tone; label?: string; dashed?: boolean }

export type Team = 'us' | 'them'
/** 점수판·서브 상태. usRight/themRight = 지금 그 팀의 오른쪽 서비스 코트에 선 선수(각 팀이 네트를 보고 선 기준) */
export interface Score { us: number; them: number; serving: Team; usRight: 'me' | 'partner'; themRight: 'oppA' | 'oppB' }

interface ActionBase { withPrev?: boolean; delayMs?: number }
export type Action =
  | (ActionBase & { t: 'setup'; players: Partial<Record<PlayerId, Pt>>; ms: number })
  | (ActionBase & { t: 'move'; player: PlayerId; to: Pt; ms: number })
  | (ActionBase & { t: 'shot'; hitter: PlayerId | null; shot: ShotSpec; after: 'receivable' | 'grounded' })
  | (ActionBase & { t: 'shuttle'; at: Pt; h: number; status: ShuttleStatus; ms: number })
  | (ActionBase & { t: 'score'; score: Score })
  | (ActionBase & { t: 'rally'; winner: Team })
  | (ActionBase & { t: 'servePos'; ms: number })
  | (ActionBase & { t: 'wait'; ms: number })
export type ActionKind = Action['t']

export type View = 'stadium' | 'side' | 'both' | 'none'
export type StepKind = 'explain' | 'demo' | 'compare' | 'question' | 'action' | 'summary'

export type QType = 'position' | 'player' | 'single' | 'multi' | 'technique' | 'formation' | 'inout' | 'rule' | 'serve' | 'sequence'
export type ChoiceMedia = 'text' | 'trajectory' | 'formation' | 'area'
export type Display = 'list' | 'grid' | 'cards' | 'big' | 'court'
export interface Choice {
  id: string
  label: string
  media: ChoiceMedia
  shot?: ShotSpec | null
  formation?: Partial<Record<PlayerId, Pt>> | null
  area?: Highlight | null
  /** 이 보기를 골랐을 때 해설(서버 전용 — 판정 뒤 공개) */
  feedback?: string
}
export interface Checkpoint {
  id: string
  prompt: string
  /** 이 지점까지 재생할 동작(지점 사이 이어서 재생) */
  actions: Action[]
  choices: Choice[]
  answer: string[]
  feedback: { correct: string; wrong: string }
}
export interface ZoneJudge { verdict: 'correct' | 'near' | 'wrong'; feedback: string; target?: Pt | null }
export interface Question {
  qtype: QType
  prompt: string
  hint?: string
  display: Display
  choices: Choice[]
  /** 정답 보기 id(서버 전용). 서브는 점수 상태로 서버가 계산하므로 비워 둠 */
  answer: string[]
  retry: boolean
  /** 오답이면 다시 볼 설명·시연 단계 */
  reviewStepId: string | null
  feedback: { correct: string; wrong: string; near: string }
  /** 판정 뒤 재생(정답 움직임·서브 시연 등, 서버 전용 — 판정 뒤 공개) */
  after: Action[]
  grid?: 6 | 9
  zones?: Record<string, ZoneJudge>
  players?: PlayerId[]
  serveAsk?: 'server' | 'side' | 'both'
  checkpoints?: Checkpoint[]
}

export interface Step {
  id: string
  kind: StepKind
  title: string
  view: View
  /** 바꿔 볼 수 있는 시점(없으면 view만) */
  views?: View[]
  actions: Action[]
  highlights: Highlight[]
  showPath?: boolean
  loop?: boolean
  scoreboard?: boolean
  // explain
  kicker?: string
  body?: string
  points?: { k: string; v: string }[]
  figure?: ShotSpec | null
  // demo
  caption?: string
  // compare
  compare?: { mode: 'overlay' | 'sequence'; items: { label: string; shot?: ShotSpec | null; formation?: Partial<Record<PlayerId, Pt>> | null }[] }
  // summary
  summary?: { title: string; text: string; shot?: ShotSpec | null }[]
  // question
  q?: Question
}

export interface Players { me: Pt; partner: Pt; oppA: Pt; oppB: Pt }
export interface LessonStage {
  id: string
  course: string
  no: number
  version: number
  title: string
  minutes: number
  thumbnail: string | null
  format: 'scenario-v2'
  initial: { players: Players; shuttle: { x: number; y: number; h: number; status: ShuttleStatus }; score: Score | null }
  steps: Step[]
}

// ── 판정(서버와 같은 형식) ──
export type LessonVerdict = 'correct' | 'near' | 'wrong'
export type ChoiceMark = 'correct' | 'wrong' | 'missed'
/** 판정 요청 응답 — 형태별 필요한 것만 */
export interface LessonAnswer { choices?: string[]; zone?: number; player?: string; server?: string; side?: 'left' | 'right'; checkpoint?: number }
export interface LessonReveal {
  verdict: LessonVerdict
  feedback: string
  /** 보기별 표시(근접이면 고른 것만 — 빠진 정답은 다시 고를 수 있게 숨김) */
  marks: Record<string, ChoiceMark>
  /** 정답(보기 id·칸 번호·선수·서브) — 근접이면 비움 */
  correct: string[]
  after: Action[]
  serve?: { server: string; side: 'left' | 'right' } | null
  checkpoint?: { index: number; verdict: 'correct' | 'wrong'; feedback: string; last: boolean; allFirst: boolean | null } | null
  target?: Pt | null
  /** 판정 뒤 공개: 궤적 카드 보기의 기술 */
  techniques?: Record<string, Technique>
}

export const TECHNIQUE_LABEL: Record<Technique, string> = {
  short_serve: '숏서브', long_serve: '롱서브', hairpin: '헤어핀', lift: '언더(리프트)', push: '푸시', drive: '드라이브',
  clear: '하이클리어', drop: '드롭', smash: '스매시', cut_drop: '커트(드롭)', cut_smash: '커트(스매시)',
}
export const QTYPE_LABEL: Record<QType, string> = {
  position: '위치 선택', player: '선수 선택', single: '하나 고르기', multi: '여러 개 고르기', technique: '기술 고르기', formation: '대형 고르기',
  inout: 'IN/OUT', rule: '규칙(정상/반칙)', serve: '서브 판단', sequence: '순서대로 판단',
}
export const STEP_LABEL: Record<StepKind, string> = { explain: '설명', demo: '시연', compare: '비교', question: '문제', action: '동작', summary: '학습 완료' }
export const ACTION_LABEL: Record<ActionKind, string> = {
  setup: '선수 배치', move: '자동 이동', shot: '자동 타격', shuttle: '셔틀 이동', score: '점수·서브권 설정', rally: '랠리 결과(규칙 계산)', servePos: '서브 위치로', wait: '대기',
}
