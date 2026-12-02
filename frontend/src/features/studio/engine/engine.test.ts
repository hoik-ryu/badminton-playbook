import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { meters, zoneCenter, zoneLabel, zoneOf } from '../geometry/zones'
import { exportScope, mergeDocs, parseImport } from '../io/io'
import { addContinued, addProblem, addScenario, addStage, clone, deleteProblem, duplicateProblem, emptyDoc, moveProblem, newMove, newShot, unlinkProblem } from '../model/ops'
import { sampleDoc } from '../model/sample'
import type { Doc, Problem } from '../model/types'
import { validateDoc, validateProblem } from '../validate/validate'
import { finalStateOf, planProblem, resolveInitial, sampleAt, schedule, shuttleAt } from './engine'

const close = (a: { x: number; y: number }, b: { x: number; y: number }, eps = 1e-6) => Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps
const codes = (doc: Doc, pid: string) => validateProblem(doc, doc.problems[pid]!).map((i) => `${i.level}:${i.code}`)

/** 재생 전체 구간에서 16ms 간격으로 순간이동(한 프레임에 큰 이동)이 없는지 */
function maxJumpM(plan: NonNullable<ReturnType<typeof planProblem>>) {
  let prev = sampleAt(plan.tracks, plan.start, 0)
  let worst = 0
  for (let t = 16; t <= plan.end + 16; t += 16) {
    const cur = sampleAt(plan.tracks, plan.start, t)
    for (const id of ['me', 'partner', 'oppA', 'oppB'] as const) worst = Math.max(worst, meters(prev[id], cur[id]))
    worst = Math.max(worst, meters(prev.shuttle, cur.shuttle))
    prev = cur
  }
  return worst
}

describe('좌표·분할', () => {
  it('6·9분할 번호는 양쪽 코트 모두 화면 왼쪽 위부터', () => {
    expect(zoneOf(zoneCenter(1, 'our', 9), 'our', 9)).toBe(1)
    expect(zoneCenter(1, 'our', 9).y).toBeLessThan(zoneCenter(7, 'our', 9).y) // 우리 코트: 위=전위
    expect(zoneCenter(1, 'opp', 9).y).toBeLessThan(zoneCenter(7, 'opp', 9).y) // 상대 코트: 위=후위
    expect(close(zoneCenter(8, 'opp', 9), { x: 0.5, y: 0.5 - 1 / 12 })).toBe(true)
    expect(zoneOf({ x: 0.9, y: 0.95 }, 'our', 6)).toBe(6)
  })
  it('9분할 5번 중앙 좌표는 6분할에서 3|4 경계로 표시되고 좌표는 그대로', () => {
    const p = zoneCenter(5, 'our', 9)
    expect(p).toEqual({ x: 0.5, y: 0.75 })
    expect(zoneLabel(p, 'our', 6)).toBe('3|4')
    expect(zoneLabel(p, 'our', 9)).toBe('5')
  })
})

describe('이벤트 일정', () => {
  it('같은 묶음의 이벤트가 모두 끝난 뒤 다음 묶음 시작(파트너 600ms가 먼저 끝나도 다음 타구는 1000ms 뒤)', () => {
    const shot = { ...newShot('oppB', { x: 0.5, y: 0.6 }, 'drop'), durationMs: 1000 }
    const move = { ...newMove('partner', { x: 0.8, y: 0.75 }, { x: 0.8, y: 0.6 }, true), durationMs: 600 }
    const next = newShot('partner', { x: 0.5, y: 0.1 }, 'lift')
    const it = schedule([shot, move, next])
    expect(it.map((x) => [x.t0, x.t1])).toEqual([[0, 1000], [0, 600], [1000, 1000 + next.durationMs]])
  })
})

