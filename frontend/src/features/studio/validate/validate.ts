// 데이터 검증: 오류(확정 내보내기 차단) / 경고(작성 참고). 배드민턴 전술상 맞는 정답인지는 판단하지 않습니다.
import { answersOf, correctZones, planProblem, schedule } from '../engine/engine'
import { inCourt, inSide, meters, zoneNumbers } from '../geometry/zones'
import type { Doc, Formation, Grid, PlayerId, Problem, State } from '../model/types'
import { isOurPlayer, PLAYER_LABEL, PLAYERS, SCHEMA_VERSION } from '../model/types'

export interface VIssue {
  level: 'error' | 'warning'
  code: string
  message: string
  problemId?: string
  scenarioId?: string
  eventId?: string
}

const SAME_SPOT_M = 0.5

function checkState(s: State, where: string, pid: string, out: VIssue[]) {
  for (const id of PLAYERS) {
    const p = s[id]
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !inCourt(p)) out.push({ level: 'error', code: 'coord_range', message: `${where}: ${PLAYER_LABEL[id]} 좌표가 코트 밖입니다`, problemId: pid })
    else if (!inSide(p, isOurPlayer(id) ? 'our' : 'opp')) out.push({ level: 'error', code: 'wrong_side', message: `${where}: ${PLAYER_LABEL[id]}가 ${isOurPlayer(id) ? '우리' : '상대'} 코트에 있지 않습니다`, problemId: pid })
  }
  const sh = s.shuttle
  if (!sh || !Number.isFinite(sh.x) || !Number.isFinite(sh.y) || sh.x < -0.2 || sh.x > 1.2 || sh.y < -0.1 || sh.y > 1.1 || !(sh.h >= 0)) out.push({ level: 'error', code: 'shuttle_range', message: `${where}: 셔틀 좌표·높이가 유효 범위 밖입니다`, problemId: pid })
  for (const [a, b] of [['me', 'partner'], ['oppA', 'oppB']] as [PlayerId, PlayerId][]) {
    if (s[a] && s[b] && meters(s[a], s[b]) < SAME_SPOT_M) out.push({ level: 'warning', code: 'team_overlap', message: `${where}: ${PLAYER_LABEL[a]}와 ${PLAYER_LABEL[b]} 위치가 겹칩니다(의도한 상황이면 무시)`, problemId: pid })
  }
}

function checkFormation(f: Formation | null | undefined, where: string, pid: string, out: VIssue[]) {
  if (!f) return
  for (const id of PLAYERS) {
    const p = f[id]
    if (p && (!inCourt(p) || !inSide(p, isOurPlayer(id) ? 'our' : 'opp'))) out.push({ level: 'error', code: 'formation_range', message: `${where}: ${PLAYER_LABEL[id]} 위치가 잘못된 코트입니다`, problemId: pid })
  }
}

