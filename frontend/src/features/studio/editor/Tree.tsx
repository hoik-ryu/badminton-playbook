// 왼쪽: 과정 → 스테이지 → 시나리오·랠리 → 문제. 연속 문제는 앞 문제 아래 들여쓰기 + 연결 아이콘
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Copy, CornerDownRight, FilePlus2, Link2, Plus, Trash2, Unlink } from 'lucide-react'
import { useState } from 'react'

import * as ops from '../model/ops'
import type { Doc } from '../model/types'
import { assignProductId } from '../product/save'
import { problemStatus } from '../product/sync'
import { countByProblem, type VIssue } from '../validate/validate'

export interface TreeProps {
  doc: Doc
  pid: string | null
  issues: VIssue[]
  setDoc: (d: Doc) => void
  select: (pid: string | null) => void
  /** (CP-012) 관리 영역에 보일 스테이지 */
  stageSel?: string | null
  selectStage?: (stageId: string) => void
  /** DB에 있는 스테이지(초안·공개·철회 이력). DB 스테이지 삭제는 관리 영역의 「삭제」로만 */
  inDb?: (stageId: string) => boolean
  /** 저장되지 않은 변경이 있는 스테이지 */
  unsaved?: (stageId: string) => boolean
  /** DB의 모든 스테이지 과정·순번(새 스테이지 번호가 겹치지 않게) */
  taken?: { course: string; no: number }[]
}

