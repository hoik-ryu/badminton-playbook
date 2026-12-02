// (CP-011, C-45·AC-200·203·205) 문제 판정 — 서버(backend scenario_v2.judge)와 같은 규칙. 게임은 서버 판정만 쓰고,
// 이 함수는 Studio 미리보기·테스트 모드(기록 없음)와 골든 JSON 비교 테스트에 씀.
//  - 하나 고르기(단일·기술·대형·IN/OUT·규칙): 정답 보기면 정답, 아니면 오답(정답 보기 표시·고른 보기 해설)
//  - 여러 개: 정확히 같으면 정답 / 정답만 일부(빠뜨림) = 근접(0점·다시 고르기, 빠진 보기는 숨김) / 정답 아닌 보기 포함 = 오답(보기별 표시·그 보기 해설)
//  - 위치: 칸별 판정(정답·근접·오답) / 선수: 고른 선수 / 서브: 점수 상태로 규칙 계산(서버·위치·둘 다)
//  - 순서: 지점마다 판정·해설, 문제 점수는 모든 지점을 처음에 맞혔을 때만(allFirst)
import { serverOf } from './serve'
import type { ChoiceMark, LessonAnswer, LessonReveal, Question, Score } from './types'

const uniq = (xs: string[]) => [...new Set(xs)]

export function serveAnswer(score: Score | null) {
  if (!score || score.serving !== 'us') return null
  const s = serverOf(score)
  return { server: s.server, side: s.side }
}

/** 서브 응답 보기 id 'me:left' → 서버·위치 */
export const parseServeChoice = (id: string): { server?: string; side?: 'left' | 'right' } => {
  const [server, side] = id.split(':')
  return { server: server || undefined, side: side === 'left' || side === 'right' ? side : undefined }
}

/**
 * @param firstCheckpoints 순서 문제: 지금까지 지점별 첫 판정(true=정답). 마지막 지점에서 allFirst 계산용
 */
export function judgeQuestion(q: Question, ans: LessonAnswer, score: Score | null, firstCheckpoints: boolean[] = []): LessonReveal {
  // 판정 뒤에는 궤적 카드의 기술 이름을 함께 공개(AC-201 — 판정 전 응답에는 없음)
  const techniques = Object.fromEntries(q.choices.filter((c) => c.shot?.technique).map((c) => [c.id, c.shot!.technique!]))
  const base = { after: q.after ?? [], serve: null, checkpoint: null, target: null, techniques }
  const fb = (id: string) => q.choices.find((c) => c.id === id)?.feedback
  switch (q.qtype) {
    case 'multi': {
      const chosen = uniq(ans.choices ?? []).filter((id) => q.choices.some((c) => c.id === id))
      const ok = new Set(q.answer)
      const wrongPicked = chosen.filter((id) => !ok.has(id))
      const missing = q.answer.filter((id) => !chosen.includes(id))
      if (wrongPicked.length) {
        const marks: Record<string, ChoiceMark> = {}
        for (const id of chosen) marks[id] = ok.has(id) ? 'correct' : 'wrong'
        for (const id of missing) marks[id] = 'missed'
        const extra = wrongPicked.map(fb).filter(Boolean).join(' ')
        return { ...base, verdict: 'wrong', feedback: [q.feedback.wrong, extra].filter(Boolean).join(' '), marks, correct: [...q.answer] }
      }
      if (missing.length) {
        return { ...base, after: [], verdict: 'near', feedback: q.feedback.near, marks: Object.fromEntries(chosen.map((id) => [id, 'correct' as const])), correct: [] }
      }
      return { ...base, verdict: 'correct', feedback: q.feedback.correct, marks: Object.fromEntries(chosen.map((id) => [id, 'correct' as const])), correct: [...q.answer] }
    }
    case 'position': {
      const z = String(ans.zone ?? '')
      const zone = q.zones?.[z]
      const v = zone?.verdict === 'correct' || zone?.verdict === 'near' ? zone.verdict : 'wrong'
      const correct = Object.entries(q.zones ?? {}).filter(([, a]) => a.verdict === 'correct').map(([k]) => k).sort((a, b) => Number(a) - Number(b))
      return { ...base, verdict: v, feedback: zone?.feedback || (v === 'correct' ? q.feedback.correct : v === 'near' ? q.feedback.near : q.feedback.wrong), marks: { [z]: v === 'correct' ? 'correct' : 'wrong' }, correct, target: zone?.target ?? null }
    }
    case 'player': {
      const p = ans.player ?? ''
      const ok = q.answer.includes(p)
      return { ...base, verdict: ok ? 'correct' : 'wrong', feedback: ok ? q.feedback.correct : q.feedback.wrong, marks: { [p]: ok ? 'correct' : 'wrong', ...(ok ? {} : Object.fromEntries(q.answer.map((a) => [a, 'correct' as const]))) }, correct: [...q.answer] }
    }
    case 'serve': {
      const exp = serveAnswer(score)
      const ask = q.serveAsk ?? 'both'
      const okServer = ask === 'side' || ans.server === exp?.server
      const okSide = ask === 'server' || ans.side === exp?.side
      const ok = !!exp && okServer && okSide
      const key = `${ask === 'side' ? '' : ans.server ?? ''}:${ask === 'server' ? '' : ans.side ?? ''}`
      const right = exp ? `${ask === 'side' ? '' : exp.server}:${ask === 'server' ? '' : exp.side}` : ''
      return { ...base, verdict: ok ? 'correct' : 'wrong', feedback: ok ? q.feedback.correct : q.feedback.wrong, marks: { [key]: ok ? 'correct' : 'wrong', ...(ok ? {} : { [right]: 'correct' as const }) }, correct: right ? [right] : [], serve: exp }
    }
    case 'sequence': {
      const cps = q.checkpoints ?? []
      const k = ans.checkpoint ?? 0
      const cp = cps[k]
      if (!cp) return { ...base, verdict: 'wrong', feedback: '', marks: {}, correct: [] }
      const pick = ans.choices?.[0] ?? ''
      const ok = cp.answer.includes(pick)
      const last = k === cps.length - 1
      const firsts = [...firstCheckpoints.slice(0, k), ok]
      const allFirst = last ? firsts.length === cps.length && firsts.every(Boolean) : null
      const verdict = last ? (allFirst ? 'correct' : 'wrong') : ok ? 'correct' : 'wrong'
      return {
        ...base, after: last ? q.after ?? [] : [], verdict, feedback: ok ? cp.feedback.correct : cp.feedback.wrong,
        marks: { [pick]: ok ? 'correct' : 'wrong', ...(ok ? {} : Object.fromEntries(cp.answer.map((a) => [a, 'correct' as const]))) }, correct: [...cp.answer],
        checkpoint: { index: k, verdict: ok ? 'correct' : 'wrong', feedback: ok ? cp.feedback.correct : cp.feedback.wrong, last, allFirst },
      }
    }
    default: {
      // single·technique·formation·inout·rule
      const pick = ans.choices?.[0] ?? ''
      const ok = q.answer.includes(pick)
      const marks: Record<string, ChoiceMark> = { [pick]: ok ? 'correct' : 'wrong' }
      if (!ok) for (const a of q.answer) marks[a] = 'correct'
      return { ...base, verdict: ok ? 'correct' : 'wrong', feedback: fb(pick) || (ok ? q.feedback.correct : q.feedback.wrong), marks, correct: [...q.answer] }
    }
  }
}
