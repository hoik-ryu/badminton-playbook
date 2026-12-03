import { CircleHelp, Download, FileDown, FolderInput, PencilLine, Play, RefreshCw, Redo2, Save, Settings2, Undo2, Upload } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ContentPanel, RemovedNote, type Result } from './content/ContentPanel'
import { CourseManager } from './content/CourseManager'
import { RecoveryList } from './content/RecoveryList'
import { errorLines, loadOverview, saveDraft, takenSlots, type Overview } from './content/api'
import { dropRecovery, loadRecovery, putRecovery, type RecoveryItem } from './content/recovery'
import { Editor } from './editor/Editor'
import { LessonStudio } from './lesson/LessonStudio'
import { initialUI, makePlans, type Ctx, type UI } from './editor/state'
import { ProblemActions, Tree } from './editor/Tree'
import { Modal } from './editor/ui'
import { copyStageTo, dependencyChain, download, exportScope, loadLocal, parseImport, type ExportKind, type ExportTarget } from './io/io'
import * as ops from './model/ops'
import { sampleDoc } from './model/sample'
import type { Doc, Problem } from './model/types'
import { Player } from './preview/Player'
import { applyStageFile, buildStageFile, fileSig, isUnsaved, stageProblems } from './product/save'
import { docFromOverview, isLessonBody, productStageId, reloadStage, removeStage, sortStages, syncStageMeta, withCourses, type AnyProductStage, type ScenarioStageFile } from './product/sync'
import { validateDoc } from './validate/validate'

type Hist = { past: Doc[]; doc: Doc; future: Doc[] }
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
const blankDoc = (): Doc => ({ ...ops.emptyDoc(), courses: [] })
const clock = () => new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

const AREA_KEY = 'smapsh-studio-area'
const readArea = (): 'scenario' | 'lesson' => {
  try {
    return window.localStorage.getItem(AREA_KEY) === 'lesson' ? 'lesson' : 'scenario'
  } catch {
    return 'scenario'
  }
}

/** 샘플·이전 작업·불러온 파일 — DB 밖의 작업. 소유자가 고를 때만 DB 과정의 새 스테이지로 복사 */
type WorkSource = { id: string; label: string; note: string; doc: Doc }

