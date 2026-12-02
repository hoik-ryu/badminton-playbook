import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { planProblem, sampleAt } from '../engine/engine'
import { zoneCenter } from '../geometry/zones'
import { exportScope, mergeDocs, parseImport } from '../io/io'
import { addProblem, clone, deleteProblem, duplicateProblem, emptyDoc } from '../model/ops'
import { sampleDoc } from '../model/sample'
import type { Doc } from '../model/types'
import { validateProblem } from '../validate/validate'
import { migrate, problemStatus, productChanges, productProblemId, resolveConflicts, revertToProduct, syncProduct, type ProductSnapshot, type ProductStage } from './sync'

// 실제 제품 원본(읽기 전용): backend/app/modules/tutorial/stage_registry.json + content/*.json
const DIR = path.resolve(__dirname, '../../../../../backend/app/modules/tutorial')
const registry = JSON.parse(readFileSync(path.join(DIR, 'stage_registry.json'), 'utf8'))
const stages = readdirSync(path.join(DIR, 'content')).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(path.join(DIR, 'content', f), 'utf8')))
const snap = (): ProductSnapshot => clone({ readAt: 'test', source: 'test', registry, stages })
const fresh = () => syncProduct(emptyDoc(), snap())
const problemsOfStage = (d: Doc, productStage: string) => d.scenarios.filter((s) => s.stageId === `prod:${productStage}`).flatMap((s) => s.problemIds)

describe('제품 콘텐츠 → 편집기 구조', () => {
  const { doc, report } = fresh()
  it('과정 5개(제품 순서·이름·공개 여부·분할)와 스테이지 8개(이름·순서·제품 ID)', () => {
    const product = doc.courses.filter((c) => c.kind === 'product')
    expect(product.map((c) => [c.id, c.name, c.released, c.productGrid, c.defaultGrid])).toEqual(
      registry.courses.map((c: { id: string; name: string; released: boolean; grid: string }) => [c.id, c.name, c.released, c.grid, c.grid === 'grid-2x3' ? 6 : c.grid === 'grid-3x3' ? 9 : expect.any(Number)]),
    )
    const st = doc.stages.filter((s) => s.product)
    expect(st.map((s) => s.product!.id)).toEqual(registry.stages.map((s: { id: string }) => s.id))
    for (const s of st) {
      const src = stages.find((x) => x.id === s.product!.id)
      expect(s.title).toBe(`${src.no}. ${src.title}`)
      expect(s.courseId).toBe(src.course)
    }
    expect(doc.stages.filter((s) => s.courseId === 'mid' || s.courseId === 'high')).toEqual([])
    expect(report.stagesAdded).toHaveLength(8)
  })
  it('스테이지별 문제 수 = 제품 상황 수(합계 40), ID는 제품 식별자에서 결정적', () => {
    for (const r of registry.stages) expect(problemsOfStage(doc, r.id)).toEqual(Array.from({ length: r.situations }, (_, i) => productProblemId(r.id, i + 1)))
    expect(report.problemsAdded).toHaveLength(40)
  })
  it('원본 정보 유지: 선수·셔틀 좌표, 정답·허용·오답, 피드백, 파트너 칸, 학습 목표(스테이지 제목)', () => {
    const src = stages.find((x) => x.id === 'starter-1-v1').situations[0]
    const p = doc.problems[productProblemId('starter-1-v1', 1)]!
    expect(p.initial!.me.x).toBeCloseTo(src.start.me[0] / 61, 3)
    expect(p.initial!.me.y).toBeCloseTo(src.start.me[1] / 134, 3)
    expect(p.initial!.oppB.x).toBeCloseTo(src.start.opponents[1][0] / 61, 3)
    expect(p.grids.answer).toBe(6)
    expect(p.answers['6'][String(src.answer)]).toMatchObject({ verdict: 'correct', feedback: src.explanation.correct })
    for (const a of src.allow) expect(p.answers['6'][String(a)]!.verdict).toBe('near')
    expect(Object.values(p.answers['6']).filter((a) => a.verdict === 'wrong').every((a) => a.feedback === src.explanation.wrong)).toBe(true)
    expect(p.recommended.partner).toEqual(zoneCenter(src.partnerCell, 'our', 6))
    expect(p.goal).toBe('나란히 수비 대형')
    expect(p.prompt).toBe(src.question)
    const pl = planProblem(doc, p.id, src.answer)!
    expect(sampleAt(pl.tracks, pl.start, pl.end).me).toEqual(zoneCenter(src.answer, 'our', 6))
  })
  it('원본에 없는 정보는 추론하지 않고 비워 둔 뒤 검토 필요로 표시', () => {
    const p = doc.problems[productProblemId('basic-1-v1', 1)]!
    const shot = p.events[0]!
    expect(shot.kind === 'shot' && shot.hitter === null && shot.shotType === null).toBe(true)
    expect(p.final).toBeNull()
    expect(p.origin!.review.join(' ')).toMatch(/타구자 없음.*타구 종류 없음/)
    expect(validateProblem(doc, p).map((i) => i.code)).toContain('shot_hitter_missing')
    const intro = doc.problems[productProblemId('intro-1-v1', 1)]!
    expect(intro.events).toEqual([])
    expect(intro.initial!.shuttle.hidden).toBe(true)
    expect(problemStatus(p)).toBe('product')
  })
})

