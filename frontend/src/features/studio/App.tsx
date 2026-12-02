import { CircleHelp, Download, FileDown, PencilLine, Play, Plus, RefreshCw, Redo2, Save, Undo2, Upload } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Editor } from './editor/Editor'
import { LessonStudio } from './lesson/LessonStudio'
import { initialUI, makePlans, type Ctx, type UI } from './editor/state'
import { ProductPanel } from './editor/ProductPanel'
import { ProblemActions, Tree } from './editor/Tree'
import { Modal } from './editor/ui'
import { dependencyChain, download, exportScope, loadLocal, mergeDocs, parseImport, saveLocal, type ExportKind, type ExportTarget } from './io/io'
import * as ops from './model/ops'
import { sampleDoc } from './model/sample'
import type { Doc, Problem } from './model/types'
import { Player } from './preview/Player'
import { applyMeta, loadStudioSnapshot } from './product/save'
import { isScenarioFile, migrate, resolveConflicts, syncProduct, type ConflictChoice, type ProductSnapshot, type SyncReport } from './product/sync'
import { validateDoc } from './validate/validate'

type Hist = { past: Doc[]; doc: Doc; future: Doc[] }
const firstProblem = (d: Doc) => d.scenarios.flatMap((s) => s.problemIds).find((id) => d.problems[id]) ?? null

/** (CP-010) 처음 실행: 이 브라우저의 작업(자동 저장)을 그대로 열고, 서버 콘텐츠는 화면이 열린 뒤 Studio API로 불러옴.
 * 기존 편집기(55200)의 작업은 그쪽 '백업'(JSON)을 여기서 '불러오기'로 옮김(브라우저 저장소는 주소마다 따로라 자동으로 보이지 않음) */
function initialDoc(): { doc: Doc; report: SyncReport | null; fresh: boolean } {
  const local = loadLocal()
  return { doc: migrate(local ?? sampleDoc()), report: null, fresh: !local }
}
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')

const AREA_KEY = 'smapsh-studio-area'
const readArea = (): 'scenario' | 'lesson' => {
  try {
    return window.localStorage.getItem(AREA_KEY) === 'lesson' ? 'lesson' : 'scenario'
  } catch {
    return 'scenario'
  }
}

