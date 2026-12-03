import { Play, Plus, RefreshCw, Settings2, SkipForward } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { TutorialStage } from '../../tutorial/api'
import { LessonGame } from '../../tutorial/lesson/LessonGame'
import { questionSteps } from '../../tutorial/lesson/scene'
import { presetShot, TECHNIQUES } from '../../tutorial/lesson/shots'
import type { LessonStage, PlayerId, QType, Step, StepKind, View } from '../../tutorial/lesson/types'
import { QTYPE_LABEL, STEP_LABEL, TECHNIQUE_LABEL } from '../../tutorial/lesson/types'
import { ContentPanel, RemovedNote, type Result } from '../content/ContentPanel'
import { CourseManager } from '../content/CourseManager'
import { RecoveryList } from '../content/RecoveryList'
import { coursesOf, currentBody, errorLines, loadOverview, saveDraft, type Entry, type Overview } from '../content/api'
import { dropRecovery, loadRecovery, putRecovery, type RecoveryItem } from '../content/recovery'
import { STATUS_LABEL, STATUS_TONE, sameBody, statusKeys } from '../content/status'
import { Section } from '../editor/ui'
import { ActionsEditor, CheckpointsEditor, ChoicesEditor, Field, HighlightsEditor, NumIn, RowTools, Sel, ShotEditor, Text } from './fields'
import { clone, move, newQuestion, newStage, newStep, row, stepsBefore } from './model'

// (CP-011, FR-027·AC-209) Studio 교육 단계 편집기 — scenario-v2 스테이지를 JSON 없이 폼으로 만들고 고침.
//  - 단계 추가·복제·삭제·순서, 단계 종류별·문제 유형별 필요한 항목만, 기술·대형·강조 프리셋, 시점 선택
//  - 오른쪽 미리보기 = 실제 게임 부품(LessonGame) 그대로(같은 엔진·같은 판정 규칙, 기록 없음): 이 단계부터·처음부터
// (CP-012, C-47) 원본은 DB뿐: 목록은 DB 개요로만 만들고(브라우저 데이터를 자동 적용하지 않음), 저장·공개·철회·이력·삭제는
//  시나리오 탭과 같은 관리 영역(ContentPanel, 왼쪽 패널 아래). 브라우저에는 저장 안 된 편집만 복구용으로 보관
/** saved = 마지막으로 DB에서 읽거나 저장한 본문(없으면 DB에 없는 새 스테이지). base·draftHash = 그때의 DB 기준(동시 수정 감지) */
type Row = { stage: LessonStage; saved: LessonStage | null; base: number | null; draftHash: string | null }
const KINDS: StepKind[] = ['explain', 'demo', 'compare', 'question', 'action', 'summary']
const VIEWS: [View, string][] = [['stadium', '경기장'], ['side', '옆에서'], ['both', '위+옆'], ['none', '코트 없음']]
const QTYPES = Object.keys(QTYPE_LABEL) as QType[]
const isLesson = (b: unknown): b is LessonStage => (b as { format?: string } | null)?.format === 'scenario-v2'
const rowFrom = (e: Entry): Row | null => {
  const body = currentBody(e)
  return isLesson(body) ? { stage: clone(body), saved: clone(body), base: e.published?.version ?? null, draftHash: e.draft?.hash ?? null } : null
}
const unsavedOf = (r: Row | undefined) => !!r && (!r.saved || !sameBody(r.stage, r.saved))