describe('다시 가져오기', () => {
  it('두 번 가져와도 과정·스테이지·문제가 늘지 않음', () => {
    const a = fresh().doc
    const b = syncProduct(a, snap())
    expect(Object.keys(b.doc.problems)).toHaveLength(40)
    expect(b.doc.stages).toHaveLength(8)
    expect(b.doc.courses.filter((c) => c.kind === 'product')).toHaveLength(5)
    expect(b.report).toMatchObject({ problemsAdded: [], stagesAdded: [], unchanged: 40, conflicts: [] })
  })
  it('편집한 문제는 그대로 두고, 제품이 바뀌면 편집 안 한 문제만 자동 반영·편집한 문제는 충돌로', () => {
    const d = fresh().doc
    const edited = productProblemId('starter-1-v1', 1)
    d.problems[edited]!.prompt = '내가 고친 질문'
    expect(problemStatus(d.problems[edited]!)).toBe('edited')
    const s2 = snap()
    ;(s2.stages.find((x) => x.id === 'starter-1-v1') as ProductStage).situations[0]!.explanation.correct = '제품에서 바뀐 해설'
    ;(s2.stages.find((x) => x.id === 'starter-1-v1') as ProductStage).situations[1]!.explanation.correct = '제품에서 바뀐 해설 2'
    const r = syncProduct(d, s2)
    expect(r.report.problemsUpdated).toEqual(['starter-1-v1#2'])
    expect(r.report.conflicts.map((c) => c.key)).toEqual(['starter-1-v1#1'])
    expect(r.doc.problems[edited]!.prompt).toBe('내가 고친 질문') // 자동으로 덮어쓰지 않음
    expect(r.doc.problems[productProblemId('starter-1-v1', 2)]!.answers['6']['5']!.feedback).toBe('제품에서 바뀐 해설 2')
    const keep = resolveConflicts(r.doc, r.report.conflicts, {})
    expect(keep.problems[edited]!.prompt).toBe('내가 고친 질문')
    const prod = resolveConflicts(r.doc, r.report.conflicts, { 'starter-1-v1#1': 'product' })
    expect(prod.problems[edited]!.answers['6']['6']!.feedback).toBe('제품에서 바뀐 해설')
    expect(Object.values(prod.problems).some((p) => p.prompt === '내가 고친 질문' && !p.origin)).toBe(true) // 편집본 사본 보관
    const both = resolveConflicts(r.doc, r.report.conflicts, { 'starter-1-v1#1': 'both' })
    expect(Object.values(both.problems).filter((p) => p.origin?.stageId === 'starter-1-v1' && p.origin.situationNo === 1)).toHaveLength(1)
    expect(both.problems[edited]!.prompt).toBe('내가 고친 질문')
  })
  it('편집기에서 지운 제품 문제는 다시 가져와도 되살리지 않고, 제품에서 사라진 문제는 표시만', () => {
    let d = fresh().doc
    d = deleteProblem(d, productProblemId('intro-2-v1', 3))
    const s2 = snap()
    ;(s2.stages.find((x) => x.id === 'basic-3-v1') as ProductStage).situations.pop()
    const r = syncProduct(d, s2)
    expect(r.doc.problems[productProblemId('intro-2-v1', 3)]).toBeUndefined()
    expect(r.report.skippedDeleted).toEqual(['intro-2-v1#3'])
    expect(r.doc.problems[productProblemId('basic-3-v1', 5)]!.origin!.removedInProduct).toBe(true)
    expect(problemStatus(r.doc.problems[productProblemId('basic-3-v1', 5)]!)).toBe('removed')
  })
  it('제품 원본으로 되돌리기', () => {
    const d = fresh().doc
    const id = productProblemId('basic-2-v1', 4)
    d.problems[id]!.situation = '수정'
    const back = revertToProduct(d, id, snap())!
    expect(problemStatus(back.problems[id]!)).toBe('product')
  })
})