// (CP-012, C-47) 시나리오 탭: 원본은 DB뿐. 화면을 열면 DB 개요로 편집 문서를 새로 만들고(브라우저 데이터와 합치지 않음),
// 저장·공개·철회·이력·삭제는 공통 관리 영역(ContentPanel)으로만. 브라우저에는 저장 안 된 편집을 복구용으로만 보관합니다.
export function StudioApp() {
  // (CP-011) 시나리오 편집(scenario-v1)과 교육 단계 편집(scenario-v2) 전환
  const [area, setAreaState] = useState(readArea)
  const setArea = (a: 'scenario' | 'lesson') => {
    setAreaState(a)
    try {
      window.localStorage.setItem(AREA_KEY, a)
    } catch {
      /* 기억하지 못해도 동작은 같음 */
    }
  }
  const [h, setH] = useState<Hist>(() => ({ past: [], doc: blankDoc(), future: [] }))
  const doc = h.doc
  const [overview, setOverview] = useState<Overview | null>(null)
  const [load, setLoad] = useState<{ state: 'loading' | 'ok' | 'error'; lines?: string[] }>({ state: 'loading' })
  const [ui, setUiState] = useState<UI>(() => initialUI(null))
  const setUi = useCallback((patch: Partial<UI>) => setUiState((u) => ({ ...u, ...patch })), [])
  const [stageSel, setStageSelState] = useState<string | null>(null)
  const [removed, setRemoved] = useState<Result | null>(null)
  const setStageSel = (id: string | null) => {
    setStageSelState(id)
    if (id) setRemoved(null)
  }
  const [keep, setKeep] = useState<{ ok: boolean; at?: string }>({ ok: true })
  const [recovery, setRecovery] = useState<Record<string, RecoveryItem>>(() => loadRecovery('scenario'))
  /** 소유자가 아직 고르지 않은 복구 데이터(자동 보관이 덮어쓰지 않음) */
  const [pending, setPending] = useState<Set<string>>(() => new Set(Object.keys(loadRecovery('scenario'))))
  const mirrored = useRef(new Set<string>())
  const [modal, setModal] = useState<null | { kind: 'export' } | { kind: 'help' } | { kind: 'works'; extra?: WorkSource } | { kind: 'courses' } | { kind: 'error'; title: string; lines: string[] }>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const setDoc = useCallback((d: Doc) => setH((cur) => {
    d.meta = { ...d.meta, updatedAt: new Date().toISOString() }
    return { past: [...cur.past.slice(-80), cur.doc], doc: d, future: [] }
  }), [])
  /** DB 기준이 바뀐 뒤: 되돌리기 기록 전체에 같은 기준을 적용(되돌려도 지난 기준으로 저장하지 않게) */
  const mapHist = (fn: (d: Doc) => Doc, cur?: (d: Doc) => Doc) => setH((c) => ({ past: c.past.map(fn), doc: (cur ?? fn)(c.doc), future: c.future.map(fn) }))
  const undo = () => setH((c) => (c.past.length ? { past: c.past.slice(0, -1), doc: c.past[c.past.length - 1]!, future: [c.doc, ...c.future] } : c))
  const redo = () => setH((c) => (c.future.length ? { past: [...c.past, c.doc], doc: c.future[0]!, future: c.future.slice(1) } : c))

  // DB에서 열기(처음·다시 불러오기). 편집 문서를 DB 개요로 새로 만듦
  const openFromDb = useCallback(async () => {
    setLoad({ state: 'loading' })
    try {
      const o = await loadOverview()
      setOverview(o)
      const d = docFromOverview(o)
      setH({ past: [], doc: d, future: [] })
      setUiState((u) => ({ ...u, pid: null, eventId: null, zone: null, scrub: null, pickFrom: false }))
      setStageSel(d.stages[0]?.id ?? null)
      const rec = loadRecovery('scenario')
      setRecovery(rec)
      setPending(new Set(Object.keys(rec)))
      mirrored.current = new Set()
      setLoad({ state: 'ok' })
    } catch (e) {
      setLoad({ state: 'error', lines: errorLines(e) })
    }
  }, [])
  const loadedOnce = useRef(false)
  useEffect(() => {
    if (loadedOnce.current) return
    loadedOnce.current = true
    void openFromDb()
  }, [openFromDb])

  const unsavedMap = useMemo(() => new Map(doc.stages.map((st) => [st.id, isUnsaved(doc, st.id)])), [doc])
  const unsavedCount = [...unsavedMap.values()].filter(Boolean).length
  const keyOf = (stageId: string) => doc.stages.find((s) => s.id === stageId)?.product?.id ?? null
  const inDbKey = (key: string | null) => !!key && !!overview?.contents[key] && !!(overview.contents[key]!.draft || overview.contents[key]!.published || overview.contents[key]!.withdrawn)
  const taken = useMemo(() => takenSlots(overview), [overview])

  // 브라우저 임시 보관(복구용): 저장 안 된 스테이지만, 소유자가 아직 고르지 않은 복구 데이터는 덮어쓰지 않음
  useEffect(() => {
    if (load.state !== 'ok') return
    const id = setTimeout(() => {
      let ok = true
      const live = new Set<string>()
      for (const st of doc.stages) {
        const key = st.product?.id
        if (!key || pending.has(key)) continue
        live.add(key)
        if (unsavedMap.get(st.id)) {
          const file = buildStageFile(doc, st.id, false).file
          if (!file) continue
          ok = putRecovery('scenario', { key, body: file as unknown as Record<string, unknown>, base: { version: st.product?.baseVersion ?? null, draftHash: st.product?.fileHash ?? null }, at: new Date().toISOString(), title: st.title }) && ok
          mirrored.current.add(key)
        } else if (mirrored.current.has(key)) {
          dropRecovery('scenario', key)
          mirrored.current.delete(key)
        }
      }
      for (const key of [...mirrored.current]) if (!live.has(key)) { dropRecovery('scenario', key); mirrored.current.delete(key) }
      setKeep({ ok, at: clock() })
    }, 400)
    return () => clearTimeout(id)
  }, [doc, unsavedMap, pending, load.state])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (!unsavedCount) return
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [unsavedCount])

  const issues = useMemo(() => validateDoc(doc), [doc])
  const pid = ui.pid && doc.problems[ui.pid] ? ui.pid : null
  const p = pid ? doc.problems[pid] : null
  const plans = useMemo(() => (pid ? makePlans(doc, pid) : null), [doc, pid])
  const stageOfProblem = (id: string | null) => (id ? doc.scenarios.find((s) => s.id === doc.problems[id]?.scenarioId)?.stageId ?? null : null)
  const select = (id: string | null) => {
    setUi({ pid: id, eventId: null, zone: null, scrub: null, pickFrom: false })
    const sid = stageOfProblem(id)
    if (sid) setStageSel(sid)
  }
  const curStage = doc.stages.find((s) => s.id === (stageSel ?? stageOfProblem(pid))) ?? null

  const ctx: Ctx | null = p && plans ? {
    doc, p, ui, setUi,
    edit: (fn: (q: Problem, d: Doc) => void) => { const d = ops.clone(doc); fn(d.problems[p.id]!, d); setDoc(d) },
    renameProblem: (from, to) => { setDoc(ops.renameProblem(doc, from, to)); setUi({ pid: to }) },
    unlink: (id) => setDoc(ops.unlinkProblem(doc, id)),
    linkPrev: (id) => setDoc(ops.linkToPrevious(doc, id)),
    addContinuedAfter: (id) => { const r = ops.addContinued(doc, id); setDoc(r.doc); setUi({ pid: r.id, phase: 'B', eventId: null, zone: null }) },
    plan: plans.plan, rep: plans.rep, start: plans.start,
  } : null

  const reloadAll = () => {
    if (unsavedCount && !window.confirm(`저장되지 않은 변경이 있는 스테이지 ${unsavedCount}개가 있습니다.\nDB 내용으로 다시 열면 화면의 편집은 사라지고, 브라우저 임시 복구 데이터로만 남습니다(자동으로 적용하지 않음).`)) return
    void openFromDb()
  }
  /** 한 콘텐츠의 DB 상태가 바뀐 뒤: 개요를 다시 읽고 그 스테이지만 갱신(편집 중이면 내용은 두고 기준만) */
  const refreshKey = async (key: string, removed = false) => {
    const o = await loadOverview()
    setOverview(o)
    if (removed) {
      setH((c) => ({ past: [], doc: reloadStage(c.doc, o, key), future: [] }))
      if (curStage?.product?.id === key) { setStageSelState(null); setUi({ pid: null }) }
      return
    }
    mapHist((d) => syncStageMeta(d, o, key), (d) => (isUnsaved(d, productStageId(key)) ? syncStageMeta(d, o, key) : reloadStage(d, o, key)))
  }
  const refreshCourses = async () => {
    const o = await loadOverview()
    setOverview(o)
    mapHist((d) => withCourses(d, o))
  }

  const saveStage = async (stageId: string): Promise<Result> => {
    const st = doc.stages.find((s) => s.id === stageId)
    const key = st?.product?.id
    if (!st || !key) return { ok: false, title: '저장하지 않았습니다', lines: ['DB 과정의 스테이지가 아닙니다'] }
    const { file, errors, warnings } = buildStageFile(doc, stageId)
    if (!file) return { ok: false, title: '저장하지 않았습니다', lines: errors }
    await saveDraft(key, file, st.product?.baseVersion ?? null, st.product?.fileHash ?? null)
    const o = await loadOverview()
    setOverview(o)
    const sig = fileSig(file)
    // 저장하는 동안 더 고치지 않았으면 DB 내용 그대로 다시 열고, 더 고쳤으면 그 편집은 두고 기준만 갱신
    mapHist((d) => syncStageMeta(d, o, key), (d) => { const f = buildStageFile(d, stageId, false).file; return f && fileSig(f) === sig ? reloadStage(d, o, key) : syncStageMeta(d, o, key) })
    dropRecovery('scenario', key)
    mirrored.current.delete(key)
    return { ok: true, title: `DB 초안으로 저장했습니다 · ${key}`, lines: [...(warnings.length ? [`공개 전에 확인할 것 ${warnings.length}개(공개 때 서버가 전체 검사)`] : []), '회원 화면은 「공개」 전까지 그대로입니다'] }
  }
  const discardStage = (key: string) => {
    if (!overview || !window.confirm(`${key}의 저장되지 않은 변경을 버리고 DB 내용으로 되돌릴까요?`)) return
    setDoc(reloadStage(doc, overview, key))
  }
  /** 복구 데이터를 편집 화면에 올림(소유자가 고를 때만). DB 기준은 지금 DB 그대로 → '저장되지 않은 변경'으로 보임 */
  const applyRecovery = (it: RecoveryItem) => {
    if (!overview) return
    const body = it.body as unknown as AnyProductStage
    if (!body || (body as ScenarioStageFile).format !== 'scenario-v1' || isLessonBody(body)) return setModal({ kind: 'error', title: '복구 데이터를 적용하지 못했습니다', lines: ['시나리오 형식이 아닙니다'] })
    const e = overview.contents[it.key]
    const now = { version: e?.published?.version ?? null, draftHash: e?.draft?.hash ?? null }
    const moved = inDbKey(it.key) && (now.version !== it.base.version || now.draftHash !== it.base.draftHash)
    if (!window.confirm(`${it.title ?? it.key}의 브라우저 임시 복구 데이터를 편집 화면에 적용할까요?\n${moved ? '이 데이터를 만든 뒤 DB 내용이 바뀌었습니다. 적용 뒤 DB 내용과 비교해 저장하세요.\n' : ''}DB는 「초안 저장」 전까지 바뀌지 않습니다.`)) return
    let d = removeStage(doc, productStageId(it.key))
    const f = body as ScenarioStageFile
    if (!d.courses.some((c) => c.id === f.course)) d.courses.push({ id: f.course, name: `${f.course}(과정 정보 없음)`, defaultGrid: 9, kind: 'product', order: 900 })
    d = applyStageFile(d, f, null)
    d = sortStages(syncStageMeta(d, overview, it.key))
    setDoc(d)
    setStageSel(productStageId(it.key))
    setPending((s) => { const n = new Set(s); n.delete(it.key); return n })
    mirrored.current.add(it.key)
  }
  const discardRecovery = (key: string) => {
    if (!window.confirm(`${key}의 브라우저 임시 복구 데이터를 버릴까요? DB와 편집 화면은 그대로입니다.`)) return
    dropRecovery('scenario', key)
    setRecovery(loadRecovery('scenario'))
    setPending((s) => { const n = new Set(s); n.delete(key); return n })
  }

  const onFile = async (f: File) => {
    const parsed = parseImport(await f.text())
    if (parsed.kind === 'error') return setModal({ kind: 'error', title: `불러오기 실패: ${f.name}`, lines: [parsed.message] })
    let src: Doc
    if (parsed.kind === 'doc') src = parsed.doc
    else {
      // 제품 콘텐츠 파일: 같은 변환 경로로 열기만(DB 키를 쓰지 않음 — 복사하면 새 키)
      const contents = Object.fromEntries(parsed.stages.map((x) => [x.id, { published: null, draft: { hash: '', baseVersion: null, body: x as unknown as Record<string, unknown> } }]))
      src = docFromOverview({ source: 'db', contents: { ...(overview?.contents.registry ? { registry: overview.contents.registry } : {}), ...contents } })
    }
    setModal({ kind: 'works', extra: { id: 'file', label: `불러온 파일 · ${f.name}`, note: 'DB에 넣으려면 스테이지를 DB 과정으로 복사한 뒤 「초안 저장」', doc: src } })
  }
  const backup = () => download(`scenario-backup-${stamp()}.json`, { ...doc, exportKind: 'draft', scope: 'all' })
  const errors = issues.filter((i) => i.level === 'error').length
  const warnings = issues.length - errors
  const sc = p ? doc.scenarios.find((s) => s.id === p.scenarioId) : null
  const sequence = ui.scope === 'rally' && sc ? sc.problemIds.filter((id) => doc.problems[id]) : pid ? [pid] : []
  const startIndex = ui.scope === 'rally' && pid ? Math.max(0, sequence.indexOf(pid)) : 0
  const recoveryItems = Object.values(recovery).filter((it) => pending.has(it.key))
  const curKey = curStage?.product?.id ?? null
  const curBuilt = curStage ? buildStageFile(doc, curStage.id) : null
  const testFrom = curStage && pid ? stageProblems(doc, curStage.id).findIndex((x) => x.id === pid) + 1 : 1

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><b>SMAPSH</b><span>Scenario Editor</span></div>
        <span className="badge gray hide-sm">내부 도구</span>
        <div className="seg" data-testid="studio-area">
          <button className={area === 'scenario' ? 'on' : ''} onClick={() => setArea('scenario')}>시나리오</button>
          <button className={area === 'lesson' ? 'on' : ''} onClick={() => setArea('lesson')} data-testid="area-lesson">교육 단계</button>
        </div>
        {area === 'scenario' && <span className={`save${keep.ok ? '' : ' bad'}`} data-testid="save-status" title="저장되지 않은 편집을 창을 닫아도 잃지 않게 이 브라우저에 보관합니다. DB 저장이 아닙니다.">{keep.ok ? <>브라우저 임시 보관(복구용){keep.at ? <span className="hide-sm"> {keep.at}</span> : null}</> : '브라우저 임시 보관 실패 — JSON 백업을 내려받으세요'}</span>}
        {area === 'scenario' && !keep.ok && <button className="primary small" onClick={backup}><Download size={14} />JSON 백업 내려받기</button>}
        <span className="spacer" />
        {area === 'scenario' && <>
          <button className="icon ghost" onClick={undo} disabled={!h.past.length} title="되돌리기 (Ctrl/⌘+Z)" aria-label="되돌리기"><Undo2 size={16} /></button>
          <button className="icon ghost" onClick={redo} disabled={!h.future.length} title="다시 (Ctrl/⌘+Shift+Z)" aria-label="다시"><Redo2 size={16} /></button>
          <span className="vsep" />
          <button className="soft" onClick={reloadAll} title="DB 내용으로 다시 엽니다" data-testid="product-sync"><RefreshCw size={15} />DB에서<span className="hide-sm"> 다시 불러오기</span></button>
          <button onClick={() => setModal({ kind: 'works' })} title="검증용 샘플·이전 브라우저 작업을 DB 과정으로 복사" data-testid="open-works"><FolderInput size={15} />샘플·이전 작업</button>
          <button onClick={() => fileRef.current?.click()}><Upload size={15} /><span className="hide-sm">JSON </span>불러오기</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden data-testid="file-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = '' }} />
          <button onClick={() => setModal({ kind: 'export' })}><FileDown size={15} />내보내기</button>
          <button className="ghost" onClick={backup} title="편집 화면 전체를 JSON 파일로 백업" aria-label="백업"><Save size={15} /><span className="hide-sm">백업</span></button>
          <span className="counts" title="전체 검증: 오류 · 경고">{errors ? <span className="badge e">오류 {errors}</span> : <span className="badge ok">오류 0</span>}<span className="badge w">경고 {warnings}</span></span>
          <button className="icon ghost" onClick={() => setModal({ kind: 'help' })} title="도움말" aria-label="도움말"><CircleHelp size={17} /></button>
          <span className="vsep" />
          <button className={ui.mode === 'edit' ? 'on' : ''} onClick={() => setUi({ mode: 'edit' })}><PencilLine size={15} />편집</button>
          <button className="primary" onClick={() => setUi({ mode: 'play' })} disabled={!p} data-testid="mode-play"><Play size={15} />미리보기</button>
        </>}
      </header>
      {area === 'lesson' && <LessonStudio />}
      {area === 'scenario' && <div className={`workspace${ui.mode === 'play' ? ' play' : ''}`}>
        <section className="panel">
          <div className="panel-head"><h2>시나리오 관리</h2><button className="small ghost" onClick={() => setModal({ kind: 'courses' })} data-testid="open-courses"><Settings2 size={13} />과정 관리</button></div>
          <div className="panel-body stack">
            {load.state === 'loading' && <div className="muted" role="status">DB 콘텐츠를 불러오는 중…</div>}
            {load.state === 'error' && <div className="notice bad" role="alert"><b>DB 콘텐츠를 불러오지 못했습니다</b>{load.lines?.map((l, i) => <div key={i}>{l}</div>)}<button className="small" onClick={() => void openFromDb()}>다시 시도</button></div>}
            <RecoveryList items={recoveryItems} inDb={inDbKey} onApply={applyRecovery} onDrop={(it) => discardRecovery(it.key)} />
            {load.state === 'ok' && !doc.courses.length && <div className="empty" data-testid="empty-db">DB에 콘텐츠가 없습니다. 「과정 관리」에서 과정을 만들고 「+ 스테이지」로 시작하세요. 검증용 샘플은 「샘플·이전 작업」에서 복사할 수 있습니다.</div>}
            <Tree doc={doc} pid={pid} issues={issues} setDoc={(d) => setDoc(d)} select={select} stageSel={curStage?.id ?? null} selectStage={setStageSel} inDb={(sid) => inDbKey(keyOf(sid))} unsaved={(sid) => !!unsavedMap.get(sid)} taken={taken} />
          </div>
          <div className="panel-foot stack">
            {curStage && curKey && (
              <ContentPanel key={curKey} contentKey={curKey} title={curStage.title} entry={overview?.contents[curKey]} unsaved={!!unsavedMap.get(curStage.id)} recovery={pending.has(curKey) && !!recovery[curKey]}
                warnings={[...(curBuilt?.errors ?? []), ...(curBuilt?.warnings ?? [])]} testFrom={Math.max(1, testFrom)}
                onSave={() => saveStage(curStage.id)} onDiscard={() => discardStage(curKey)}
                onApplyRecovery={recovery[curKey] ? () => applyRecovery(recovery[curKey]!) : undefined} onDropRecovery={() => discardRecovery(curKey)}
                refresh={(removed) => refreshKey(curKey, removed)}
                onDropLocal={() => { setDoc(removeStage(doc, curStage.id)); setStageSelState(null); setUi({ pid: null }) }} onRemoved={setRemoved} />
            )}
            {!curStage && <RemovedNote result={removed} onClose={() => setRemoved(null)} />}
            {pid && doc.problems[pid] && <ProblemActions doc={doc} pid={pid} setDoc={(d) => setDoc(d)} select={select} />}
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
      {modal?.kind === 'export' && <ExportModal doc={doc} pid={pid} close={() => setModal(null)} />}
      {modal?.kind === 'help' && <HelpModal close={() => setModal(null)} />}
      {modal?.kind === 'courses' && <CourseManager overview={overview} refresh={refreshCourses} onClose={() => setModal(null)} />}
      {modal?.kind === 'error' && <Modal title={modal.title} onClose={() => setModal(null)} actions={<button onClick={() => setModal(null)}>닫기</button>}><div className="note bad">{modal.lines.map((l, i) => <div key={i}>{l}</div>)}</div></Modal>}
      {modal?.kind === 'works' && (
        <WorksModal doc={doc} extra={modal.extra} inDb={inDbKey} close={() => setModal(null)}
          onCopy={(src, stageId, courseId) => {
            const r = copyStageTo(doc, src, stageId, courseId, taken)
            if (!r.stageId) return
            setDoc(sortStages(r.doc))
            setStageSel(r.stageId)
            setModal(null)
          }} />
      )}
    </div>
  )
}