describe('[검증용 샘플] 연속 랠리 예시', () => {
  const doc = sampleDoc()
  const p1 = planProblem(doc, 'Q-sample-1', null)!
  it('문제 1: 상대 8번에서 우리 3번까지 드롭이 실제로 날아가고 파트너가 동시에 이동', () => {
    const s0 = sampleAt(p1.tracks, p1.start, 300)
    expect(close(s0.shuttle, zoneCenter(8, 'opp', 9))).toBe(true)
    const mid = sampleAt(p1.tracks, p1.start, 800)
    expect(mid.shuttle.flying).toBe(true)
    expect(mid.shuttle.y).toBeGreaterThan(0.42)
    expect(mid.shuttle.y).toBeLessThan(0.58)
    expect(mid.shuttle.h).toBeGreaterThan(0)
    expect(meters(mid.partner, zoneCenter(6, 'our', 9))).toBeGreaterThan(0.1) // 동시에 이동 중
    const end = sampleAt(p1.tracks, p1.start, 1300)
    expect(close(end.shuttle, zoneCenter(3, 'our', 9))).toBe(true)
    expect(end.shuttle.status).toBe('receivable')
  })
  it('질문 시점(파트너 이동 완료)에 정지: 셔틀은 비행 중 위치 그대로, 나는 4번', () => {
    expect(p1.askTime).toBe(900)
    expect(p1.frozen!.me).toEqual(zoneCenter(4, 'our', 9))
    const atAsk = sampleAt(p1.tracks, p1.start, 900)
    expect(atAsk.shuttle.flying).toBe(true)
  })
  it('정답 5번 선택 → 나 4번에서 5번으로 이동, 정지 전 구간은 선택과 무관하게 동일(정지·재개)', () => {
    const pc = planProblem(doc, 'Q-sample-1', 5)!
    for (const t of [0, 300, 600, 900]) expect(sampleAt(pc.tracks, pc.start, t)).toEqual(sampleAt(p1.tracks, p1.start, t))
    expect(sampleAt(pc.tracks, pc.start, 900 + 600).me).toEqual(zoneCenter(5, 'our', 9))
    expect(sampleAt(pc.tracks, pc.start, 1300).shuttle.status).toBe('receivable') // 재개 후 셔틀 비행 마저 진행
    expect(maxJumpM(pc)).toBeLessThan(0.25)
  })
  it('문제 2는 문제 1 최종 상태(나 = 9분할 5번 좌표)를 그대로 이어받음 — 6분할로 바뀌어도 좌표 유지', () => {
    const s = resolveInitial(doc, 'Q-sample-2')!
    expect(s).toEqual(doc.problems['Q-sample-1']!.final)
    expect(s.me).toEqual({ x: 0.5, y: 0.75 })
    expect(doc.problems['Q-sample-2']!.grids.answer).toBe(6)
    expect(zoneLabel(s.me, 'our', 6)).toBe('3|4')
  })
  it('문제 1 최종 상태를 고치면 문제 2 시작 상태에 바로 반영', () => {
    const d = clone(doc)
    d.problems['Q-sample-1']!.final!.oppA = zoneCenter(1, 'opp', 9)
    expect(resolveInitial(d, 'Q-sample-2')!.oppA).toEqual(zoneCenter(1, 'opp', 9))
  })
  it('문제 2: 파트너 언더 → 상대 3번, 셔틀 이어짐(순간이동·타구자 거리 경고 없음), 비행 중 질문', () => {
    const p2 = planProblem(doc, 'Q-sample-2', null)!
    expect(p2.issues.filter((i) => ['shuttle_jump', 'hitter_far', 'shot_from_down'].includes(i.code))).toEqual([])
    const lift = p2.items.find((i) => i.id === 'e-q2-lift')!
    expect(close(shuttleAt(p2.tracks, p2.start, lift.t1), zoneCenter(3, 'opp', 9))).toBe(true)
    expect(p2.askTime).toBeCloseTo(lift.t0 + (lift.t1 - lift.t0) * 0.35)
    const played = planProblem(doc, 'Q-sample-2', 3)!
    expect(maxJumpM(played)).toBeLessThan(0.25)
    expect(sampleAt(played.tracks, played.start, played.end).me).toEqual(zoneCenter(3, 'our', 6))
  })
  it('전체 랠리 연결 구간에 순간이동 없음(문제 1 끝 상태 = 문제 2 시작 상태)', () => {
    const pc = planProblem(doc, 'Q-sample-1', 5)!
    const endOf1 = sampleAt(pc.tracks, pc.start, pc.end)
    const p2 = planProblem(doc, 'Q-sample-2', null)!
    for (const id of ['me', 'partner', 'oppA', 'oppB'] as const) expect(meters(endOf1[id], p2.start[id])).toBeLessThan(1e-6)
    expect(meters(endOf1.shuttle, p2.start.shuttle)).toBeLessThan(1e-6)
    expect(endOf1.shuttle.status).toBe(p2.start.shuttle.status)
  })
  it('샘플 검증: 오류 0(경고만 — 학습 목표 미입력 등)', () => {
    expect(validateDoc(doc).filter((i) => i.level === 'error')).toEqual([])
  })
  it('JSON 내보내기 → 불러오기 후 같은 랠리가 그대로 재현', () => {
    const ex = exportScope(doc, { kind: 'scenario', id: 'R-sample' }, 'draft')
    const parsed = parseImport(JSON.stringify(ex.data))
    expect(parsed.kind).toBe('doc')
    const d2 = (parsed as { doc: Doc }).doc
    for (const [pid, choice] of [['Q-sample-1', 5], ['Q-sample-2', 4]] as const) {
      const a = planProblem(doc, pid, choice)!
      const b = planProblem(d2, pid, choice)!
      for (let t = 0; t <= a.end; t += 100) expect(sampleAt(b.tracks, b.start, t)).toEqual(sampleAt(a.tracks, a.start, t))
    }
  })
})