export function StudioApp() {
  // (CP-011) 시나리오 편집(기존 scenario-v1)과 교육 단계 편집(scenario-v2) 전환
  const [area, setAreaState] = useState(readArea)
  const setArea = (a: 'scenario' | 'lesson') => {
    setAreaState(a)
    try {
      window.localStorage.setItem(AREA_KEY, a)
    } catch {
      /* 기억하지 못해도 동작은 같음 */
    }
  }
  const [init] = useState(initialDoc)
  const [h, setH] = useState<Hist>(() => ({ past: [], doc: init.doc, future: [] }))
  const doc = h.doc
  const [ui, setUiState] = useState<UI>(() => initialUI(firstProblem(h.doc)))
  const setUi = useCallback((patch: Partial<UI>) => setUiState((u) => ({ ...u, ...patch })), [])
  const [save, setSave] = useState<{ ok: boolean; at?: string; reason?: string }>({ ok: true })
  const [modal, setModal] = useState<null | { kind: 'import'; parsed: ReturnType<typeof parseImport>; name: string } | { kind: 'export' } | { kind: 'help' } | { kind: 'sync'; report: SyncReport; source: string; live: boolean; first?: boolean }>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const setDoc = useCallback((d: Doc) => setH((cur) => {
    d.meta = { ...d.meta, updatedAt: new Date().toISOString() }
    return { past: [...cur.past.slice(-80), cur.doc], doc: d, future: [] }
  }), [])
  const undo = () => setH((c) => (c.past.length ? { past: c.past.slice(0, -1), doc: c.past[c.past.length - 1]!, future: [c.doc, ...c.future] } : c))
  const redo = () => setH((c) => (c.future.length ? { past: [...c.past, c.doc], doc: c.future[0]!, future: c.future.slice(1) } : c))

  // 자동 저장(실패하면 알리고 JSON 백업 안내 — 작성 중 데이터는 메모리에 그대로)
  useEffect(() => {
    const id = setTimeout(() => {
      const r = saveLocal(doc)
      setSave(r.ok ? { ok: true, at: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) } : { ok: false, reason: r.reason })
    }, 400)
    return () => clearTimeout(id)
  }, [doc])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const issues = useMemo(() => validateDoc(doc), [doc])
  const pid = ui.pid && doc.problems[ui.pid] ? ui.pid : null
  const p = pid ? doc.problems[pid] : null
  const plans = useMemo(() => (pid ? makePlans(doc, pid) : null), [doc, pid])
  const select = (id: string | null) => setUi({ pid: id, eventId: null, zone: null, scrub: null, pickFrom: false })

  const ctx: Ctx | null = p && plans ? {
    doc, p, ui, setUi,
    edit: (fn: (q: Problem, d: Doc) => void) => { const d = ops.clone(doc); fn(d.problems[p.id]!, d); setDoc(d) },
    renameProblem: (from, to) => { setDoc(ops.renameProblem(doc, from, to)); setUi({ pid: to }) },
    unlink: (id) => setDoc(ops.unlinkProblem(doc, id)),
    linkPrev: (id) => setDoc(ops.linkToPrevious(doc, id)),
    addContinuedAfter: (id) => { const r = ops.addContinued(doc, id); setDoc(r.doc); setUi({ pid: r.id, phase: 'B', eventId: null, zone: null }) },
    plan: plans.plan, rep: plans.rep, start: plans.start,
  } : null

  const runSync = (snap: ProductSnapshot, source: string, live: boolean) => {
    const r = syncProduct(doc, snap)
    setDoc(r.doc)
    setModal({ kind: 'sync', report: r.report, source, live })
  }
  // (CP-010) 서버(DB) 콘텐츠 다시 불러오기: 키마다 초안이 있으면 초안, 없으면 공개본. 편집 중인 변경은 덮어쓰지 않음(충돌로 알림)
  const [snapRegistry, setSnapRegistry] = useState<ProductSnapshot['registry']>(null)
  const importProduct = async (first = false) => {
    try {
      const snap = await loadStudioSnapshot()
      setSnapRegistry(snap.registry)
      const r = syncProduct(doc, snap)
      setDoc(applyMeta(r.doc, snap))
      setModal({ kind: 'sync', report: r.report, source: snap.source, live: true, first })
    } catch (e) {
      setModal({ kind: 'help' })
      window.alert(`서버 콘텐츠를 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const loadedOnce = useRef(false)
  useEffect(() => {
    if (loadedOnce.current) return
    loadedOnce.current = true
    void importProduct(init.fresh)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const onFile = async (f: File) => {
    const parsed = parseImport(await f.text())
    if (parsed.kind === 'product') {
      // 제품 콘텐츠 파일 하나만 불러온 경우: 같은 동기화 경로(중복 생성 없음). 과정 정보는 제품 등록부 스냅숏 사용
      const ids = new Set(parsed.stages.map((x) => x.id))
      const reg = snapRegistry
      runSync({ readAt: new Date().toISOString(), source: f.name, registry: reg ? { ...reg, stages: reg.stages.filter((x) => ids.has(x.id)).concat(parsed.stages.filter((x) => !reg.stages.some((y) => y.id === x.id)).map((x) => ({ id: x.id, course: x.course, no: x.no, situations: isScenarioFile(x) ? x.problems.length : x.situations.length }))) } : null, stages: parsed.stages }, f.name, false)
      return
    }
    setModal({ kind: 'import', parsed, name: f.name })
  }
  const backup = () => download(`scenario-backup-${stamp()}.json`, { ...doc, exportKind: 'draft', scope: 'all' })
  const errors = issues.filter((i) => i.level === 'error').length
  const warnings = issues.length - errors
  const sc = p ? doc.scenarios.find((s) => s.id === p.scenarioId) : null
  const sequence = ui.scope === 'rally' && sc ? sc.problemIds.filter((id) => doc.problems[id]) : pid ? [pid] : []
  const startIndex = ui.scope === 'rally' && pid ? Math.max(0, sequence.indexOf(pid)) : 0

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><b>SMAPSH</b><span>Scenario Editor</span></div>
        <span className="badge gray hide-sm">내부 도구</span>
        <div className="seg" data-testid="studio-area">
          <button className={area === 'scenario' ? 'on' : ''} onClick={() => setArea('scenario')}>시나리오</button>
          <button className={area === 'lesson' ? 'on' : ''} onClick={() => setArea('lesson')} data-testid="area-lesson">교육 단계</button>
        </div>
        <span className={`save${save.ok ? '' : ' bad'}`} data-testid="save-status">{save.ok ? (save.at ? <>자동 저장<span className="hide-sm"> 완료</span> {save.at}</> : '자동 저장') : `저장 실패: ${save.reason} — JSON 백업을 내려받으세요`}</span>
        {!save.ok && <button className="primary small" onClick={backup}><Download size={14} />JSON 백업 내려받기</button>}
        <span className="spacer" />
        <button className="icon ghost" onClick={undo} disabled={!h.past.length} title="되돌리기 (Ctrl/⌘+Z)" aria-label="되돌리기"><Undo2 size={16} /></button>
        <button className="icon ghost" onClick={redo} disabled={!h.future.length} title="다시 (Ctrl/⌘+Shift+Z)" aria-label="다시"><Redo2 size={16} /></button>
        <span className="vsep" />
        <button className="soft" onClick={() => void importProduct()} title="서버(DB)의 초안·공개 콘텐츠를 다시 불러옵니다(편집 중인 변경은 덮어쓰지 않음)" data-testid="product-sync"><RefreshCw size={15} />Studio 콘텐츠<span className="hide-sm"> 다시 불러오기</span></button>
        <button onClick={() => fileRef.current?.click()}><Upload size={15} /><span className="hide-sm">JSON </span>불러오기</button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden data-testid="file-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = '' }} />
        <button onClick={() => setModal({ kind: 'export' })}><FileDown size={15} />내보내기</button>
        <button className="ghost" onClick={backup} title="전체 작업을 JSON 파일로 백업" aria-label="백업"><Save size={15} /><span className="hide-sm">백업</span></button>
        <span className="counts" title="전체 검증: 오류 · 경고">{errors ? <span className="badge e">오류 {errors}</span> : <span className="badge ok">오류 0</span>}<span className="badge w">경고 {warnings}</span></span>
        <button className="icon ghost" onClick={() => setModal({ kind: 'help' })} title="도움말" aria-label="도움말"><CircleHelp size={17} /></button>
        <span className="vsep" />
        <button className={ui.mode === 'edit' ? 'on' : ''} onClick={() => setUi({ mode: 'edit' })}><PencilLine size={15} />편집</button>
        <button className="primary" onClick={() => setUi({ mode: 'play' })} disabled={!p} data-testid="mode-play"><Play size={15} />미리보기</button>
      </header>
      {area === 'lesson' && <LessonStudio />}
      {area === 'scenario' && <div className={`workspace${ui.mode === 'play' ? ' play' : ''}`}>
        <section className="panel">
          <div className="panel-head"><h2>시나리오 관리</h2></div>
          <div className="panel-body"><Tree doc={doc} pid={pid} issues={issues} setDoc={(d) => setDoc(d)} select={select} /></div>
          <div className="panel-foot stack">
            {pid && doc.problems[pid] && <ProductPanel doc={doc} pid={pid} setDoc={(d) => setDoc(d)} />}
            {pid && doc.problems[pid] && <ProblemActions doc={doc} pid={pid} setDoc={(d) => setDoc(d)} select={select} />}
            <button className="small ghost" onClick={() => { setDoc(mergeDocs(doc, sampleDoc())) }}><Plus size={13} />[검증용 샘플] 랠리 추가</button>
          </div>
        </section>
        {!p && <section className="panel" style={{ gridColumn: 'span 2' }}><div className="empty">왼쪽에서 문제를 고르거나, 과정의 「+ 스테이지」 → 「+ 랠리」로 시작하세요.</div></section>}
        {p && ctx && ui.mode === 'edit' && <Editor ctx={ctx} />}
        {p && ui.mode === 'play' && (
          <Player key={`${ui.scope}-${pid}`} doc={doc} sequence={sequence} startIndex={startIndex} showAnswers={ui.showAnswers} onEdit={(id) => setUi({ mode: 'edit', pid: id })}
            toolbar={(
              <>
                <div className="seg">
                  <button className={ui.scope === 'problem' ? 'on' : ''} onClick={() => setUi({ scope: 'problem' })}>현재 문제</button>
                  <button className={ui.scope === 'rally' ? 'on' : ''} onClick={() => setUi({ scope: 'rally' })} data-testid="scope-rally">랠리 전체(이 문제부터)</button>
                </div>
                <label className="inline muted"><input type="checkbox" checked={ui.showAnswers} onChange={(e) => setUi({ showAnswers: e.target.checked })} /> 정답 미리 보기(편집 모드 표시)</label>
              </>
            )} />
        )}
      </div>}
      {modal?.kind === 'import' && <ImportModal parsed={modal.parsed} name={modal.name} close={() => setModal(null)} onReplace={(d) => { backup(); setDoc(d); select(firstProblem(d)); setModal(null) }} onMerge={(d) => { setDoc(mergeDocs(doc, d)); setModal(null) }} />}
      {modal?.kind === 'export' && <ExportModal doc={doc} pid={pid} close={() => setModal(null)} />}
      {modal?.kind === 'help' && <HelpModal close={() => setModal(null)} />}
      {modal?.kind === 'sync' && <SyncModal {...modal} doc={doc} close={() => setModal(null)} apply={(choices) => { setDoc(resolveConflicts(doc, modal.report.conflicts, choices)); setModal(null) }} />}
    </div>
  )
}

function ImportModal({ parsed, name, close, onReplace, onMerge }: { parsed: ReturnType<typeof parseImport>; name: string; close: () => void; onReplace: (d: Doc) => void; onMerge: (d: Doc) => void }) {
  if (parsed.kind !== 'doc') return <Modal title="불러오기 실패" onClose={close} actions={<button onClick={close}>닫기</button>}><div className="note bad">{name}: {parsed.kind === 'error' ? parsed.message : '제품 콘텐츠 파일은 제품 콘텐츠 가져오기로 처리됩니다'}</div></Modal>
  const d = parsed.doc
  const n = Object.keys(d.problems).length
  const errs = validateDoc(d).filter((i) => i.level === 'error').length
  return (
    <Modal title={`불러오기: ${name}`} onClose={close} actions={<>
      <button onClick={close}>취소</button>
      <button onClick={() => onMerge(d)} data-testid="import-merge">현재 작업에 추가(ID가 겹치면 새 ID)</button>
      <button className="danger" onClick={() => { if (confirm('현재 작업을 이 파일로 바꿉니다. 바꾸기 전에 현재 작업 백업 JSON을 내려받습니다.')) onReplace(d) }}>새 작업으로 열기</button>
    </>}>
      <div>스테이지 {d.stages.length} · 랠리 {d.scenarios.length} · 문제 {n} · 검증 오류 {errs}</div>
      <div className="muted">현재 작업은 덮어쓰지 않습니다. 추가하면 기존 데이터 옆에 들어갑니다.</div>
    </Modal>
  )
}

function ExportModal({ doc, pid, close }: { doc: Doc; pid: string | null; close: () => void }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string[] } | null>(null)
  const p = pid ? doc.problems[pid] : null
  const run = (scope: ExportTarget, kind: ExportKind, name: string) => {
    const r = exportScope(doc, scope, kind)
    if (!r.ok) { setMsg({ ok: false, text: ['확정 내보내기는 검증 오류가 없어야 합니다:', ...(r.errors ?? []).slice(0, 20)] }); return }
    download(`${name}-${kind}-${stamp()}.json`, r.data)
    setMsg({ ok: true, text: [`내보냈습니다(${kind === 'confirmed' ? '확정' : '초안'})`, ...(r.data?.dependencyNote ? [r.data.dependencyNote] : [])] })
  }
  const chain = pid ? dependencyChain(doc, pid) : []
  const stageId = p ? doc.scenarios.find((x) => x.id === p.scenarioId)?.stageId ?? null : null
  return (
    <Modal title="JSON 내보내기" onClose={close} actions={<button onClick={close}>닫기</button>}>
      <div className="muted">초안: 미완성도 그대로 저장 · 확정: 검증 오류 0일 때만(제품 반영 후보)</div>
      {p && (
        <div className="exrow"><b>현재 문제</b>
          <button onClick={() => run({ kind: 'problem', id: p.id }, 'draft', p.id)}>초안</button>
          <button onClick={() => run({ kind: 'problem', id: p.id }, 'confirmed', p.id)}>확정</button>
          {chain.length > 0 && <span className="muted">연속 문제라 선행 문제 {chain.length}개를 함께 넣습니다(랠리 전체 내보내기 권장)</span>}
        </div>
      )}
      {p && stageId && (
        <div className="exrow"><b>현재 스테이지</b>
          <button onClick={() => run({ kind: 'stage', id: stageId }, 'draft', stageId.replace(/[^\w-]+/g, '_'))}>초안</button>
          <button onClick={() => run({ kind: 'stage', id: stageId }, 'confirmed', stageId.replace(/[^\w-]+/g, '_'))}>확정</button>
          <span className="faint">제품 반영용: 추가·교체·삭제 요약 포함</span>
        </div>
      )}
      {p && (
        <div className="exrow"><b>현재 랠리</b>
          <button onClick={() => run({ kind: 'scenario', id: p.scenarioId }, 'draft', p.scenarioId)}>초안</button>
          <button onClick={() => run({ kind: 'scenario', id: p.scenarioId }, 'confirmed', p.scenarioId)}>확정</button>
        </div>
      )}
      <div className="exrow"><b>전체</b>
        <button onClick={() => run({ kind: 'all' }, 'draft', 'all')}>초안</button>
        <button onClick={() => run({ kind: 'all' }, 'confirmed', 'all')}>확정</button>
      </div>
      {msg && <div className={`note ${msg.ok ? 'ok' : 'bad'}`}>{msg.text.map((t, i) => <div key={i}>{t}</div>)}</div>}
    </Modal>
  )
}

function HelpModal({ close }: { close: () => void }) {
  return (
    <Modal title="빠른 사용법" onClose={close} actions={<button onClick={close}>닫기</button>}>
      <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
        <li><b>1 초기 배치</b>: 선수(<kbd>1</kbd>–<kbd>4</kbd>)·셔틀(<kbd>S</kbd>)을 고르고 코트를 누름. 번호 버튼으로도 배치.</li>
        <li><b>2 타구·이동</b>: 셔틀을 고르고 코트를 누르면 타구 추가(도착 위치), 타구 종류 버튼 선택. 선수를 고르고 누르면 그 선수만 이동(앞 이벤트와 동시). '여기서 질문'으로 질문 시점.</li>
        <li><b>3 정답 설정</b>: 영역을 누르고 정답/근접/오답·피드백 입력(숫자키). 권장 대형은 선수 고르고 코트 클릭.</li>
        <li><b>4 최종 대형</b>: '만들기'로 대표 최종 대형 생성 후 필요한 선수만 수정. '+ 연속 문제'로 이 상태에서 다음 문제 시작.</li>
        <li><b>▶ 미리보기</b>: 랠리 전체를 실제 게임처럼 플레이(정답은 숨김).</li>
      </ol>
      <div className="muted">Esc: 선택 해제 · Ctrl/⌘+Z: 되돌리기 · 자동 저장(브라우저) — 중요한 작업은 '백업'으로 JSON 보관</div>
    </Modal>
  )
}

function SyncModal({ report, source, live, first, doc, close, apply }: { report: SyncReport; source: string; live: boolean; first?: boolean; doc: Doc; close: () => void; apply: (c: Record<string, ConflictChoice>) => void }) {
  const [choices, setChoices] = useState<Record<string, ConflictChoice>>({})
  const r = report
  const rows: [string, string | number][] = [
    ['새로 추가된 과정', r.coursesAdded.join(', ') || '없음'],
    ['새로 추가된 스테이지', r.stagesAdded.length ? `${r.stagesAdded.length}개 (${r.stagesAdded.join(', ')})` : '없음'],
    ['새로 추가된 문제', r.problemsAdded.length],
    ['제품 변경 반영(편집 안 한 문제)', r.problemsUpdated.length ? r.problemsUpdated.join(', ') : 0],
    ['변경 없음', r.unchanged],
    ['편집기에서 지워 되살리지 않음', r.skippedDeleted.length ? r.skippedDeleted.join(', ') : 0],
    ['제품에서 사라짐(표시만, 삭제 안 함)', r.removedInProduct.length ? r.removedInProduct.join(', ') : 0],
  ]
  return (
    <Modal title={first ? 'Studio 콘텐츠로 시작합니다' : 'Studio 콘텐츠 불러오기 결과'} onClose={close} actions={r.conflicts.length ? <><button onClick={close}>나중에(편집본 그대로)</button><button className="primary" onClick={() => apply(choices)} data-testid="sync-apply">선택대로 적용</button></> : <button className="primary" onClick={close}>확인</button>}>
      <div className="note">원본: {source}{live ? ' · 최신 파일을 읽음' : ' · 편집기 시작 시점 스냅숏'}. 가져오기는 제품 파일을 바꾸지 않습니다. 편집 내용은 문제를 고른 뒤 왼쪽 아래 「제품에 저장」으로만 반영됩니다.</div>
      <table className="answers"><tbody>{rows.map(([k, v]) => <tr key={k}><td className="muted" style={{ width: '46%' }}>{k}</td><td><b>{v}</b></td></tr>)}</tbody></table>
      {r.missingFiles.length > 0 && <div className="note warn">등록부에는 있으나 콘텐츠 파일이 없는 스테이지: {r.missingFiles.join(', ')}</div>}
      {(r.stageConflicts?.length ?? 0) > 0 && <div className="note warn" data-testid="stage-conflicts">제품 파일도 바뀌고 편집기에도 저장 안 된 변경이 있어 덮어쓰지 않은 스테이지: {r.stageConflicts!.join(', ')} — 편집본을 저장하려면 그 스테이지의 문제를 정리한 뒤 다시 가져오세요</div>}
      <div className="note warn">제품 콘텐츠는 아직 검수 전 초안입니다(제품 REVIEW_CHECKLIST). 원본에 없는 정보(타구자·타구 종류·상대 이동·최종 대형 등)는 비워 두고 '검토 필요'로 표시했습니다.</div>
      {r.conflicts.length > 0 && (
        <div className="stack">
          <b>충돌 {r.conflicts.length}개 — 제품도 바뀌었고 편집본도 있습니다</b>
          {r.conflicts.map((c) => (
            <div key={c.key} className="srow" style={{ cursor: 'default', flexWrap: 'wrap' }}>
              <span className="who">{c.key}</span><span className="where">{doc.problems[c.problemId]?.title ?? c.title}</span>
              <select value={choices[c.key] ?? 'keep'} onChange={(e) => setChoices({ ...choices, [c.key]: e.target.value as ConflictChoice })} data-testid={`conflict-${c.key}`}>
                <option value="keep">편집본 유지</option>
                <option value="product">제품 원본으로 교체(편집본은 사본 보관)</option>
                <option value="both">둘 다 유지(제품 원본을 새 문제로 추가)</option>
              </select>
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}
