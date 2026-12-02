// (CP-009) 튜토리얼 시나리오 공통 모듈 — 제품 게임(실제 원근 경기장)과 콘텐츠 편집기(CP-010부터 Studio, features/studio)가 함께 씀(같은 데이터·같은 선택이면 같은 흐름, AC-185).
// 시나리오 데이터 스키마 v1 — 편집기·미리보기 엔진이 공유하는 유일한 데이터 형식.
// 좌표는 코트 전체 정규화 좌표: x 0(왼쪽 사이드라인)→1(오른쪽), y 0(상대 뒤 라인)→0.5(네트)→1(우리 뒤 라인).
// 영역 번호(6·9분할)는 저장하지 않고 좌표에서 계산만 합니다(분할을 바꿔도 좌표는 그대로).

export const SCHEMA_VERSION = 1

export type Pt = { x: number; y: number }
export type PlayerId = 'me' | 'partner' | 'oppA' | 'oppB'
export const PLAYERS: PlayerId[] = ['me', 'partner', 'oppA', 'oppB']
export type EntityId = PlayerId | 'shuttle'
export type Grid = 6 | 9
export type Side = 'our' | 'opp'

/** ready: 타구 대기(누군가 들고 있음) · receivable: 날아와 받아칠 수 있는 상태(공중) · down: 바닥에 떨어짐(랠리 종료) */
export type ShuttleStatus = 'ready' | 'receivable' | 'down'
export type ShuttleState = Pt & { h: number; status: ShuttleStatus; hidden?: boolean }
export type State = Record<PlayerId, Pt> & { shuttle: ShuttleState }

export type ShotType = 'clear' | 'drop' | 'smash' | 'drive' | 'hairpin' | 'lift' | 'push' | 'serve' | 'none'
export type Verdict = 'correct' | 'near' | 'wrong'

/** 순서 규칙: withPrev=false면 새 묶음(앞 묶음의 모든 이벤트가 끝난 뒤 시작), true면 앞 이벤트와 같은 묶음(묶음 시작 + 지연) */
interface BaseEvent {
  id: string
  withPrev: boolean
  delayMs: number
  durationMs: number
  note?: string
}
export interface ShotEvent extends BaseEvent {
  kind: 'shot'
  hitter: PlayerId | null
  shotType: ShotType | null // null = 미입력(기존 데이터 변환 등)
  from: Pt | null // null = 그 시점의 실제 셔틀 위치(자동)
  to: Pt | null
  after: 'receivable' | 'grounded'
  endH?: number | null // 도착 높이(m). 없으면 프리셋
  arc?: number | null // 궤적 높이(m). 없으면 프리셋
}
export interface MoveEvent extends BaseEvent {
  kind: 'move'
  player: PlayerId
  to: Pt | null // 출발은 항상 그 시점의 실제 위치(순간이동 없음)
}
/** 셔틀 위치·상태를 명시적으로 바꾸는 이벤트(줍기·서브 준비 등) */
export interface ShuttleEvent extends BaseEvent {
  kind: 'shuttle'
  to: Pt | null
  h: number
  status: ShuttleStatus
}
export type GameEvent = ShotEvent | MoveEvent | ShuttleEvent

export type Formation = Partial<Record<PlayerId, Pt>>
/** 영역 번호에 의존하는 데이터는 모두 여기(분할별로 따로 보존) */
export interface ZoneAnswer {
  verdict: Verdict | null
  feedback: string
  target?: Pt | null // 선택 시 '나'가 이동할 세부 좌표(없으면 영역 중앙)
  formation?: Formation | null // 이 칸을 골랐을 때 공개할 대응 대형(없으면 공통 권장 대형)
}
export type AnswerMap = Record<string, ZoneAnswer>