export function validateProblem(doc: Doc, p: Problem): VIssue[] {
  const out: VIssue[] = []
  const pid = p.id
  const add = (level: VIssue['level'], code: string, message: string, eventId?: string) => out.push({ level, code, message, problemId: pid, eventId })
  if (!p.title.trim()) add('warning', 'title_missing', '문제 제목이 없습니다')
  if (!p.prompt.trim()) add('error', 'prompt_missing', '사용자에게 보여 줄 질문이 없습니다')
  if (!p.situation.trim()) add('warning', 'situation_missing', '경기 상황 설명이 없습니다')
  if (!p.goal.trim()) add('warning', 'goal_missing', '학습 목표가 없습니다')
  for (const g of [p.grids.our, p.grids.opp, p.grids.answer]) if (g !== 6 && g !== 9) add('error', 'grid_invalid', '분할 방식은 6 또는 9입니다')

  // 연결
  if (p.link.mode === 'continued') {
    const prev = p.link.prevId ? doc.problems[p.link.prevId] : undefined
    if (!prev) add('error', 'prev_missing', '연결된 이전 문제가 없습니다(삭제된 문제 참조)')
    else {
      const sc = doc.scenarios.find((s) => s.id === p.scenarioId)
      const i = sc?.problemIds.indexOf(pid) ?? -1
      const j = sc?.problemIds.indexOf(prev.id) ?? -1
      if (prev.scenarioId !== p.scenarioId || j < 0) add('error', 'prev_other_rally', '이전 문제가 같은 랠리에 없습니다')
      else if (j >= i) add('error', 'prev_order', '이전 문제가 이 문제보다 뒤에 있습니다(순서를 바꾸거나 연결을 다시 하세요)')
      const seen = new Set<string>([pid])
      let cur: Problem | undefined = prev
      while (cur && cur.link.mode === 'continued' && cur.link.prevId) {
        if (seen.has(cur.id)) { add('error', 'link_cycle', '연결이 순환합니다'); break }
        seen.add(cur.id)
        cur = doc.problems[cur.link.prevId]
      }
      if (!prev.final) add('warning', 'prev_final_missing', '이전 문제의 대표 최종 대형이 없어 이전 문제의 대표 정답 기준 끝 상태를 이어받습니다')
    }
    if (p.initial) add('warning', 'initial_ignored', '연속 문제는 저장된 초기 상태 대신 이전 문제 최종 상태를 씁니다')
  } else if (!p.initial) add('error', 'initial_missing', '독립 문제의 초기 상태가 없습니다')
  const siblings = Object.values(doc.problems).filter((q) => q.link.mode === 'continued' && q.link.prevId === pid)
  if (siblings.length > 1) add('warning', 'fork', `이 문제를 잇는 연속 문제가 ${siblings.length}개입니다(분기는 MVP에서 대표 흐름만 재생)`)

  const plan = planProblem(doc, pid, null)
  if (!plan) { add('error', 'unplayable', '시작 상태를 계산할 수 없어 재생할 수 없습니다'); return out }
  checkState(plan.start, '시작 상태', pid, out)
  for (const i of plan.issues) add(i.level, i.code, i.message, i.eventId)

  // 질문 시점
  if (!p.askAt) add('error', 'ask_missing', '질문 시점이 없습니다')
  else if (p.askAt.eventId && !p.events.some((e) => e.id === p.askAt!.eventId)) add('error', 'ask_event_missing', '질문 시점으로 지정한 이벤트가 없습니다')
  const askTime = plan.askTime
  if (askTime != null) {
    const items = schedule(p.events)
    p.events.forEach((ev, k) => {
      if (ev.kind === 'move' && ev.player === 'me' && items[k]!.t0 >= askTime) add('error', 'me_after_ask', "질문 시점 뒤에 예약된 '나' 이동 — 사용자 선택 이동과 충돌합니다(후속 이벤트로 옮기세요)", ev.id)
      else if (ev.kind === 'move' && ev.player === 'me' && items[k]!.t1 > askTime) add('warning', 'me_cut_at_ask', "'나' 이동이 질문 시점에 멈춥니다(남은 이동은 사용자 선택으로 대체)", ev.id)
    })
  }

  // 정답·피드백(현재 정답 영역 분할 기준)
  const g = p.grids.answer
  const ans = answersOf(p, g)
  const zones = zoneNumbers(g)
  for (const k of Object.keys(ans)) if (!zones.includes(Number(k))) add('error', 'zone_invalid', `${g}분할에 없는 영역 번호 ${k}에 정답 데이터가 있습니다`)
  const corrects = correctZones(p)
  if (!corrects.length) add('error', 'no_correct', `${g}분할 정답 위치가 없습니다`)
  const missingVerdict = zones.filter((z) => !ans[String(z)]?.verdict)
  if (missingVerdict.length) add('error', 'verdict_missing', `판정이 없는 위치: ${missingVerdict.join(', ')}번`)
  const missingFb = zones.filter((z) => ans[String(z)]?.verdict && !ans[String(z)]!.feedback.trim())
  if (missingFb.length) add('warning', 'feedback_missing', `피드백이 없는 위치: ${missingFb.join(', ')}번`)
  const other: Grid = g === 6 ? 9 : 6
  if (Object.keys(ans).length === 0 && Object.keys(answersOf(p, other)).length) add('warning', 'grid_switched', `현재 ${g}분할 정답이 비어 있고 ${other}분할 데이터는 보존되어 있습니다`)
  if (corrects.length > 1 && corrects.some((z) => !ans[String(z)]?.formation) && !Object.keys(p.recommended).length) add('warning', 'multi_correct_formation', '복수 정답인데 칸별 대응 대형도 공통 권장 대형도 없습니다')
  for (const z of zones) {
    const a = ans[String(z)]
    if (a?.target && (!inCourt(a.target) || !inSide(a.target, 'our'))) add('error', 'target_range', `${z}번 세부 이동 좌표가 우리 코트 밖입니다`)
    checkFormation(a?.formation, `${z}번 대응 대형`, pid, out)
  }
  checkFormation(p.recommended, '공통 권장 대형', pid, out)
  if (!Object.keys(p.recommended).length && !corrects.some((z) => ans[String(z)]?.formation)) add('warning', 'recommended_missing', '공개할 권장 대형이 없습니다')

  // 후속·최종
  if (p.afterEvents.some((e) => e.kind === 'move' && e.player === 'me')) add('warning', 'after_me_move', "후속 이벤트가 '나'를 이동시킵니다(사용자가 고른 위치와 무관하게 같은 목적지로 이동)")
  if (corrects.length) {
    const played = planProblem(doc, pid, corrects[0]!)
    if (played) for (const i of played.issues) if (!plan.issues.some((x) => x.code === i.code && x.eventId === i.eventId)) add(i.level, i.code, `후속 이벤트: ${i.message}`, i.eventId)
  }
  if (p.final) checkState(p.final, '최종 대형', pid, out)
  else if (siblings.length) add('error', 'final_missing', '다음 문제가 이어받을 대표 최종 대형이 없습니다')
  else add('warning', 'final_missing_soft', '대표 최종 대형이 없습니다(후속 이벤트 끝 상태로 끝남)')
  if (p.final && p.final.shuttle.status === 'down' && siblings.some((q) => q.events[0]?.kind === 'shot')) add('warning', 'next_hits_down', '최종 셔틀이 바닥 상태인데 다음 문제가 바로 타구합니다')
  if (p.choiceMoveMs <= 0 || p.finalMoveMs <= 0) add('error', 'bad_duration', '선택 이동·최종 이동 시간은 0보다 커야 합니다')
  return out
}