export function Tree({ doc, pid, issues, setDoc, select, stageSel, selectStage, inDb, unsaved, taken }: TreeProps) {
  const counts = countByProblem(issues)
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  // 기본: 과정은 펼침, 스테이지·랠리는 선택한 문제가 든 것만 펼침(문제가 많아도 한눈에)
  const selSc = pid ? doc.problems[pid]?.scenarioId : undefined
  const selSt = selSc ? doc.scenarios.find((x) => x.id === selSc)?.stageId : undefined
  const isClosed = (id: string, kind: 'course' | 'stage' | 'rally') => closed[id] ?? (kind === 'course' ? false : kind === 'stage' ? id !== selSt : id !== selSc)
  const toggle = (id: string, kind: 'course' | 'stage' | 'rally') => setClosed((c) => ({ ...c, [id]: !isClosed(id, kind) }))
  const rename = (cur: string, apply: (v: string) => void) => { const v = prompt('이름', cur); if (v && v.trim()) apply(v.trim()) }
  const titleOf = (id: string) => doc.problems[id]?.title ?? id
  const Caret = ({ id, kind }: { id: string; kind: 'course' | 'stage' | 'rally' }) => <button className="caret" onClick={() => toggle(id, kind)} aria-label={isClosed(id, kind) ? '펼치기' : '접기'}>{isClosed(id, kind) ? <ChevronRight size={15} /> : <ChevronDown size={15} />}</button>

  return (
    <div className="tree" data-testid="tree">
      {doc.courses.map((c) => (
        <div key={c.id} className="tree-course">
          <div className="trow course" style={{ ['--lv' as string]: 0 }}>
            <Caret id={c.id} kind="course" />
            <span className="name">{c.name} <span className="tmeta">{c.kind === 'sample' ? '제품과 별개' : `${c.defaultGrid}분할`}</span></span>
            {c.kind === 'product' && c.released === false && <span className="badge gray" title="회원 화면에서 준비 중(과정 관리에서 출시)">미출시</span>}
            {c.kind === 'sample' && <span className="badge sample">검증용</span>}
            <button className="small ghost" onClick={() => { const r = ops.addStage(doc, c.id); const d = c.kind === 'product' ? assignProductId(r.doc, r.id, taken) : r.doc; setDoc(d); selectStage?.(d.stages[d.stages.length - 1]!.id) }} title="스테이지 추가(DB에는 「초안 저장」 뒤에 생김)" data-testid={`add-stage-${c.id}`}>+ 스테이지</button>
          </div>
          {!isClosed(c.id, 'course') && c.kind === 'product' && !doc.stages.some((s) => s.courseId === c.id) && <div className="trow" style={{ ['--lv' as string]: 1 }}><span className="faint">스테이지 없음 — 「+ 스테이지」로 시작</span></div>}
          {!isClosed(c.id, 'course') && doc.stages.filter((s) => s.courseId === c.id).map((st) => (
            <div key={st.id}>
              <div className={`trow stage${stageSel === st.id ? ' sel' : ''}`} style={{ ['--lv' as string]: 1 }} onClick={() => selectStage?.(st.id)} data-testid="tree-stage" data-stage={st.product?.id ?? st.id}>
                <Caret id={st.id} kind="stage" />
                <span className="name" onDoubleClick={() => rename(st.title, (v) => { const d = ops.clone(doc); d.stages.find((x) => x.id === st.id)!.title = v; setDoc(d) })} title={`${st.title}${st.product ? ` · 제품 ${st.product.id}` : ''} — 두 번 눌러 이름 바꾸기`}>{st.title}{st.product && <span className="tmeta"> {st.product.id}</span>}</span>
                {unsaved?.(st.id) && <span className="badge w" title="저장되지 않은 변경">변경</span>}
                {inDb && !inDb(st.id) && <span className="badge gray" title="DB에 없음(초안 저장 전)">새</span>}
                <span className="acts" onClick={(e) => e.stopPropagation()}>
                  <button className="small ghost" onClick={() => { const r = ops.addScenario(doc, st.id); const r2 = ops.addProblem(r.doc, r.id); setDoc(r2.doc); select(r2.id) }} title="랠리 추가">+ 랠리</button>
                  {(!inDb || !inDb(st.id)) && <button className="icon ghost danger" aria-label="스테이지 삭제" title="DB에 없는 새 스테이지 지우기(DB 스테이지는 관리 영역의 「삭제」)" onClick={() => {
                    const n = doc.scenarios.filter((s) => s.stageId === st.id).reduce((m, s) => m + s.problemIds.length, 0)
                    if (confirm(`DB에 저장된 적 없는 스테이지 「${st.title}」와 안의 랠리·문제 ${n}개를 화면에서 지웁니다.`)) { setDoc(ops.deleteStage(doc, st.id)); select(null) }
                  }}><Trash2 size={13} /></button>}
                </span>
              </div>
              {!isClosed(st.id, 'stage') && doc.scenarios.filter((s) => s.stageId === st.id).map((sc) => (
                <div key={sc.id}>
                  <div className="trow rally" style={{ ['--lv' as string]: 2 }}>
                    <Caret id={sc.id} kind="rally" />
                    <span className="name" onDoubleClick={() => rename(sc.title, (v) => { const d = ops.clone(doc); d.scenarios.find((x) => x.id === sc.id)!.title = v; setDoc(d) })} title={`${sc.title} — 두 번 눌러 이름 바꾸기`}>{sc.title}</span>
                    {sc.sample && <span className="badge sample">샘플</span>}
                    {sc.productSet && <span className="badge gray" title="제품 스테이지의 기존 문제">제품</span>}
                    <span className="tmeta">{sc.problemIds.length}</span>
                    <span className="acts">
                      <button className="icon ghost" aria-label="+ 문제" title="독립 문제 추가" onClick={() => { const r = ops.addProblem(doc, sc.id, pid && sc.problemIds.includes(pid) ? pid : null); setDoc(r.doc); select(r.id) }}><FilePlus2 size={13} /></button>
                      <button className="icon ghost" aria-label="랠리 복제" title="랠리 복제" onClick={() => { const r = ops.duplicateScenario(doc, sc.id); setDoc(r.doc) }}><Copy size={13} /></button>
                      <button className="icon ghost danger" aria-label="랠리 삭제" title="랠리 삭제" onClick={() => { if (confirm(`랠리 「${sc.title}」와 문제 ${sc.problemIds.length}개를 삭제합니다.\n다른 랠리에서 이 문제를 잇는 문제는 현재 상태를 복사해 독립 문제로 바꿉니다.`)) { setDoc(ops.deleteScenario(doc, sc.id)); if (pid && sc.problemIds.includes(pid)) select(null) } }}><Trash2 size={13} /></button>
                    </span>
                  </div>
                  {!isClosed(sc.id, 'rally') && sc.problemIds.map((id, i) => {
                    const p = doc.problems[id]
                    if (!p) return <div key={id} className="note bad">없는 문제 {id}</div>
                    const c2 = counts.get(id)
                    const cont = p.link.mode === 'continued'
                    const linkedToPrev = cont && p.link.prevId === sc.problemIds[i - 1]
                    const stt = problemStatus(p)
                    return (
                      <div key={id} className={`trow problem${pid === id ? ' sel' : ''}`} style={{ ['--lv' as string]: cont ? 4 : 3 }} onClick={() => select(id)} data-testid={`tree-problem-${i}`} data-pid={id} data-status={stt} title={cont ? (linkedToPrev ? '앞 문제에서 이어지는 연속 문제' : `이어짐: ${titleOf(p.link.prevId ?? '')}`) : '독립 문제'}>
                        {cont ? <span className="chain"><CornerDownRight size={14} /></span> : null}
                        <span className="num">{String(i + 1).padStart(2, '0')}</span>
                        <span className="name">{p.title || '(제목 없음)'}{cont && !linkedToPrev ? <span className="tmeta"> ← {titleOf(p.link.prevId ?? '')}</span> : null}</span>
                        {stt === 'edited' && <span className="badge mint" title="DB 내용에서 수정됨(초안 저장 대상)">수정</span>}
                        {stt === 'new' && !p.sample && <span className="badge ok" title="새로 만든 문제(초안 저장 대상)">신규</span>}
                        {stt === 'product' && (p.origin?.review.length ?? 0) > 0 && <span className="badge w" title={p.origin!.review.join('\n')}>검토</span>}
                        {c2?.e ? <span className="dotc e" title={`오류 ${c2.e}`}>{c2.e}</span> : <span className="dotc ok" title="오류 없음" />}
                        {c2?.w ? <span className="dotc w" title={`경고 ${c2.w}`}>{c2.w}</span> : null}
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

/** 선택한 문제의 작업(연속 문제 추가가 주 작업) — 왼쪽 패널 아래 고정 */
export function ProblemActions({ doc, pid, setDoc, select }: { doc: Doc; pid: string; setDoc: (d: Doc) => void; select: (id: string | null) => void }) {
  const p = doc.problems[pid]!
  const sc = doc.scenarios.find((s) => s.id === p.scenarioId)
  const i = sc?.problemIds.indexOf(pid) ?? -1
  const deps = ops.dependentsOf(doc, pid)
  return (
    <div className="stack">
      <div className="faint">선택한 문제 · {p.link.mode === 'continued' ? '연속' : '독립'}{p.origin ? ` · ${p.origin.stageId} #${p.origin.situationNo}` : ''}</div>
      <button className="soft block" onClick={() => { const r = ops.addContinued(doc, pid); setDoc(r.doc); select(r.id) }} data-testid="add-continued"><Plus size={15} />연속 문제 추가</button>
      <div className="btnrow">
        <button className="small" onClick={() => { const r = ops.duplicateProblem(doc, pid); setDoc(r.doc); select(r.id) }} title="문제 복제"><Copy size={13} />복제</button>
        <button className="small icon" onClick={() => setDoc(ops.moveProblem(doc, pid, -1))} disabled={i <= 0} aria-label="위로" title="위로"><ArrowUp size={13} /></button>
        <button className="small icon" onClick={() => setDoc(ops.moveProblem(doc, pid, 1))} disabled={!sc || i >= sc.problemIds.length - 1} aria-label="아래로" title="아래로"><ArrowDown size={13} /></button>
        {p.link.mode === 'continued'
          ? <button className="small" onClick={() => { if (confirm('연결을 해제합니다. 지금 이어받은 상태를 초기 상태로 복사해 독립 문제로 바꿉니다.')) setDoc(ops.unlinkProblem(doc, pid)) }}><Unlink size={13} />연결 해제</button>
          : i > 0 && <button className="small" onClick={() => { if (confirm('앞 문제와 연결합니다. 초기 상태 대신 앞 문제의 최종 상태를 이어받습니다(지금 초기 상태는 보관되지 않음).')) setDoc(ops.linkToPrevious(doc, pid)) }}><Link2 size={13} />앞 문제와 연결</button>}
        <span style={{ flex: 1 }} />
        <button className="small danger" onClick={() => {
          const msg = deps.length ? `「${p.title}」를 삭제합니다.\n이 문제를 잇는 연속 문제 ${deps.length}개(${deps.map((d) => doc.problems[d]!.title).join(', ')})는 지금 이어받은 상태를 복사해 독립 문제로 바뀝니다.` : `「${p.title}」를 삭제합니다.`
          if (confirm(msg)) { setDoc(ops.deleteProblem(doc, pid)); select(sc?.problemIds[i - 1] ?? null) }
        }}><Trash2 size={13} />삭제</button>
      </div>
      <select value="" onChange={(e) => {
        const v = e.target.value
        if (!v || !sc) return
        let d = doc
        let target = v
        if (v === '__new') { const r = ops.addScenario(doc, sc.stageId, '새 랠리'); d = r.doc; target = r.id }
        const r2 = ops.copyToScenario(d, pid, target)
        setDoc(r2.doc); select(r2.id)
      }} aria-label="랠리로 복사" data-testid="copy-to-rally">
        <option value="">랠리로 복사(연속 랠리 재구성)…</option>
        <option value="__new">+ 이 스테이지에 새 랠리 만들어 복사</option>
        {doc.scenarios.filter((x) => x.stageId === sc?.stageId && x.id !== sc?.id).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
      </select>
    </div>
  )
}