export interface Problem {
  id: string
  scenarioId: string
  title: string
  situation: string
  prompt: string
  goal: string
  hint: string
  link: { mode: 'independent' | 'continued'; prevId: string | null }
  grids: { our: Grid; opp: Grid; answer: Grid }
  initial: State | null // continued면 null(이전 문제 final을 참조로 읽음)
  events: GameEvent[]
  askAt: { eventId: string | null; progress: number } | null // eventId null = 모든 이벤트가 끝난 뒤
  choiceMoveMs: number
  answers: { '6': AnswerMap; '9': AnswerMap }
  recommended: Formation
  afterEvents: GameEvent[]
  final: State | null // 다음 문제가 이어받을 대표 최종 대형(없으면 후속 이벤트 끝 상태로 끝남)
  finalMoveMs: number
  branches: null // 향후 분기 확장 예약
  sample?: boolean // 검증용 샘플 표시
  source?: string // 기존 튜토리얼 초안 변환 출처
  notes?: string
  origin?: ProblemOrigin // 제품 콘텐츠에서 가져온 문제(없으면 편집기에서 새로 만든 문제)
}

/** 제품 콘텐츠 출처(스키마 v1 선택 필드 — 없어도 그대로 동작) */
export interface ProblemOrigin {
  kind: 'product'
  course: string // 제품 과정 id(intro 등)
  stageId: string // 제품 스테이지 id(starter-1-v1 등)
  situationNo: number // 제품 상황 번호
  baseHash: string // 가져올 때 변환 결과 지문 — 현재 문제와 다르면 '편집됨'
  importedAt: string
  review: string[] // 원본에 없어 비워 둔 정보(검토 필요)
  removedInProduct?: boolean // 최근 가져오기에서 제품에 없던 문제
}

export interface Scenario {
  id: string
  stageId: string
  title: string
  kind: 'rally' | 'set'
  problemIds: string[]
  sample?: boolean
  productSet?: boolean // 제품 스테이지의 기존 문제 묶음
}
export interface Stage {
  id: string
  courseId: string
  title: string
  // 제품 스테이지 매핑. (CP-009) fileHash = 마지막으로 읽거나 저장한 서버 파일 지문(동시 수정 감지), savedSig = 그때의 편집기 내보내기 지문(저장 안 된 변경 판단)
  // (CP-010) fileHash = 마지막으로 읽거나 저장한 서버 콘텐츠 지문(초안이 있으면 초안, 없으면 공개본), baseVersion = 그때의 공개 버전,
  // draft = 서버에 미공개 초안이 있음
  product?: { id: string; no: number; version: number; minutes: number; thumbnail: string | null; contentHash: string; fileHash?: string | null; savedSig?: string; baseVersion?: number | null; draft?: boolean }
}
export interface Course {
  id: string
  name: string
  defaultGrid: Grid
  kind?: 'product' | 'sample' | 'editor'
  order?: number
  released?: boolean // 제품 공개 여부
  productGrid?: string // 제품 분할 표기(grid-2x3 등)
  guided?: boolean
  description?: string | null
}
export interface Doc {
  schemaVersion: number
  meta: { title: string; updatedAt: string; productSync?: ProductSyncMeta }
  courses: Course[]
  stages: Stage[]
  scenarios: Scenario[]
  problems: Record<string, Problem>
}

export interface ProductSyncMeta {
  at: string // 마지막 가져오기 시각
  readAt: string // 그때 읽은 제품 파일 시각
  deleted: string[] // 편집기에서 지운 제품 문제 키(stageId#no) — 다시 가져와도 되살리지 않음
}

export const PLAYER_LABEL: Record<EntityId, string> = { me: '나', partner: '파트너', oppA: '상대 A', oppB: '상대 B', shuttle: '셔틀콕' }
export const SHOT_LABEL: Record<ShotType, string> = {
  clear: '클리어', drop: '드롭', smash: '스매시', drive: '드라이브', hairpin: '헤어핀', lift: '언더(리프트)', push: '푸시', serve: '서브', none: '타구 없음',
}
export const VERDICT_LABEL: Record<Verdict, string> = { correct: '정답', near: '근접 정답', wrong: '오답' }
export const isOurPlayer = (p: PlayerId) => p === 'me' || p === 'partner'
