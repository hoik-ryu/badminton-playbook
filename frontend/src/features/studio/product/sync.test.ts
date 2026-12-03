import { describe, expect, it } from 'vitest'

import { planProblem, sampleAt } from '../engine/engine'
import { zoneCenter } from '../geometry/zones'
import { copyStageTo, exportScope, mergeDocs, parseImport } from '../io/io'
import { addProblem, deleteProblem, duplicateProblem } from '../model/ops'
import { sampleDoc } from '../model/sample'
import type { Doc } from '../model/types'
import { contentFile, publishedOverview, registry, stageFiles as stages } from '../test/fixtures'
import { validateProblem } from '../validate/validate'
import { isUnsaved } from './save'
import { docFromOverview, problemStatus, productProblemId, productStageId, reloadStage } from './sync'

// (CP-012, C-47) DB 개요 → 편집 문서. 원본은 DB뿐(테스트 자료는 저장소의 초기 콘텐츠 파일로 만든 개요)
const fresh = () => ({ doc: docFromOverview(publishedOverview()) })
const problemsOfStage = (d: Doc, productStage: string) => d.scenarios.filter((s) => s.stageId === `prod:${productStage}`).flatMap((s) => s.problemIds)

describe('제품 콘텐츠 → 편집기 구조', () => {
  const { doc } = fresh()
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
  })
  it('스테이지별 문제 수 = 제품 상황 수(합계 40), ID는 제품 식별자에서 결정적', () => {
    for (const r of registry.stages) expect(problemsOfStage(doc, r.id)).toEqual(Array.from({ length: r.situations }, (_, i) => productProblemId(r.id, i + 1)))
    expect(Object.keys(doc.problems)).toHaveLength(40)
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

describe('DB 단일 원본(CP-012)', () => {
  it('[AC-213] 다시 열면 DB 내용으로 새로 만듦(병합·삭제 기억 없음): 편집 문서에서 지운 문제도 DB에 있으면 다시 보임', () => {
    const o = publishedOverview()
    const a = docFromOverview(o)
    const b = docFromOverview(o)
    const strip = (d: Doc) => JSON.stringify({ ...d, meta: null, problems: Object.fromEntries(Object.entries(d.problems).map(([k, p]) => [k, { ...p, origin: p.origin && { ...p.origin, importedAt: '' } }])) })
    expect(strip(b)).toBe(strip(a))
    const cut = deleteProblem(a, productProblemId('intro-2-v1', 3))
    expect(cut.problems[productProblemId('intro-2-v1', 3)]).toBeUndefined()
    const again = reloadStage(cut, o, 'intro-2-v1')
    expect(again.problems[productProblemId('intro-2-v1', 3)]).toBeDefined()
    expect(again.meta.productSync).toBeUndefined()
  })
  it('[AC-213] [AC-214] 빈 DB → 과정·스테이지 없는 빈 상태(저장소 JSON으로 대신 채우지 않음)', () => {
    const d = docFromOverview({ source: 'empty', contents: {} })
    expect(d.courses).toEqual([])
    expect(d.stages).toEqual([])
    expect(d.problems).toEqual({})
  })
  it('[AC-217] 초안 > 공개본 > 공개 철회된 마지막 공개본 순으로 열고, 교육 단계 형식(scenario-v2)은 시나리오 탭에서 빼고, 기준(공개 버전·초안 지문)을 기록', () => {
    const o = publishedOverview()
    const e = o.contents['basic-1-v1']!
    o.contents['basic-1-v1'] = { published: null, draft: null, withdrawn: { version: 3, body: e.published!.body }, hasHistory: true }
    o.contents['starter-7-v1'] = { published: null, draft: { hash: 'd7', baseVersion: null, body: { id: 'starter-7-v1', course: 'starter', no: 7, version: 1, title: 't', format: 'scenario-v2', steps: [] } } }
    const d = docFromOverview(o)
    expect(d.stages.find((s) => s.product?.id === 'basic-1-v1')?.product).toMatchObject({ baseVersion: null, draft: false, fileHash: null })
    expect(d.stages.some((s) => s.product?.id === 'starter-7-v1')).toBe(false)
    expect(d.stages.find((s) => s.product?.id === 'starter-1-v1')?.product).toMatchObject({ baseVersion: 1, draft: false })
    for (const st of d.stages) expect(isUnsaved(d, st.id)).toBe(false)
  })
  it('[AC-219] 샘플은 DB 과정에 섞이지 않고, 「DB 과정으로 복사」로만 새 스테이지(새 키·샘플 표시 없음)가 됨 — 원본 샘플은 그대로', () => {
    const o = publishedOverview()
    const d = docFromOverview(o)
    expect(d.courses.some((c) => c.kind === 'sample')).toBe(false)
    const src = sampleDoc()
    const before = JSON.stringify(src)
    const r = copyStageTo(d, src, src.stages[0]!.id, 'starter', [])
    const st = r.doc.stages.find((s) => s.id === r.stageId)!
    expect(st.courseId).toBe('starter')
    expect(st.product).toMatchObject({ id: 'starter-4-v1', no: 4 })
    const ps = r.doc.scenarios.filter((s) => s.stageId === st.id).flatMap((s) => s.problemIds).map((id) => r.doc.problems[id]!)
    expect(ps.length).toBeGreaterThan(0)
    expect(ps.every((p) => !p.sample && !p.origin)).toBe(true)
    expect(JSON.stringify(src)).toBe(before)
    expect(isUnsaved(r.doc, st.id)).toBe(true)
  })
})

describe('편집 상태·내보내기·불러오기', () => {
  it('스테이지에 새 문제 추가·기존 문제 수정·삭제가 문제 상태와 스테이지의 저장 안 된 변경으로 나타남', () => {
    let d = fresh().doc
    const set = d.scenarios.find((s) => s.id === 'prod:starter-2-v1:set')!
    const added = addProblem(d, set.id); d = added.doc
    d.problems[productProblemId('starter-2-v1', 2)]!.prompt = '교체할 질문'
    d = deleteProblem(d, productProblemId('starter-2-v1', 5))
    expect(problemStatus(d.problems[added.id]!)).toBe('new')
    expect(problemStatus(d.problems[productProblemId('starter-2-v1', 2)]!)).toBe('edited')
    expect(isUnsaved(d, productStageId('starter-2-v1'))).toBe(true)
    const ex = exportScope(d, { kind: 'stage', id: 'prod:starter-2-v1' }, 'draft')
    expect(Object.keys(ex.data!.problems)).toHaveLength(5)
  })
  it('복제·불러온 사본은 제품 출처를 떼어 같은 제품 문제가 둘이 되지 않음', () => {
    const d = fresh().doc
    const dup = duplicateProblem(d, productProblemId('intro-1-v1', 1))
    expect(dup.doc.problems[dup.id]!.origin).toBeUndefined()
    const m = mergeDocs(d, exportScope(d, { kind: 'stage', id: 'prod:intro-1-v1' }, 'draft').data!)
    const keys = Object.values(m.problems).filter((p) => p.origin).map((p) => `${p.origin!.stageId}#${p.origin!.situationNo}`)
    expect(new Set(keys).size).toBe(keys.length)
  })
  it('제품 콘텐츠 파일 하나를 JSON 불러오기로 열면 제품 콘텐츠로 인식(복사해야 DB 과정에 들어감)', () => {
    const raw = contentFile('basic-1-v1.json')
    const r = parseImport(raw)
    expect(r.kind).toBe('product')
  })
})