function oneProblemDoc(mut?: (p: Problem) => void) {
  let doc = emptyDoc()
  const st = addStage(doc, 'intro'); doc = st.doc
  const sc = addScenario(doc, st.id); doc = sc.doc
  const pr = addProblem(doc, sc.id); doc = pr.doc
  const p = doc.problems[pr.id]!
  p.prompt = '어디로?'
  mut?.(p)
  return { doc, pid: pr.id, sid: sc.id }
}

describe('독립 문제·분할·판정', () => {
  it('입문자 과정 새 문제는 6분할 기본, 선수 배치 9분할·정답 6분할처럼 분할을 따로 설정 가능', () => {
    const fresh = oneProblemDoc()
    expect(fresh.doc.problems[fresh.pid]!.grids).toEqual({ our: 6, opp: 6, answer: 6 })
    const { doc, pid } = oneProblemDoc((p) => { p.grids = { our: 9, opp: 9, answer: 6 } })
    expect(doc.problems[pid]!.grids).toEqual({ our: 9, opp: 9, answer: 6 })
  })
  it('질문 시점 뒤 예약된 나 이동은 충돌 오류, 재생에서는 사용자 선택 위치를 지킴', () => {
    const { doc, pid } = oneProblemDoc((p) => {
      p.answers['6'] = { 1: { verdict: 'correct', feedback: 'ok' } }
      const sh = newShot('oppB', zoneCenter(1, 'our', 6), 'clear')
      const mv = { ...newMove('me', p.initial!.me, zoneCenter(6, 'our', 6), false) }
      p.events = [sh, mv]
      p.askAt = { eventId: sh.id, progress: 1 }
    })
    expect(codes(doc, pid)).toContain('error:me_after_ask')
    const pl = planProblem(doc, pid, 1)!
    expect(sampleAt(pl.tracks, pl.start, pl.end).me).toEqual(zoneCenter(1, 'our', 6))
  })
  it('바닥에 떨어진 셔틀을 다시 치면 오류, 출발 위치를 따로 적어 셔틀이 튀면 경고', () => {
    const { doc, pid } = oneProblemDoc((p) => {
      const a = { ...newShot('oppB', zoneCenter(5, 'our', 6), 'smash'), after: 'grounded' as const }
      const b = newShot('me', zoneCenter(1, 'opp', 6), 'clear')
      const c = { ...newShot('oppA', zoneCenter(2, 'our', 6), 'drop'), from: { x: 0.1, y: 0.1 } }
      p.events = [a, b, c]
    })
    const cs = codes(doc, pid)
    expect(cs).toContain('error:shot_from_down')
    expect(cs).toContain('warning:shuttle_jump')
  })
  it('정답 없음·판정 누락·질문 없음은 오류, 피드백 누락은 경고', () => {
    const { doc, pid } = oneProblemDoc((p) => { p.prompt = ''; p.answers['6'] = { 2: { verdict: 'wrong', feedback: '' } } })
    const cs = codes(doc, pid)
    expect(cs).toEqual(expect.arrayContaining(['error:prompt_missing', 'error:no_correct', 'error:verdict_missing', 'warning:feedback_missing']))
  })
  it('복수 정답 + 칸별 대응 대형·세부 이동 좌표', () => {
    const { doc, pid } = oneProblemDoc((p) => {
      p.answers['6'] = Object.fromEntries([1, 2, 3, 4, 5, 6].map((z) => [z, { verdict: z === 3 || z === 4 ? 'correct' : 'wrong', feedback: 'f' }])) as Problem['answers']['6']
      p.answers['6']['4']!.target = { x: 0.7, y: 0.72 }
      p.answers['6']['3']!.formation = { partner: zoneCenter(2, 'our', 6) }
      p.answers['6']['4']!.formation = { partner: zoneCenter(1, 'our', 6) }
    })
    const pl = planProblem(doc, pid, 4)!
    expect(pl.choiceTarget).toEqual({ x: 0.7, y: 0.72 })
    expect(codes(doc, pid)).not.toContain('warning:multi_correct_formation')
  })
  it('분할을 바꿔도 다른 분할의 정답 데이터를 지우지 않음(같은 번호라도 위치가 다름)', () => {
    const { doc, pid } = oneProblemDoc((p) => { p.answers['6'] = { 5: { verdict: 'correct', feedback: '6분할 5번' } } })
    const p = doc.problems[pid]!
    p.grids.answer = 9
    expect(p.answers['6']['5']!.feedback).toBe('6분할 5번')
    expect(codes(doc, pid)).toContain('warning:grid_switched')
    expect(zoneCenter(5, 'our', 6)).not.toEqual(zoneCenter(5, 'our', 9))
  })
})

