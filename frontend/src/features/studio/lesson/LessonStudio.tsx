import { ExternalLink, Play, Plus, RefreshCw, Rocket, Save, SkipForward } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { TutorialStage } from '../../tutorial/api'
import { LessonGame } from '../../tutorial/lesson/LessonGame'
import { questionSteps } from '../../tutorial/lesson/scene'
import { presetShot, TECHNIQUES } from '../../tutorial/lesson/shots'
import type { LessonStage, PlayerId, QType, Step, StepKind, View } from '../../tutorial/lesson/types'
import { QTYPE_LABEL, STEP_LABEL, TECHNIQUE_LABEL } from '../../tutorial/lesson/types'
import { Section } from '../editor/ui'
import { DevApiError, loadOverview, publishKeys, saveDraft, testUrl, type Overview } from '../product/save'
import type { ScenarioStageFile } from '../../tutorial/api'
import { ActionsEditor, CheckpointsEditor, ChoicesEditor, Field, HighlightsEditor, NumIn, RowTools, Sel, ShotEditor, Text } from './fields'
import { clone, move, newQuestion, newStage, newStep, row, stepsBefore } from './model'

// (CP-011, FR-027·AC-209) Studio 교육 단계 편집기 — scenario-v2 스테이지를 JSON 없이 폼으로 만들고 고침.
//  - 단계 추가·복제·삭제·순서, 단계 종류별·문제 유형별 필요한 항목만, 기술·대형·강조 프리셋, 시점 선택
//  - 오른쪽 미리보기 = 실제 게임 부품(LessonGame) 그대로(같은 엔진·같은 판정 규칙, 기록 없음): 이 단계부터·처음부터
//  - 저장은 Studio API 초안(서버 검사 — 실패 이유 표시), 공개는 확인 뒤(회원 반영). '실제 게임에서 테스트'는 저장한 초안으로 새 탭
type Row = { stage: LessonStage; base: number | null; draftHash: string | null; published: boolean; dirty: boolean }
type Result = { ok: boolean; title: string; lines?: string[] }
const LOCAL = 'smapsh-lesson-studio-v1'
const KINDS: StepKind[] = ['explain', 'demo', 'compare', 'question', 'action', 'summary']
const VIEWS: [View, string][] = [['stadium', '경기장'], ['side', '옆에서'], ['both', '위+옆'], ['none', '코트 없음']]
const QTYPES = Object.keys(QTYPE_LABEL) as QType[]

function readLocal(): Record<string, LessonStage> {
  try {
    return JSON.parse(window.localStorage.getItem(LOCAL) ?? '{}') as Record<string, LessonStage>
  } catch {
    return {}
  }
}
function writeLocal(rows: Record<string, Row>) {
  try {
    window.localStorage.setItem(LOCAL, JSON.stringify(Object.fromEntries(Object.entries(rows).filter(([, r]) => r.dirty).map(([k, r]) => [k, r.stage]))))
  } catch {
    /* 저장소를 못 쓰면 편집 중 내용은 메모리에만(초안 저장으로 서버에 남김) */
  }
}