export function LessonStudio() {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [rows, setRows] = useState<Record<string, Row>>({})
  const [sid, setSid] = useState<string | null>(null)
  const [si, setSi] = useState(0)
  const [loadErr, setLoadErr] = useState<string[] | null>(null)
  const [preview, setPreview] = useState({ from: 1, key: 0 })
  const [creating, setCreating] = useState(false)
  const [removed, setRemoved] = useState<Result | null>(null)
  const [courses, setCourses] = useState(false)
  const [recovery, setRecovery] = useState<Record<string, RecoveryItem>>(() => loadRecovery('lesson'))
  /** 소유자가 아직 고르지 않은 복구 데이터(자동 보관이 덮어쓰지 않음) */
  const [pending, setPending] = useState<Set<string>>(() => new Set(Object.keys(loadRecovery('lesson'))))
  const mirrored = useRef(new Set<string>())

  const unsavedKeys = Object.entries(rows).filter(([, r]) => unsavedOf(r)).map(([k]) => k)
  const load = useCallback(async (ask = false) => {
    if (ask && unsavedKeys.length && !window.confirm(`저장되지 않은 변경이 있는 교육 스테이지 ${unsavedKeys.length}개가 있습니다.\nDB 내용으로 다시 열면 화면의 편집은 사라지고, 브라우저 임시 복구 데이터로만 남습니다(자동으로 적용하지 않음).`)) return
    try {
      const o = await loadOverview()
      setOverview(o)
      const next: Record<string, Row> = {}
      for (const [k, e] of Object.entries(o.contents)) {
        const r = k === 'registry' ? null : rowFrom(e)
        if (r) next[k] = r
      }
      setRows(next)
      setSid((cur) => (cur && next[cur] ? cur : Object.keys(next)[0] ?? null))
      const rec = loadRecovery('lesson')
      setRecovery(rec)
      setPending(new Set(Object.keys(rec)))
      mirrored.current = new Set()
      setLoadErr(null)
    } catch (e) {
      setLoadErr(errorLines(e))
    }
  }, [unsavedKeys.length])
  const loaded = useRef(false)
  useEffect(() => {
    if (loaded.current) return
    loaded.current = true
    void load()
  }, [load])

  // 브라우저 임시 보관(복구용): 저장 안 된 스테이지만, 소유자가 아직 고르지 않은 복구 데이터는 덮어쓰지 않음
  useEffect(() => {
    const id = setTimeout(() => {
      const live = new Set<string>()
      for (const [k, r] of Object.entries(rows)) {
        if (pending.has(k)) continue
        live.add(k)
        if (unsavedOf(r)) {
          putRecovery('lesson', { key: k, body: r.stage as unknown as Record<string, unknown>, base: { version: r.base, draftHash: r.draftHash }, at: new Date().toISOString(), title: r.stage.title })
          mirrored.current.add(k)
        } else if (mirrored.current.has(k)) {
          dropRecovery('lesson', k)
          mirrored.current.delete(k)
        }
      }
      for (const k of [...mirrored.current]) if (!live.has(k)) { dropRecovery('lesson', k); mirrored.current.delete(k) }
    }, 400)
    return () => clearTimeout(id)
  }, [rows, pending])

  const row0 = sid ? rows[sid] : undefined
  const stage = row0?.stage
  const step = stage?.steps[Math.min(si, (stage?.steps.length ?? 1) - 1)]
  const courseRows = coursesOf(overview)
  const course = courseRows.find((c) => c.id === stage?.course)
  /** DB의 모든 스테이지(두 탭) + 화면의 새 스테이지 — 새 ID 버전 계산용 */
  const taken = useMemo(() => {
    const out = new Map<string, { id: string; course: string; no: number }>()
    for (const [k, e] of Object.entries(overview?.contents ?? {})) {
      const b = k === 'registry' ? null : (currentBody(e) as { course?: unknown; no?: unknown } | null)
      if (b && typeof b.course === 'string' && typeof b.no === 'number') out.set(k, { id: k, course: b.course, no: b.no })
    }
    for (const [k, r] of Object.entries(rows)) out.set(k, { id: k, course: r.stage.course, no: r.stage.no })
    return [...out.values()]
  }, [overview, rows])

  const edit = (fn: (s: LessonStage) => void) => {
    if (!sid || !row0) return
    const s = clone(row0.stage)
    fn(s)
    setRows((r) => ({ ...r, [sid]: { ...row0, stage: s } }))
  }
  const editStep = (fn: (st: Step, s: LessonStage) => void) => edit((s) => fn(s.steps[si]!, s))

  /** 한 콘텐츠의 DB 상태가 바뀐 뒤: 개요를 다시 읽고 그 스테이지만 갱신(편집 중이면 내용은 두고 기준만) */
  const refreshKey = async (key: string, removed = false) => {
    const o = await loadOverview()
    setOverview(o)
    const e = o.contents[key]
    const fresh = e ? rowFrom(e) : null
    setRows((cur) => {
      const n = { ...cur }
      const r = n[key]
      if (!fresh) {
        if (removed || (r && r.saved)) delete n[key]
        else if (r) n[key] = { ...r, saved: null, base: null, draftHash: null }
      } else if (r && unsavedOf(r) && !removed) n[key] = { ...r, saved: fresh.saved, base: fresh.base, draftHash: fresh.draftHash }
      else n[key] = fresh
      return n
    })
    if (removed && !fresh) setSid(null)
  }
  const save = async (): Promise<Result> => {
    if (!row0 || !stage) return { ok: false, title: '저장하지 않았습니다', lines: ['교육 스테이지를 고르세요'] }
    const sent = clone(stage)
    await saveDraft(stage.id, sent, row0.base, row0.draftHash)
    const o = await loadOverview()
    setOverview(o)
    const fresh = o.contents[stage.id] ? rowFrom(o.contents[stage.id]!) : null
    setRows((cur) => {
      const r = cur[stage.id]
      if (!r || !fresh) return cur
      // 저장하는 동안 더 고쳤으면 그 편집은 두고 기준만 갱신
      return { ...cur, [stage.id]: sameBody(r.stage, sent) ? fresh : { ...r, saved: fresh.saved, base: fresh.base, draftHash: fresh.draftHash } }
    })
    dropRecovery('lesson', stage.id)
    mirrored.current.delete(stage.id)
    return { ok: true, title: `DB 초안으로 저장했습니다 · ${stage.id}`, lines: [`문제 ${questionSteps(stage).length}개 · 단계 ${stage.steps.length}개`, '회원 화면은 「공개」 전까지 그대로입니다'] }
  }
  const discard = () => {
    if (!sid || !row0?.saved || !window.confirm(`${sid}의 저장되지 않은 변경을 버리고 DB 내용으로 되돌릴까요?`)) return
    setRows((r) => ({ ...r, [sid]: { ...row0, stage: clone(row0.saved!) } }))
  }
  /** 복구 데이터를 편집 화면에 올림(소유자가 고를 때만). DB 기준은 지금 DB 그대로 → '저장되지 않은 변경'으로 보임 */
  const applyRecovery = (it: RecoveryItem) => {
    if (!isLesson(it.body)) return window.alert('교육 단계 형식이 아닙니다')
    const e = overview?.contents[it.key]
    const dbRow = e ? rowFrom(e) : null
    const moved = !!dbRow && (dbRow.base !== it.base.version || dbRow.draftHash !== it.base.draftHash) && (it.base.version !== null || it.base.draftHash !== null)
    if (!window.confirm(`${it.title ?? it.key}의 브라우저 임시 복구 데이터를 편집 화면에 적용할까요?\n${moved ? '이 데이터를 만든 뒤 DB 내용이 바뀌었습니다. 적용 뒤 DB 내용과 비교해 저장하세요.\n' : ''}DB는 「초안 저장」 전까지 바뀌지 않습니다.`)) return
    const body = clone(it.body as unknown as LessonStage)
    setRows((r) => ({ ...r, [it.key]: dbRow ? { ...dbRow, stage: body } : { stage: body, saved: null, base: null, draftHash: null } }))
    setSid(it.key)
    setSi(0)
    setPending((s) => { const n = new Set(s); n.delete(it.key); return n })
    mirrored.current.add(it.key)
  }
  const discardRecovery = (key: string) => {
    if (!window.confirm(`${key}의 브라우저 임시 복구 데이터를 버릴까요? DB와 편집 화면은 그대로입니다.`)) return
    dropRecovery('lesson', key)
    setRecovery(loadRecovery('lesson'))
    setPending((s) => { const n = new Set(s); n.delete(key); return n })
  }
  const inDb = (key: string) => { const e = overview?.contents[key]; return !!(e && (e.draft || e.published || e.withdrawn)) }

  const meta: TutorialStage | null = stage
    ? { id: stage.id, course: stage.course, courseName: course?.name ?? stage.course, no: stage.no, version: stage.version, title: stage.title, minutes: stage.minutes, thumbnail: null, guided: false, grid: { id: 'grid-2x3', cols: 2, rows: 3 }, passRule: { numerator: 7, denominator: 10 }, situations: [], format: 'scenario-v2' }
    : null
  const play = (from: number) => setPreview((p) => ({ from, key: p.key + 1 }))
  const recoveryItems = Object.values(recovery).filter((it) => pending.has(it.key))

  return (
    <div className="workspace" data-testid="lesson-studio">
      <section className="panel">
        <div className="panel-head">
          <h2 title="단계형 교육 스테이지(scenario-v2)">교육 스테이지</h2>
          <span className="row" style={{ gap: 4 }}>
            <button className="small ghost" onClick={() => setCourses(true)} data-testid="open-courses"><Settings2 size={13} />과정 관리</button>
            <button className="icon ghost small" onClick={() => void load(true)} aria-label="DB에서 다시 불러오기" title="DB에서 다시 불러오기"><RefreshCw size={14} /></button>
          </span>
        </div>
        <div className="panel-body stack">
          {loadErr && <div className="notice bad" role="alert"><b>DB 콘텐츠를 불러오지 못했습니다</b>{loadErr.map((l, i) => <div key={i}>{l}</div>)}<button className="small" onClick={() => void load()}>다시 시도</button></div>}
          <RecoveryList items={recoveryItems} inDb={inDb} onApply={applyRecovery} onDrop={(it) => discardRecovery(it.key)} />
          {overview && !Object.keys(rows).length && <div className="empty" data-testid="lesson-empty">DB에 교육 스테이지가 없습니다. 「새 교육 스테이지」로 시작하세요.</div>}
          {Object.entries(rows).map(([k, r]) => {
            const keys = statusKeys({ entry: overview?.contents[k], unsaved: unsavedOf(r), recovery: pending.has(k) && !!recovery[k] })
            const main = keys[0]!
            return (
              <button key={k} className={k === sid ? 'on' : 'ghost'} style={{ justifyContent: 'flex-start', height: 'auto', padding: '6px 8px' }} onClick={() => { setSid(k); setSi(0); setRemoved(null); play(1) }} data-testid={`lesson-${k}`}>
                <span style={{ display: 'grid', textAlign: 'left', flex: 1 }}><b>{r.stage.title}</b><span className="muted">{k}</span></span>
                <span className={`badge ${STATUS_TONE[main]}`} data-status-key={main}>{STATUS_LABEL[main]}</span>
              </button>
            )
          })}
          {!creating ? (
            <button className="soft small" onClick={() => setCreating(true)} data-testid="lesson-new" disabled={!courseRows.length} title={courseRows.length ? '' : '「과정 관리」에서 과정을 먼저 만드세요'}><Plus size={13} />새 교육 스테이지</button>
          ) : (
            <NewStage courses={courseRows} taken={taken} onCancel={() => setCreating(false)} onCreate={(st) => { setRows((r) => ({ ...r, [st.id]: { stage: st, saved: null, base: null, draftHash: null } })); setSid(st.id); setSi(0); setCreating(false) }} />
          )}
          {stage && (
            <>
              <hr style={{ border: 0, borderTop: '1px solid var(--border-soft)', width: '100%' }} />
              <span style={row}><b>단계 {stage.steps.length}개</b><span className="muted">문제 {questionSteps(stage).length}개</span>
                <select aria-label="단계 추가" value="" data-testid="add-step" onChange={(e) => { const k = e.target.value as StepKind; if (!k) return; edit((s) => s.steps.splice(si + 1, 0, newStep(k))); setSi(si + 1) }}>
                  <option value="">+ 단계 추가</option>
                  {KINDS.map((k) => <option key={k} value={k}>{STEP_LABEL[k]}</option>)}
                </select>
              </span>
              <ol className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }} data-testid="step-list">
                {stage.steps.map((s, i) => (
                  <li key={s.id} style={{ ...row, flexWrap: 'nowrap', padding: '4px 6px', borderRadius: 8, background: i === si ? 'var(--mint-soft)' : undefined }}>
                    <button className="ghost small" style={{ flex: 1, justifyContent: 'flex-start', minWidth: 0, overflow: 'hidden' }} onClick={() => setSi(i)} data-step={s.id} title={`${i + 1}. ${s.title}`}>
                      <span className="badge gray">{i + 1}</span> <span className={`badge ${s.kind === 'question' ? 'mint' : 'gray'}`}>{s.kind === 'question' && s.q ? QTYPE_LABEL[s.q.qtype] : STEP_LABEL[s.kind]}</span> <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.title}</span>
                    </button>
                    <RowTools i={i} n={stage.steps.length} onMove={(d) => { edit((x) => void (x.steps = move(x.steps, i, d))); setSi(i + d) }} onDup={() => { edit((x) => x.steps.splice(i + 1, 0, { ...clone(s), id: `${s.id}-copy${Date.now().toString(36).slice(-3)}` })); setSi(i + 1) }} onDel={() => { if (window.confirm(`'${s.title}' 단계를 지울까요?`)) { edit((x) => x.steps.splice(i, 1)); setSi(Math.max(0, i - 1)) } }} />
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
        {stage && sid && (
          <div className="panel-foot stack">
            <ContentPanel key={sid} contentKey={sid} title={stage.title} entry={overview?.contents[sid]} unsaved={unsavedOf(row0)} recovery={pending.has(sid) && !!recovery[sid]}
              warnings={questionSteps(stage).length ? [] : ['문제 단계가 없습니다(공개하려면 최소 1개)']} testFrom={si + 1}
              onSave={save} onDiscard={discard}
              onApplyRecovery={recovery[sid] ? () => applyRecovery(recovery[sid]!) : undefined} onDropRecovery={() => discardRecovery(sid)}
              refresh={(removed) => refreshKey(sid, removed)}
              onDropLocal={() => { setRows((r) => { const n = { ...r }; delete n[sid]; return n }); setSid(null) }} onRemoved={setRemoved} />
          </div>
        )}
        {!stage && removed && <div className="panel-foot stack"><RemovedNote result={removed} onClose={() => setRemoved(null)} /></div>}
      </section>

      <section className="panel">
        {!stage || !step ? (
          <div className="empty">{stage ? '단계가 없습니다. 왼쪽 「+ 단계 추가」로 시작하세요.' : '왼쪽에서 교육 스테이지를 고르거나 새로 만드세요.'}</div>
        ) : (
          <>
            <div className="panel-head"><h2>{si + 1}. {step.title}</h2><span className="sub">{STEP_LABEL[step.kind]} · {stage.id}</span></div>
            <div className="panel-body" data-testid="step-editor">
              <Section title="스테이지">
                <span style={row}>
                  <Field label="제목"><Text value={stage.title} onChange={(v) => edit((s) => void (s.title = v))} /></Field>
                  <Field label="예상 시간(분)"><NumIn value={stage.minutes} onChange={(v) => edit((s) => void (s.minutes = v))} step={1} min={1} /></Field>
                </span>
              </Section>
              <StepEditor step={step} steps={stage.steps} index={si} edit={editStep} />
            </div>
          </>
        )}
      </section>

      <section className="panel">
        <div className="panel-head"><h2>미리보기(실제 게임)</h2></div>
        <div className="panel-body stack">
          <span style={row}>
            <button className="primary small" disabled={!stage || !stage.steps.length} onClick={() => play(si + 1)} data-testid="play-here"><SkipForward size={13} />이 단계부터</button>
            <button className="small" disabled={!stage || !stage.steps.length} onClick={() => play(1)}><Play size={13} />처음부터</button>
          </span>
          <PreviewSlot>{stage && meta && stage.steps.length > 0 && <LessonGame key={`${stage.id}-${preview.key}`} embedded stage={meta} lesson={stage} source={{ kind: 'test', full: stage, from: preview.from }} onRestart={() => play(1)} />}</PreviewSlot>
        </div>
      </section>
      {courses && <CourseManager overview={overview} refresh={async () => { const o = await loadOverview(); setOverview(o) }} onClose={() => setCourses(false)} />}
    </div>
  )
}

/** 미리보기 자리: Studio 스타일 범위(.studio-root) 밖에 그려 게임 화면 스타일을 그대로(포털, 같은 라우터 문맥) */
function PreviewSlot({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const m = () => { const r = el.getBoundingClientRect(); setRect({ left: r.left, top: r.top, width: r.width, height: r.height }) }
    m()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(m) : null
    ro?.observe(el)
    window.addEventListener('resize', m)
    window.addEventListener('scroll', m, true)
    return () => { ro?.disconnect(); window.removeEventListener('resize', m); window.removeEventListener('scroll', m, true) }
  }, [])
  return (
    <div ref={ref} style={{ height: 'min(760px, calc(100vh - 230px))', minHeight: 520, borderRadius: 12, background: 'var(--surface)' }} data-testid="lesson-preview-slot">
      {rect && createPortal(
        <div data-testid="lesson-preview" style={{ position: 'fixed', left: rect.left, top: rect.top, width: rect.width, height: rect.height, overflow: 'hidden', borderRadius: 12, zIndex: 5 }}>{children}</div>,
        document.body,
      )}
    </div>
  )
}

function NewStage({ courses, taken, onCreate, onCancel }: { courses: { id: string; name: string }[]; taken: { id: string; course: string; no: number }[]; onCreate: (s: LessonStage) => void; onCancel: () => void }) {
  const [course, setCourse] = useState(courses[0]?.id ?? 'intro')
  const [no, setNo] = useState(1)
  const [title, setTitle] = useState('새 교육 스테이지')
  const version = useMemo(() => {
    const vs = taken.filter((t) => t.course === course && t.no === no).map((t) => Number(/-v(\d+)$/.exec(t.id)?.[1] ?? 1))
    return vs.length ? Math.max(...vs) + 1 : 1
  }, [taken, course, no])
  return (
    <div className="stack" style={{ border: '1px solid var(--border-soft)', borderRadius: 8, padding: 8 }}>
      <Field label="과정"><Sel value={course} options={courses.map((c) => [c.id, c.name] as [string, string])} onChange={setCourse} /></Field>
      <Field label="순번" hint={`새 ID: ${course}-${no}-v${version}(같은 과정·순번이 있으면 공개 때 그 자리를 교체)`}><NumIn value={no} onChange={setNo} step={1} min={1} /></Field>
      <Field label="제목"><Text value={title} onChange={setTitle} /></Field>
      <span style={row}><button className="primary small" onClick={() => onCreate(newStage(course, no, title, version))}>만들기</button><button className="small ghost" onClick={onCancel}>취소</button></span>
    </div>
  )
}

function StepEditor({ step, steps, index, edit }: { step: Step; steps: Step[]; index: number; edit: (fn: (st: Step) => void) => void }) {
  const q = step.q
  const reviewOpts: [string, string][] = [['', '없음'], ...stepsBefore(steps, index).map((s) => [s.id, `${steps.indexOf(s) + 1}. ${s.title}`] as [string, string])]
  return (
    <>
      <Section title="단계">
        <span style={row}>
          <Field label="제목"><Text value={step.title} onChange={(v) => edit((s) => void (s.title = v))} testid="step-title" /></Field>
          <Field label="단계 ID"><Text value={step.id} onChange={(v) => edit((s) => void (s.id = v.trim()))} /></Field>
        </span>
        <span style={row}>
          <span className="muted">기본 시점</span>
          <Sel value={step.view} options={VIEWS} onChange={(v) => edit((s) => void (s.view = v))} label="기본 시점" testid="step-view" />
          {step.kind === 'demo' && VIEWS.filter(([v]) => v !== 'none').map(([v, l]) => (
            <label key={v} className="inline"><input type="checkbox" checked={!!step.views?.includes(v)} onChange={(e) => edit((s) => void (s.views = e.target.checked ? [...(s.views ?? []), v] : (s.views ?? []).filter((x) => x !== v)))} /> {l}</label>
          ))}
        </span>
        <span style={row}>
          <label className="inline"><input type="checkbox" checked={step.showPath ?? step.kind === 'demo'} onChange={(e) => edit((s) => void (s.showPath = e.target.checked))} /> 궤적선 표시</label>
          {step.kind === 'demo' && <label className="inline"><input type="checkbox" checked={!!step.loop} onChange={(e) => edit((s) => void (s.loop = e.target.checked))} /> 반복 재생</label>}
          <label className="inline"><input type="checkbox" checked={!!step.scoreboard} onChange={(e) => edit((s) => void (s.scoreboard = e.target.checked))} /> 점수판</label>
        </span>
      </Section>
      <Section title={step.kind === 'question' ? '문제 전 재생(자동 이동·자동 타격 뒤 멈추고 질문)' : '재생할 동작'}>
        <ActionsEditor value={step.actions} onChange={(a) => edit((s) => void (s.actions = a))} />
      </Section>
      <Section title="코트 강조" open={step.highlights.length > 0}>
        <HighlightsEditor value={step.highlights} onChange={(h) => edit((s) => void (s.highlights = h))} />
      </Section>
      {step.kind === 'explain' && (
        <Section title="설명 내용">
          <Field label="머리말"><Text value={step.kicker} onChange={(v) => edit((s) => void (s.kicker = v))} /></Field>
          <Field label="본문"><Text area value={step.body} onChange={(v) => edit((s) => void (s.body = v))} /></Field>
          <PointsEditor value={step.points ?? []} onChange={(p) => edit((s) => void (s.points = p))} />
          <span style={row}><label className="inline"><input type="checkbox" checked={!!step.figure} onChange={(e) => edit((s) => void (s.figure = e.target.checked ? presetShot('drop') : null))} /> 옆 시점 그림</label></span>
          {step.figure && <ShotEditor value={step.figure} onChange={(f) => edit((s) => void (s.figure = f))} />}
        </Section>
      )}
      {step.kind === 'demo' && (
        <Section title="시연 캡션"><Text value={step.caption} onChange={(v) => edit((s) => void (s.caption = v))} placeholder="기술 이름·특징 한 줄" /></Section>
      )}
      {step.kind === 'compare' && step.compare && (
        <Section title="비교 항목">
          <span style={row}><Sel value={step.compare.mode} options={[['overlay', '겹쳐 동시에'], ['sequence', '차례로']]} onChange={(m) => edit((s) => void (s.compare!.mode = m))} label="비교 방식" />
            <select aria-label="비교 항목 추가" value="" onChange={(e) => { const t = e.target.value; if (t) edit((s) => void s.compare!.items.push(t === 'formation' ? { label: '대형', formation: { me: { x: 0.5, y: 0.62 }, partner: { x: 0.5, y: 0.86 } } } : { label: TECHNIQUE_LABEL[t as (typeof TECHNIQUES)[number]], shot: presetShot(t as (typeof TECHNIQUES)[number]) })) }}>
              <option value="">+ 항목 추가</option>
              {TECHNIQUES.map((t) => <option key={t} value={t}>{TECHNIQUE_LABEL[t]}</option>)}
              <option value="formation">대형</option>
            </select>
          </span>
          {step.compare.items.map((it, i) => (
            <div key={i} className="stack">
              <span style={row}><Text value={it.label} onChange={(v) => edit((s) => void (s.compare!.items[i]!.label = v))} /><RowTools i={i} n={step.compare!.items.length} onMove={(d) => edit((s) => void (s.compare!.items = move(s.compare!.items, i, d)))} onDel={() => edit((s) => void s.compare!.items.splice(i, 1))} /></span>
              {it.shot && <ShotEditor value={it.shot} onChange={(sh) => edit((s) => void (s.compare!.items[i]!.shot = sh))} />}
            </div>
          ))}
        </Section>
      )}
      {step.kind === 'summary' && (
        <Section title="학습 정리">
          {(step.summary ?? []).map((it, i) => (
            <div key={i} className="stack">
              <span style={row}><Text value={it.title} onChange={(v) => edit((s) => void (s.summary![i]!.title = v))} placeholder="제목" /><Text value={it.text} onChange={(v) => edit((s) => void (s.summary![i]!.text = v))} placeholder="한 줄" />
                <label className="inline"><input type="checkbox" checked={!!it.shot} onChange={(e) => edit((s) => void (s.summary![i]!.shot = e.target.checked ? presetShot('drop') : null))} /> 궤적 그림</label>
                <RowTools i={i} n={step.summary!.length} onMove={(d) => edit((s) => void (s.summary = move(s.summary!, i, d)))} onDel={() => edit((s) => void s.summary!.splice(i, 1))} />
              </span>
              {it.shot && <ShotEditor value={it.shot} onChange={(sh) => edit((s) => void (s.summary![i]!.shot = sh))} />}
            </div>
          ))}
          <button className="small soft" onClick={() => edit((s) => void (s.summary = [...(s.summary ?? []), { title: '핵심', text: '', shot: null }]))}><Plus size={13} />정리 항목 추가</button>
        </Section>
      )}
      {step.kind === 'question' && q && (
        <Section title="문제">
          <span style={row}>
            <Field label="문제 유형"><Sel value={q.qtype} options={QTYPES.map((t) => [t, QTYPE_LABEL[t]] as [QType, string])} testid="qtype" onChange={(t) => { if (window.confirm('문제 유형을 바꾸면 보기·정답이 새 유형 기본값으로 바뀝니다.')) edit((s) => void (s.q = { ...newQuestion(t), prompt: q.prompt, hint: q.hint, reviewStepId: q.reviewStepId })) }} /></Field>
            {!['position', 'player', 'sequence'].includes(q.qtype) && (
              <Field label="보기 표현"><Sel value={q.display} options={[['list', '글 목록'], ['grid', '글 2열'], ['cards', '카드(궤적·대형)'], ['big', '큰 두 버튼'], ...(q.qtype === 'serve' ? [['court', '코트에서 고르기'] as ['court', string]] : [])]} onChange={(v) => edit((s) => void (s.q!.display = v))} /></Field>
            )}
            <label className="inline"><input type="checkbox" checked={q.retry} onChange={(e) => edit((s) => void (s.q!.retry = e.target.checked))} /> 다시 풀기 허용</label>
          </span>
          <Field label="질문"><Text value={q.prompt} onChange={(v) => edit((s) => void (s.q!.prompt = v))} testid="q-prompt" /></Field>
          <Field label="도움말(선택)"><Text value={q.hint} onChange={(v) => edit((s) => void (s.q!.hint = v || undefined))} /></Field>
          <Field label="오답이면 다시 볼 단계"><Sel value={q.reviewStepId ?? ''} options={reviewOpts} onChange={(v) => edit((s) => void (s.q!.reviewStepId = v || null))} /></Field>
          {['single', 'technique', 'formation', 'inout', 'rule', 'multi'].includes(q.qtype) && (
            <ChoicesEditor choices={q.choices} answer={q.answer} single={q.qtype !== 'multi'} onChange={(choices, answer) => edit((s) => void (s.q = { ...s.q!, choices, answer }))} />
          )}
          {q.qtype === 'serve' && (
            <>
              <Field label="묻는 것" hint="정답은 문제 시점의 점수판으로 복식 규칙에 따라 서버가 계산합니다(점수판 동작이 앞에 있어야 함)"><Sel value={q.serveAsk ?? 'both'} options={[['server', '서버만'], ['side', '서는 쪽만'], ['both', '서버와 서는 쪽']]} onChange={(v) => edit((s) => void (s.q!.serveAsk = v))} /></Field>
              {q.display !== 'court' && (
                <button className="small soft" onClick={() => edit((s) => void (s.q!.choices = (['me', 'partner'] as const).flatMap((p) => (['left', 'right'] as const).map((d) => ({ id: `${p}:${d}`, label: `${p === 'me' ? '나' : '파트너'} · ${d === 'left' ? '왼쪽' : '오른쪽'}`, media: 'text' as const })))))}>보기 4개 만들기(서버 × 위치)</button>
              )}
              {q.display !== 'court' && <ChoicesEditor choices={q.choices} answer={[]} single media={false} onChange={(choices) => edit((s) => void (s.q!.choices = choices))} />}
            </>
          )}
          {q.qtype === 'player' && (
            <span style={row}>
              <span className="muted">누를 수 있는 선수</span>
              {(['me', 'partner', 'oppA', 'oppB'] as PlayerId[]).map((p) => (
                <label key={p} className="inline"><input type="checkbox" checked={!!q.players?.includes(p)} onChange={(e) => edit((s) => void (s.q!.players = e.target.checked ? [...(s.q!.players ?? []), p] : (s.q!.players ?? []).filter((x) => x !== p)))} /> {{ me: '나', partner: '파트너', oppA: '상대 A', oppB: '상대 B' }[p]}</label>
              ))}
              <span className="muted">정답</span>
              <Sel value={(q.answer[0] ?? 'me') as PlayerId} options={(q.players ?? []).map((p) => [p, { me: '나', partner: '파트너', oppA: '상대 A', oppB: '상대 B' }[p]] as [PlayerId, string])} onChange={(v) => edit((s) => void (s.q!.answer = [v]))} label="정답 선수" />
            </span>
          )}
          {q.qtype === 'position' && <ZonesEditor q={q} edit={(fn) => edit((s) => fn(s.q!))} />}
          {q.qtype === 'sequence' && <CheckpointsEditor value={q.checkpoints ?? []} onChange={(c) => edit((s) => void (s.q!.checkpoints = c))} />}
          {q.qtype !== 'sequence' && (
            <span style={row}>
              <Field label="정답 해설"><Text area value={q.feedback.correct} onChange={(v) => edit((s) => void (s.q!.feedback.correct = v))} /></Field>
              <Field label="오답 해설"><Text area value={q.feedback.wrong} onChange={(v) => edit((s) => void (s.q!.feedback.wrong = v))} /></Field>
              {q.qtype === 'multi' && <Field label="빠뜨렸을 때(근접)"><Text area value={q.feedback.near} onChange={(v) => edit((s) => void (s.q!.feedback.near = v))} /></Field>}
            </span>
          )}
          {q.qtype === 'sequence' && <Field label="전체 정리(마지막 지점 뒤)"><Text area value={q.feedback.correct} onChange={(v) => edit((s) => void (s.q!.feedback = { ...s.q!.feedback, correct: v, wrong: s.q!.feedback.wrong || v }))} /></Field>}
          <ActionsEditor title="판정 뒤 재생(정답 움직임·서브 시연 등)" value={q.after} onChange={(a) => edit((s) => void (s.q!.after = a))} />
        </Section>
      )}
    </>
  )
}

function PointsEditor({ value, onChange }: { value: { k: string; v: string }[]; onChange: (p: { k: string; v: string }[]) => void }) {
  return (
    <div className="stack">
      <span style={row}><b>항목</b><button className="small soft" onClick={() => onChange([...value, { k: '이름', v: '' }])}><Plus size={13} />항목 추가</button></span>
      {value.map((p, i) => (
        <span key={i} style={row}>
          <input type="text" value={p.k} aria-label="항목 이름" style={{ width: 110 }} onChange={(e) => onChange(value.map((x, k) => (k === i ? { ...x, k: e.target.value } : x)))} />
          <Text value={p.v} onChange={(v) => onChange(value.map((x, k) => (k === i ? { ...x, v } : x)))} />
          <RowTools i={i} n={value.length} onMove={(d) => onChange(move(value, i, d))} onDel={() => onChange(value.filter((_, k) => k !== i))} />
        </span>
      ))}
    </div>
  )
}

function ZonesEditor({ q, edit }: { q: NonNullable<Step['q']>; edit: (fn: (q: NonNullable<Step['q']>) => void) => void }) {
  const g = q.grid ?? 6
  const zones = q.zones ?? {}
  return (
    <div className="stack">
      <span style={row}><span className="muted">우리 코트 분할</span><Sel value={String(g) as '6' | '9'} options={[['6', '6칸'], ['9', '9칸']]} onChange={(v) => edit((x) => { x.grid = Number(v) as 6 | 9; x.zones = Object.fromEntries(Array.from({ length: Number(v) }, (_, k) => [String(k + 1), { verdict: 'wrong' as const, feedback: '' }])) })} label="분할" /></span>
      {Array.from({ length: g }, (_, k) => String(k + 1)).map((z) => (
        <span key={z} style={row}>
          <b style={{ width: 36 }}>{z}번</b>
          <Sel value={zones[z]?.verdict ?? 'wrong'} options={[['correct', '정답'], ['near', '근접'], ['wrong', '오답']]} onChange={(v) => edit((x) => void (x.zones = { ...x.zones, [z]: { ...(x.zones?.[z] ?? { feedback: '' }), verdict: v } }))} label={`${z}번 판정`} />
          <Text value={zones[z]?.feedback} onChange={(v) => edit((x) => void (x.zones = { ...x.zones, [z]: { ...(x.zones?.[z] ?? { verdict: 'wrong' }), feedback: v } }))} placeholder="이 칸을 골랐을 때 해설" />
        </span>
      ))}
    </div>
  )
}