/** 샘플·이전 브라우저 작업·불러온 파일 → DB 과정의 새 스테이지로 복사(명시적). 이전 작업은 지우지 않음 */
function WorksModal({ doc, extra, inDb, close, onCopy }: { doc: Doc; extra?: WorkSource; inDb: (key: string | null) => boolean; close: () => void; onCopy: (src: Doc, stageId: string, courseId: string) => void }) {
  const courses = doc.courses.filter((c) => c.kind === 'product')
  const [target, setTarget] = useState(courses[0]?.id ?? '')
  const sources = useMemo<WorkSource[]>(() => {
    const out: WorkSource[] = []
    if (extra) out.push(extra)
    const legacy = loadLocal()
    if (legacy) {
      // 이전 편집기 저장소: DB에 없는 스테이지, 또는 DB에 있지만 그때 저장하지 않은 변경이 남은 스테이지
      const keepIds = new Set(legacy.stages.filter((st) => !st.product || !inDb(st.product.id) || isUnsaved(legacy, st.id)).map((st) => st.id))
      const d: Doc = { ...legacy, stages: legacy.stages.filter((st) => keepIds.has(st.id) && legacy.scenarios.some((s) => s.stageId === st.id)) }
      if (d.stages.length) out.push({ id: 'legacy', label: '이전 브라우저 작업(이 브라우저에만 있음)', note: 'DB에 없거나 DB와 다른 스테이지입니다. 지우지 않고 그대로 둡니다.', doc: d })
    }
    out.push({ id: 'sample', label: '검증용 샘플', note: '제품과 별개인 예시입니다. 복사해야 DB 과정에 들어갑니다.', doc: sampleDoc() })
    return out
  }, [extra, inDb])
  return (
    <Modal title="샘플·이전 작업 → DB 과정으로 복사" onClose={close} actions={<button onClick={close}>닫기</button>}>
      <div className="row" style={{ gap: 6 }}>
        <span className="muted">복사할 과정</span>
        <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="복사할 과정" data-testid="works-course">
          {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {!courses.length && <span className="note warn">DB 과정이 없습니다 — 「과정 관리」에서 먼저 만드세요</span>}
      </div>
      <div className="muted">복사하면 새 스테이지(DB에 없음)로 열립니다. 「초안 저장」을 눌러야 DB에 생깁니다.</div>
      {sources.map((src) => (
        <div key={src.id} className="stack" data-testid={`works-${src.id}`}>
          <b>{src.label}</b>
          <span className="faint">{src.note}</span>
          {src.doc.stages.map((st) => {
            const n = src.doc.scenarios.filter((s) => s.stageId === st.id).reduce((m, s) => m + s.problemIds.length, 0)
            return (
              <div key={st.id} className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span style={{ flex: 1, minWidth: 140 }}>{st.title} <span className="muted">문제 {n}{st.product ? ` · ${st.product.id}${inDb(st.product.id) ? '(DB와 다름)' : '(DB에 없음)'}` : ''}</span></span>
                <button className="small" disabled={!target} onClick={() => onCopy(src.doc, st.id, target)} data-testid="works-copy">DB 과정으로 복사</button>
                <button className="small ghost" onClick={() => { const r = exportScope(src.doc, { kind: 'stage', id: st.id }, 'draft'); if (r.data) download(`${(st.product?.id ?? st.id).replace(/[^\w-]+/g, '_')}-${stamp()}.json`, r.data) }}><Download size={13} />JSON 내려받기</button>
              </div>
            )
          })}
        </div>
      ))}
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
        <li><b>저장·공개</b>: 왼쪽 아래 관리 영역에서 「초안 저장」(DB 초안) → 「실제 게임에서 테스트」 → 「공개」(이 스테이지만).</li>
      </ol>
      <div className="muted">Esc: 선택 해제 · Ctrl/⌘+Z: 되돌리기 · 원본은 DB뿐 — 브라우저에는 저장 안 된 편집만 복구용으로 보관</div>
    </Modal>
  )
}
