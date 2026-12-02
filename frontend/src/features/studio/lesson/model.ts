// (CP-011, AC-209) Studio 단계 편집기 모델 — 새 스테이지·단계·동작·보기 기본값과 편집 도우미(순수 함수).
// 기본값은 게임이 그대로 재생할 수 있는 완전한 값(Studio 제작 기능 = 게임 지원 기능, 하드코딩 없음).
import { DEFAULT_PLAYERS, FORMATIONS } from '../../tutorial/lesson/areas'
import { presetShot } from '../../tutorial/lesson/shots'
import type { Action, ActionKind, Choice, LessonStage, QType, Step, StepKind } from '../../tutorial/lesson/types'

import type { CSSProperties } from 'react'

export const row: CSSProperties = { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }
export const stepsBefore = (steps: Step[], i: number) => steps.slice(0, i).filter((s) => s.kind !== 'question' && s.kind !== 'action')
export const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T
let seq = 0
export const uid = (p: string) => `${p}-${Date.now().toString(36)}${(seq++).toString(36)}`

export function newStage(course: string, no: number, title: string, version = 2): LessonStage {
  return {
    id: `${course}-${no}-v${version}`, course, no, version, title, minutes: 5, thumbnail: null, format: 'scenario-v2',
    initial: { players: DEFAULT_PLAYERS, shuttle: { x: 0.5, y: 0.5, h: 0, status: 'down' }, score: null },
    steps: [newStep('explain'), newStep('question')],
  }
}

export function newAction(t: ActionKind): Action {
  switch (t) {
    case 'setup': return { t, players: { me: FORMATIONS.ready!.me, partner: FORMATIONS.ready!.partner }, ms: 600 }
    case 'move': return { t, player: 'me', to: { x: 0.5, y: 0.75 }, ms: 700 }
    case 'shot': return { t, hitter: 'oppA', shot: { ...presetShot('clear'), from: { x: 0.5, y: 0.07 }, to: { x: 0.5, y: 0.93 } }, after: 'grounded' }
    case 'shuttle': return { t, at: { x: 0.5, y: 0.75 }, h: 1, status: 'ready', ms: 1 }
    case 'score': return { t, score: { us: 0, them: 0, serving: 'us', usRight: 'me', themRight: 'oppA' } }
    case 'rally': return { t, winner: 'us' }
    case 'servePos': return { t, ms: 700 }
    case 'wait': return { t, ms: 500 }
  }
}

const textChoices = (labels: string[]): Choice[] => labels.map((l, i) => ({ id: `c${i + 1}`, label: l, media: 'text' }))

export function newQuestion(qtype: QType): NonNullable<Step['q']> {
  const base = { qtype, prompt: '질문을 입력하세요', display: 'list' as const, choices: textChoices(['보기 1', '보기 2']), answer: ['c1'], retry: true, reviewStepId: null, feedback: { correct: '정답 해설', wrong: '오답 해설', near: '' }, after: [] as Action[] }
  switch (qtype) {
    case 'multi': return { ...base, choices: textChoices(['보기 1', '보기 2', '보기 3']), answer: ['c1', 'c2'], feedback: { ...base.feedback, near: '빠진 정답이 있어요' } }
    case 'inout': return { ...base, display: 'big', choices: [{ id: 'in', label: 'IN', media: 'text' }, { id: 'out', label: 'OUT', media: 'text' }], answer: ['in'] }
    case 'rule': return { ...base, display: 'big', choices: [{ id: 'ok', label: '정상', media: 'text' }, { id: 'foul', label: '반칙', media: 'text' }], answer: ['foul'] }
    case 'technique': return { ...base, display: 'grid', choices: (['drop', 'smash', 'clear', 'drive'] as const).map((t) => ({ id: t, label: { drop: '드롭', smash: '스매시', clear: '하이클리어', drive: '드라이브' }[t], media: 'text' as const })), answer: ['smash'] }
    case 'formation': return { ...base, display: 'cards', choices: [
      { id: 'attack', label: '앞뒤(공격)', media: 'formation', formation: { me: FORMATIONS.attack!.me, partner: FORMATIONS.attack!.partner } },
      { id: 'defense', label: '좌우(수비)', media: 'formation', formation: { me: FORMATIONS.defense!.me, partner: FORMATIONS.defense!.partner } },
    ], answer: ['defense'] }
    case 'position': return { ...base, display: 'court', choices: [], answer: [], grid: 6, zones: Object.fromEntries([1, 2, 3, 4, 5, 6].map((z) => [String(z), { verdict: z === 1 ? ('correct' as const) : ('wrong' as const), feedback: '' }])) }
    case 'player': return { ...base, display: 'court', choices: [], answer: ['me'], players: ['me', 'partner'] }
    case 'serve': return { ...base, display: 'court', choices: [], answer: [], serveAsk: 'both' }
    case 'sequence': return { ...base, choices: [], answer: [], checkpoints: [1, 2].map((k) => ({ id: `cp${k}`, prompt: `${k}번 지점 질문`, actions: [], choices: textChoices(['보기 1', '보기 2']), answer: ['c1'], feedback: { correct: '맞아요', wrong: '아니에요' } })) }
    default: return base
  }
}

export function newStep(kind: StepKind): Step {
  const base: Step = { id: uid(kind), kind, title: { explain: '설명', demo: '시연', compare: '비교', question: '문제', action: '동작', summary: '정리' }[kind], view: 'stadium', actions: [], highlights: [] }
  switch (kind) {
    case 'explain': return { ...base, view: 'none', kicker: '알아보기', body: '', points: [], figure: null }
    case 'demo': return { ...base, views: ['stadium', 'side', 'both'], showPath: true, actions: [{ t: 'shot', hitter: 'me', shot: presetShot('drop', 0.55), after: 'grounded' }], caption: '' }
    case 'compare': return { ...base, view: 'side', compare: { mode: 'overlay', items: [{ label: '드롭', shot: presetShot('drop') }, { label: '하이클리어', shot: presetShot('clear') }] } }
    case 'action': return { ...base, actions: [newAction('wait')] }
    case 'summary': return { ...base, view: 'none', summary: [{ title: '핵심', text: '', shot: null }] }
    case 'question': return { ...base, q: newQuestion('single') }
  }
}

export const move = <T,>(xs: T[], i: number, d: -1 | 1): T[] => {
  const j = i + d
  if (j < 0 || j >= xs.length) return xs
  const out = [...xs]
  ;[out[i], out[j]] = [out[j]!, out[i]!]
  return out
}