export function validateDoc(doc: Doc): VIssue[] {
  const out: VIssue[] = []
  if (doc.schemaVersion !== SCHEMA_VERSION) out.push({ level: 'error', code: 'schema', message: `지원하지 않는 스키마 버전 ${doc.schemaVersion}` })
  const ids = new Set<string>()
  for (const s of [...doc.stages, ...doc.scenarios]) {
    if (ids.has(s.id)) out.push({ level: 'error', code: 'dup_id', message: `중복 ID ${s.id}` })
    ids.add(s.id)
  }
  const used = new Map<string, string>()
  for (const sc of doc.scenarios) {
    if (!doc.stages.some((s) => s.id === sc.stageId)) out.push({ level: 'error', code: 'orphan_scenario', message: `${sc.title}: 없는 스테이지에 속해 있습니다`, scenarioId: sc.id })
    for (const pid of sc.problemIds) {
      if (!doc.problems[pid]) out.push({ level: 'error', code: 'missing_problem', message: `${sc.title}: 없는 문제 ${pid}를 참조합니다`, scenarioId: sc.id })
      if (used.has(pid)) out.push({ level: 'error', code: 'dup_problem', message: `문제 ${pid}가 두 랠리에 있습니다`, problemId: pid })
      used.set(pid, sc.id)
    }
  }
  for (const p of Object.values(doc.problems)) {
    if (used.get(p.id) !== p.scenarioId) out.push({ level: 'error', code: 'orphan_problem', message: `문제 ${p.id}가 소속 랠리 목록에 없습니다`, problemId: p.id })
    out.push(...validateProblem(doc, p))
  }
  return out
}

export const countByProblem = (issues: VIssue[]) => {
  const m = new Map<string, { e: number; w: number }>()
  for (const i of issues) if (i.problemId) {
    const c = m.get(i.problemId) ?? { e: 0, w: 0 }
    if (i.level === 'error') c.e++
    else c.w++
    m.set(i.problemId, c)
  }
  return m
}
