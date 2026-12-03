import { describe, expect, it } from 'vitest'

import { takenSlots, testUrl } from '../content/api'
import { addProblem, addScenario, addStage, clone } from '../model/ops'
import { publishedOverview } from '../test/fixtures'
import { applyStageFile, assignProductId, buildStageFile, fileSig, isUnsaved } from './save'
import { docFromOverview, productStageId, reloadStage, syncStageMeta } from './sync'

// (CP-009·CP-010) 편집기 스테이지 → DB 스테이지 본문(시나리오 형식). (CP-012) 작성 중 저장 허용(경고만), 전체 검사는 공개 때
const raw = () => docFromOverview(publishedOverview())
/** 기존 형식에서 가져온 문제는 타구자가 비어 있음(원본에 없음) → 검토자가 채운 상태 */
const base = () => {
  const d = raw()
  for (const p of Object.values(d.problems)) for (const e of p.events) if (e.kind === 'shot' && !e.hitter) e.hitter = 'oppB'
  return d
}
const SID = productStageId('starter-1-v1')

describe('편집기 스테이지 → DB 스테이지 본문', () => {
  it('[AC-188] 같은 ID·과정·번호로 변환(편집기 메타데이터 origin은 빼고), 다시 열어도 같은 본문', () => {
    const d = base()
    const { file, errors, warnings } = buildStageFile(d, SID)
    expect(errors).toEqual([])
    expect(warnings).toEqual([])
    expect(file).toMatchObject({ id: 'starter-1-v1', course: 'starter', no: 1, version: 1, format: 'scenario-v1' })
    expect(file!.problems).toHaveLength(5)
    expect(file!.problems.every((p) => !('origin' in p))).toBe(true)
    expect(file!.rallies[0]!.problemIds).toEqual(file!.problems.map((p) => p.id))
    const back = applyStageFile(base(), file!, 'h1')
    expect(fileSig(buildStageFile(back, SID).file!)).toBe(fileSig(file!))
    expect(isUnsaved(back, SID)).toBe(false)
  })
  it('[AC-215] 작성 중 상태도 저장 가능: 비어 있는 타구자·문제 0개·16개 초과는 공개 전 경고(저장은 막지 않음)', () => {
    const r0 = buildStageFile(raw(), SID)
    expect(r0.errors).toEqual([])
    expect(r0.file).not.toBeNull()
    expect(r0.warnings.filter((e) => e.includes('타구자가 없습니다'))).toHaveLength(5)
    const s2 = addStage(base(), 'starter')
    const empty = buildStageFile(s2.doc, s2.id)
    expect(empty.file?.problems).toEqual([])
    expect(empty.errors).toEqual([])
    expect(empty.warnings).toContain('문제가 없습니다(공개하려면 최소 1개)')
    let e = s2.doc
    const sc = addScenario(e, s2.id)
    e = sc.doc
    for (let i = 0; i < 17; i++) e = addProblem(e, sc.id).doc
    expect(buildStageFile(e, s2.id).warnings.some((x) => x.includes('최대 16개'))).toBe(true)
  })
  it('[AC-186] DB 과정이 아닌 스테이지(검증용 샘플)는 저장하지 않음 — 「DB 과정으로 복사」 안내', () => {
    const d = base()
    d.courses.push({ id: 'sample', name: '검증용 샘플', defaultGrid: 9, kind: 'sample' })
    const r = addStage(d, 'sample')
    expect(buildStageFile(r.doc, r.id).file).toBeNull()
    expect(buildStageFile(r.doc, r.id).errors[0]).toContain('DB 과정')
  })
  it('[AC-214] 새 스테이지는 DB 전체(두 탭)의 과정·순번 다음 번호로 새 키, 저장 전까지 저장 안 된 변경', () => {
    const o = publishedOverview()
    o.contents['starter-7-v1'] = { published: null, draft: { hash: 'x', baseVersion: null, body: { id: 'starter-7-v1', course: 'starter', no: 7, version: 1, title: '단계형', format: 'scenario-v2', steps: [] } } }
    const s = addStage(base(), 'starter')
    const d = assignProductId(s.doc, s.id, takenSlots(o))
    const st = d.stages.at(-1)!
    expect(st.product).toMatchObject({ id: 'starter-8-v1', no: 8, baseVersion: null })
    expect(st.id).toBe(productStageId('starter-8-v1'))
    expect(isUnsaved(d, st.id)).toBe(true)
  })
  it('[AC-213] [AC-186] 편집하면 저장 안 된 변경. 「변경 취소」 = 그 스테이지만 DB 내용으로, 기준 갱신은 편집을 지우지 않음', () => {
    const o = publishedOverview()
    let d = clone(raw())
    const pid = d.scenarios.find((x) => x.stageId === SID)!.problemIds[0]!
    const other = d.scenarios.find((x) => x.stageId === productStageId('basic-1-v1'))!.problemIds[0]!
    d.problems[pid]!.prompt = '편집기에서 고침'
    d.problems[other]!.prompt = '다른 스테이지도 고침'
    expect(isUnsaved(d, SID)).toBe(true)
    const kept = syncStageMeta(d, o, 'starter-1-v1')
    expect(kept.problems[pid]!.prompt).toBe('편집기에서 고침')
    d = reloadStage(d, o, 'starter-1-v1')
    expect(isUnsaved(d, SID)).toBe(false)
    expect(d.problems[other]!.prompt).toBe('다른 스테이지도 고침')
  })
  it('[AC-187] 실제 게임 테스트 링크 = 같은 출처 플레이 화면 + 테스트 모드(초안 미리보기) + 시작 문제', () => {
    expect(testUrl('starter-1-v1', 3)).toBe('/tutorial/stages/starter-1-v1?test=1&from=3')
  })
})