describe('제품 반영 식별·내보내기·기존 데이터', () => {
  it('스테이지에 새 문제 추가·기존 문제 수정·삭제가 스테이지별 변경 요약에 나타남', () => {
    let d = fresh().doc
    const set = d.scenarios.find((s) => s.id === 'prod:starter-2-v1:set')!
    const added = addProblem(d, set.id); d = added.doc
    d.problems[productProblemId('starter-2-v1', 2)]!.prompt = '교체할 질문'
    d = deleteProblem(d, productProblemId('starter-2-v1', 5))
    const ch = productChanges(d).find((c) => c.productStageId === 'starter-2-v1')!
    expect(ch).toMatchObject({ added: [added.id], replaced: [{ situationNo: 2, problemId: productProblemId('starter-2-v1', 2) }], unchanged: [1, 3, 4], deletedInEditor: [5] })
    const ex = exportScope(d, { kind: 'stage', id: 'prod:starter-2-v1' }, 'draft')
    expect(Object.keys(ex.data!.problems)).toHaveLength(5)
    expect(ex.data!.productChanges).toEqual([ch])
  })
  it('복제·불러온 사본은 제품 출처를 떼어 같은 제품 문제가 둘이 되지 않음', () => {
    const d = fresh().doc
    const dup = duplicateProblem(d, productProblemId('intro-1-v1', 1))
    expect(dup.doc.problems[dup.id]!.origin).toBeUndefined()
    const m = mergeDocs(d, exportScope(d, { kind: 'stage', id: 'prod:intro-1-v1' }, 'draft').data!)
    const keys = Object.values(m.problems).filter((p) => p.origin).map((p) => `${p.origin!.stageId}#${p.origin!.situationNo}`)
    expect(new Set(keys).size).toBe(keys.length)
  })
  it('기존 로컬 데이터: 검증용 샘플은 별도 과정으로 옮기고 문제는 그대로, 그 뒤 제품 콘텐츠 추가', () => {
    const old = sampleDoc()
    old.stages[0]!.courseId = 'basic' // 이전 버전 저장 데이터 형태
    old.courses = old.courses.filter((c) => c.id !== 'sample')
    const m = migrate(old)
    expect(m.stages.find((s) => s.id === 'S-sample')!.courseId).toBe('sample')
    expect(m.problems).toEqual(old.problems)
    const r = syncProduct(m, snap())
    expect(Object.keys(r.doc.problems)).toHaveLength(42)
    expect(r.doc.courses.map((c) => c.id)).toEqual(['intro', 'starter', 'basic', 'mid', 'high', 'sample'])
  })
  it('제품 콘텐츠 파일 하나를 JSON 불러오기로 열면 제품 콘텐츠로 인식(같은 동기화 경로)', () => {
    const raw = readFileSync(path.join(DIR, 'content', 'basic-1-v1.json'), 'utf8')
    const r = parseImport(raw)
    expect(r.kind).toBe('product')
  })
})