export function LessonStudio() {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [rows, setRows] = useState<Record<string, Row>>({})
  const [sid, setSid] = useState<string | null>(null)
  const [si, setSi] = useState(0)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [preview, setPreview] = useState({ from: 1, key: 0 })
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    try {
      const o = await loadOverview()
      setOverview(o)
      const local = readLocal()
      const next: Record<string, Row> = {}
      for (const [k, e] of Object.entries(o.contents)) {
        const body = (e.draft ?? e.published)?.body as unknown as LessonStage | undefined
        if (body?.format !== 'scenario-v2') continue
        next[k] = { stage: local[k] ?? body, base: e.published?.version ?? null, draftHash: e.draft?.hash ?? null, published: !!e.published, dirty: !!local[k] }
      }
      for (const [k, st] of Object.entries(local)) if (!next[k]) next[k] = { stage: st, base: null, draftHash: null, published: false, dirty: true }
      setRows(next)
      setSid((cur) => cur ?? Object.keys(next)[0] ?? null)
    } catch (e) {
      setResult({ ok: false, title: 'Studio 콘텐츠를 불러오지 못했습니다', lines: [e instanceof Error ? e.message : String(e)] })
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => writeLocal(rows), [rows])

  const row0 = sid ? rows[sid] : undefined
  const stage = row0?.stage
  const step = stage?.steps[Math.min(si, (stage?.steps.length ?? 1) - 1)]
  const registry = overview?.contents.registry ? ((overview.contents.registry.draft ?? overview.contents.registry.published)!.body as unknown as { courses: { id: string; name: string; grid: string; guided: boolean }[]; stages: { id: string; course: string; no: number }[] }) : null
  const course = registry?.courses.find((c) => c.id === stage?.course)

  const edit = (fn: (s: LessonStage) => void) => {
    if (!sid || !row0) return
    const s = clone(row0.stage)
    fn(s)
    setRows((r) => ({ ...r, [sid]: { ...row0, stage: s, dirty: true } }))
  }
  const editStep = (fn: (st: Step, s: LessonStage) => void) => edit((s) => fn(s.steps[si]!, s))

  const save = async () => {
    if (!row0 || !stage) return
    setBusy(true)
    try {
      const r = await saveDraft(stage as unknown as ScenarioStageFile, row0.base, row0.draftHash)
      setRows((x) => ({ ...x, [stage.id]: { ...row0, draftHash: r.hash, dirty: false } }))
      setResult({ ok: true, title: `초안을 저장했습니다 · ${stage.id}`, lines: [`문제 ${questionSteps(stage).length}개 · 단계 ${stage.steps.length}개`, r.registryDraft ? '등록부 초안도 맞췄습니다(같은 과정·순번이면 새 ID로 교체 — 공개 전까지 회원에게 안 보임)' : '회원에게는 아직 보이지 않습니다'] })
      await load()
    } catch (e) {
      const lines = e instanceof DevApiError ? [e.message, ...e.errors] : [String(e)]
      setResult({ ok: false, title: '저장하지 않았습니다(서버 검사 — 공개 콘텐츠는 그대로)', lines })
    } finally {
      setBusy(false)
    }
  }
  const publish = async () => {
    if (!stage || !row0?.draftHash || row0.dirty) return
    if (!window.confirm(`${stage.id}의 초안을 공개할까요?\n공개하면 바로 회원 화면에 반영됩니다. 등록부 초안이 있으면 함께 공개합니다.`)) return
    setBusy(true)
    try {
      const o = await loadOverview()
      const hashes: Record<string, string> = { [stage.id]: row0.draftHash }
      const reg = o.contents.registry?.draft
      if (reg) hashes.registry = reg.hash
      const r = await publishKeys(stage.id, hashes)
      setResult({ ok: true, title: `공개했습니다 · ${stage.id} 버전 ${r.published[stage.id] ?? ''}` })
      await load()
    } catch (e) {
      setResult({ ok: false, title: '공개하지 못했습니다(공개 콘텐츠는 그대로)', lines: e instanceof DevApiError ? [e.message, ...e.errors] : [String(e)] })
    } finally {
      setBusy(false)
    }
  }

  const meta: TutorialStage | null = stage
    ? { id: stage.id, course: stage.course, courseName: course?.name ?? stage.course, no: stage.no, version: stage.version, title: stage.title, minutes: stage.minutes, thumbnail: null, guided: false, grid: { id: 'grid-2x3', cols: 2, rows: 3 }, passRule: { numerator: 7, denominator: 10 }, situations: [], format: 'scenario-v2' }
    : null
  const play = (from: number) => setPreview((p) => ({ from, key: p.key + 1 }))

  return (
    <div className="workspace" data-testid="lesson-studio">
      <section className="panel">
        <div className="panel-head"><h2>교육 스테이지(단계형)</h2><button className="icon ghost small" onClick={() => void load()} aria-label="다시 불러오기"><RefreshCw size={14} /></button></div>
        <div className="panel-body stack">
          {Object.values(rows).map((r) => (
            <button key={r.stage.id} className={r.stage.id === sid ? 'on' : 'ghost'} style={{ justifyContent: 'flex-start', height: 'auto', padding: '6px 8px' }} onClick={() => { setSid(r.stage.id); setSi(0); play(1) }} data-testid={`lesson-${r.stage.id}`}>
              <span style={{ display: 'grid', textAlign: 'left', flex: 1 }}><b>{r.stage.title}</b><span className="muted">{r.stage.id}</span></span>
              <span className={`badge ${r.dirty ? 'w' : r.draftHash ? 'mint' : 'ok'}`}>{r.dirty ? '저장 안 됨' : r.draftHash ? '초안' : '공개'}</span>
            </button>
          ))}
          {!creating ? (
            <button className="soft small" onClick={() => setCreating(true)} data-testid="lesson-new"><Plus size={13} />새 교육 스테이지</button>
          ) : (
            <NewStage courses={registry?.courses ?? []} taken={registry?.stages ?? []} onCancel={() => setCreating(false)} onCreate={(st) => { setRows((r) => ({ ...r, [st.id]: { stage: st, base: null, draftHash: null, published: false, dirty: true } })); setSid(st.id); setSi(0); setCreating(false) }} />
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
      </section>

      <section className="panel">
        {!stage || !step ? (
          <div className="empty">왼쪽에서 교육 스테이지를 고르거나 새로 만드세요.</div>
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
            <button className="primary small" disabled={!stage} onClick={() => play(si + 1)} data-testid="play-here"><SkipForward size={13} />이 단계부터</button>
            <button className="small" disabled={!stage} onClick={() => play(1)}><Play size={13} />처음부터</button>
          </span>
          <PreviewSlot>{stage && meta && <LessonGame key={`${stage.id}-${preview.key}`} embedded stage={meta} lesson={stage} source={{ kind: 'test', full: stage, from: preview.from }} onRestart={() => play(1)} />}</PreviewSlot>
          <span style={row}>
            <button className="primary small" disabled={!stage || busy || !row0?.dirty} onClick={() => void save()} data-testid="lesson-save"><Save size={13} />초안 저장</button>
            <a className={`button small${row0 && !row0.dirty && (row0.draftHash || row0.published) ? '' : ' disabled'}`} href={stage && row0 && !row0.dirty ? testUrl(stage.id, si + 1) : undefined} target="_blank" rel="noreferrer" data-testid="lesson-test"><ExternalLink size={13} />실제 게임에서 테스트</a>
            <button className="soft small" disabled={!row0?.draftHash || row0.dirty || busy} onClick={() => void publish()} data-testid="lesson-publish"><Rocket size={13} />공개</button>
          </span>
          {result && (
            <div className={`notice ${result.ok ? 'ok' : 'bad'}`} role={result.ok ? 'status' : 'alert'} data-testid="lesson-result">
              <b>{result.title}</b>
              {result.lines?.filter(Boolean).slice(0, 20).map((l, i) => <div key={i}>{l}</div>)}
            </div>
          )}
        </div>
      </section>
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