describe('문제 연결 관리', () => {
  it('연속 문제 추가: 이전 최종 상태 자동 승계, 중간에 끼우면 기존 연결을 새 문제 뒤로 이어 줌', () => {
    let doc = sampleDoc()
    const r = addContinued(doc, 'Q-sample-1'); doc = r.doc
    expect(doc.problems[r.id]!.link).toEqual({ mode: 'continued', prevId: 'Q-sample-1' })
    expect(doc.problems['Q-sample-2']!.link.prevId).toBe(r.id)
    expect(resolveInitial(doc, r.id)).toEqual(doc.problems['Q-sample-1']!.final)
    expect(doc.scenarios[0]!.problemIds).toEqual(['Q-sample-1', r.id, 'Q-sample-2'])
  })
  it('이전 문제 삭제·연결 해제·복제는 승계 상태를 스냅숏으로 보존(잘못된 참조 없음)', () => {
    const doc = sampleDoc()
    const before = resolveInitial(doc, 'Q-sample-2')
    const del = deleteProblem(doc, 'Q-sample-1')
    expect(del.problems['Q-sample-2']!.link.mode).toBe('independent')
    expect(del.problems['Q-sample-2']!.initial).toEqual(before)
    expect(validateDoc(del).filter((i) => i.code === 'prev_missing')).toEqual([])
    expect(unlinkProblem(doc, 'Q-sample-2').problems['Q-sample-2']!.initial).toEqual(before)
    const dup = duplicateProblem(doc, 'Q-sample-2')
    expect(dup.doc.problems[dup.id]!.link.mode).toBe('independent')
    expect(dup.doc.problems[dup.id]!.askAt!.eventId).toBe(dup.doc.problems[dup.id]!.events[2]!.id)
  })
  it('순서를 바꿔 이전 문제가 뒤로 가면 오류로 표시', () => {
    const doc = moveProblem(sampleDoc(), 'Q-sample-2', -1)
    expect(codes(doc, 'Q-sample-2')).toContain('error:prev_order')
  })
  it('최종 대형 없는 이전 문제: 대표 정답 기준 끝 상태를 이어받고 경고', () => {
    const doc = sampleDoc()
    doc.problems['Q-sample-1']!.final = null
    expect(finalStateOf(doc, 'Q-sample-1')!.me).toEqual(zoneCenter(5, 'our', 9))
    expect(codes(doc, 'Q-sample-2')).toContain('warning:prev_final_missing')
    expect(codes(doc, 'Q-sample-1')).toContain('error:final_missing')
  })
})

describe('내보내기·불러오기', () => {
  it('연속 문제 하나만 내보내도 선행 문제를 함께 넣어 재생 가능', () => {
    const ex = exportScope(sampleDoc(), { kind: 'problem', id: 'Q-sample-2' }, 'draft')
    expect(Object.keys(ex.data!.problems).sort()).toEqual(['Q-sample-1', 'Q-sample-2'])
    expect(ex.data!.dependencyNote).toContain('선행 문제')
  })
  it('확정 내보내기는 오류가 있으면 거부', () => {
    const { doc, pid } = oneProblemDoc()
    expect(exportScope(doc, { kind: 'problem', id: pid }, 'confirmed').ok).toBe(false)
    expect(exportScope(sampleDoc(), { kind: 'scenario', id: 'R-sample' }, 'confirmed').ok).toBe(true)
  })
  it('지원하지 않는 스키마 버전 거부, 현재 작업에 추가할 때 ID 충돌은 새 ID로', () => {
    expect(parseImport(JSON.stringify({ schemaVersion: 99 })).kind).toBe('error')
    const a = sampleDoc()
    const m = mergeDocs(a, sampleDoc())
    expect(Object.keys(m.problems)).toHaveLength(4)
    const newSc = m.scenarios[1]!
    const [x, y] = newSc.problemIds
    expect(m.problems[y!]!.link.prevId).toBe(x)
    expect(a.problems['Q-sample-1']).toEqual(m.problems['Q-sample-1'])
  })
  it('기존 튜토리얼 콘텐츠 파일(읽기 전용)은 제품 콘텐츠로 인식 — 변환·검토 표시는 product/sync.test.ts', () => {
    const raw = readFileSync(path.resolve(__dirname, '../../../../../backend/app/modules/tutorial/content/starter-1-v1.json'), 'utf8')
    const r = parseImport(raw)
    expect(r.kind).toBe('product')
    expect((r as { stages: { situations: unknown[] }[] }).stages[0]!.situations).toHaveLength(5)
  })

})
