import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { addProblem, addScenario, addStage, clone, emptyDoc } from '../model/ops'
import { applyStageFile, buildStageFile, fileSig, markSaved, saveDraft, saveState, testUrl } from './save'
import { productStageId, syncProduct, type ProductSnapshot, type ScenarioStageFile } from './sync'

// (CP-009) 편집기 → 제품 저장(AC-186·188): 시나리오 형식 파일 변환·지문·충돌·가져오기 왕복. (CP-010) 저장 = Studio 초안(DB)
const DIR = path.resolve(__dirname, '../../../../../backend/app/modules/tutorial')
const registry = JSON.parse(readFileSync(path.join(DIR, 'stage_registry.json'), 'utf8'))
const stages = readdirSync(path.join(DIR, 'content')).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(path.join(DIR, 'content', f), 'utf8')))
const snap = (): ProductSnapshot => clone({ readAt: 'test', source: 'test', registry, stages })
const raw = () => syncProduct(emptyDoc(), snap()).doc
/** 기존 형식에서 가져온 문제는 타구자가 비어 있어(원본에 없음) 저장이 막힘 → 검토자가 채운 상태 */
const base = () => {
  const d = raw()
  for (const p of Object.values(d.problems)) for (const e of p.events) if (e.kind === 'shot' && !e.hitter) e.hitter = 'oppB'
  return d
}
const SID = productStageId('starter-1-v1')

afterEach(() => vi.unstubAllGlobals())

describe('편집기 스테이지 → 제품 시나리오 파일', () => {
  it('[AC-188] 같은 ID·과정·번호로 변환(편집기 메타데이터 origin은 빼고), 가져오기와 왕복해도 같은 파일', () => {
    const d = base()
    const { file, errors } = buildStageFile(d, SID)
    expect(errors).toEqual([])
    expect(file).toMatchObject({ id: 'starter-1-v1', course: 'starter', no: 1, version: 1, format: 'scenario-v1' })
    expect(file!.problems).toHaveLength(5)
    expect(file!.problems.every((p) => !('origin' in p))).toBe(true)
    expect(file!.rallies[0]!.problemIds).toEqual(file!.problems.map((p) => p.id))
    const back = applyStageFile(base(), file!, 'h1')
    expect(fileSig(buildStageFile(back, SID).file!)).toBe(fileSig(file!))
    expect(saveState(back, SID)).toBe('saved')
  })
  it('[AC-186] 원본에 없어 비워 둔 정보(타구자)는 추측해서 채우지 않고 저장 차단', () => {
    expect(buildStageFile(raw(), SID).errors.filter((e) => e.includes('타구자가 없습니다'))).toHaveLength(5)
  })
  it('[AC-186] 제품 과정이 아니면·문제가 없으면·16개 초과면 저장 차단(추측해서 채우지 않음)', () => {
    let d = base()
    const r = addStage(d, 'sample')
    d = r.doc
    expect(buildStageFile(d, r.id).errors[0]).toContain('제품 과정')
    const s2 = addStage(d, 'starter')
    expect(buildStageFile(s2.doc, s2.id).errors).toContain('문제가 없습니다(최소 1개)')
    let e = s2.doc
    const sc = addScenario(e, s2.id)
    e = sc.doc
    for (let i = 0; i < 17; i++) e = addProblem(e, sc.id).doc
    expect(buildStageFile(e, s2.id).errors.some((x) => x.includes('최대 16개'))).toBe(true)
  })
  it('[AC-188] 새 스테이지는 과정의 다음 번호·새 ID, 저장 뒤 제품 ID 기반으로 바뀌어 다시 가져와도 중복 없음', () => {
    let d = base()
    const s = addStage(d, 'starter')
    d = s.doc
    const sc = addScenario(d, s.id)
    d = addProblem(sc.doc, sc.id).doc
    const { file } = buildStageFile(d, s.id)
    expect(file).toMatchObject({ id: 'starter-4-v1', no: 4 })
    expect(saveState(d, s.id)).toBe('new')
    const saved = markSaved(d, s.id, file!, 'h9')
    expect(saved.stages.find((x) => x.id === productStageId('starter-4-v1'))?.product?.fileHash).toBe('h9')
    expect(saved.stages.some((x) => x.id === s.id)).toBe(false)
    const again = syncProduct(saved, { ...snap(), stages: [...snap().stages, file!], hashes: { 'starter-4-v1': 'h9' } })
    expect(again.doc.stages.filter((x) => x.product?.id === 'starter-4-v1')).toHaveLength(1)
  })
  it('[AC-186] 편집하면 "저장 안 된 변경", 제품도 바뀌었으면 가져오기가 편집본을 덮어쓰지 않음(충돌 보고)', () => {
    const file = buildStageFile(base(), SID).file!
    let d = applyStageFile(base(), file, 'h1')
    const pid = d.scenarios.find((x) => x.stageId === SID)!.problemIds[0]!
    d = clone(d)
    d.problems[pid]!.prompt = '편집기에서 고침'
    expect(saveState(d, SID)).toBe('dirty')
    const changed: ScenarioStageFile = clone(file)
    changed.problems[1]!.prompt = '제품에서 고침'
    const r = syncProduct(d, { ...snap(), stages: snap().stages.map((x) => (x.id === 'starter-1-v1' ? changed : x)), hashes: { 'starter-1-v1': 'h2' } })
    expect(r.report.stageConflicts).toEqual(['starter-1-v1'])
    expect(r.doc.problems[pid]!.prompt).toBe('편집기에서 고침')
    // 편집하지 않았으면 제품 변경을 그대로 반영
    const clean = applyStageFile(base(), file, 'h1')
    const r2 = syncProduct(clean, { ...snap(), stages: snap().stages.map((x) => (x.id === 'starter-1-v1' ? changed : x)), hashes: { 'starter-1-v1': 'h2' } })
    expect(r2.report.stageConflicts).toEqual([])
    expect(Object.values(r2.doc.problems).some((p) => p.prompt === '제품에서 고침')).toBe(true)
  })
  it('[AC-186] [AC-192] 초안 저장 요청은 기준 공개 버전·초안 지문을 보내고, 서버 오류(검사 실패·충돌)를 그대로 돌려줌', async () => {
    const file = buildStageFile(base(), SID).file!
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { code: 'content_invalid', message: '서버 검사를 통과하지 못해 반영하지 않았습니다(공개 콘텐츠는 그대로)', details: { errors: ['p1: 정답 없음'] } } }), { status: 422, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(saveDraft(file, 1, 'h1')).rejects.toMatchObject({ code: 'content_invalid', errors: ['p1: 정답 없음'] })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/studio/content/starter-1-v1/draft')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body as string)).toMatchObject({ baseVersion: 1, draftHash: 'h1', body: { id: 'starter-1-v1' } })
  })
  it('[AC-187] 실제 게임 테스트 링크 = 같은 출처 플레이 화면 + 테스트 모드(초안 미리보기) + 시작 문제', () => {
    expect(testUrl('starter-1-v1', 3)).toBe('/tutorial/stages/starter-1-v1?test=1&from=3')
  })
})
