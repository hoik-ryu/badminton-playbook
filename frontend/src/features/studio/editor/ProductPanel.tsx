import { ExternalLink, History, Rocket, Save, Undo2 } from 'lucide-react'
import { useState } from 'react'

import type { Doc } from '../model/types'
import {
  applyMeta,
  buildStageFile,
  DevApiError,
  listVersions,
  loadOverview,
  loadStudioSnapshot,
  markSaved,
  publishKeys,
  restoreVersion,
  saveDraft,
  saveRegistryDraft,
  saveState,
  stageProblems,
  testUrl,
  type VersionRow,
} from '../product/save'
import { productStageId, syncProduct } from '../product/sync'
import { Modal } from './ui'

// (CP-010, AC-186·187·188·190·191) 선택한 문제가 속한 스테이지를 DB 콘텐츠로: 초안 저장 → 실제 게임 미리보기(기록 없음) → 공개.
// 공개 이력에서 지난 버전으로 되돌리기(새 버전으로 공개), 회원 목록에서 빼기(등록부에서 빼고 공개).
// 결과는 성공·실패를 그대로 표시하고, 실패하면 공개 콘텐츠는 바뀌지 않음(서버가 보장)
type Result = { ok: boolean; title: string; lines?: string[] }
const LABEL = { saved: '공개본과 같음', draft: '초안 저장됨 · 미공개', dirty: '저장 안 된 변경', new: '새 스테이지(서버에 없음)', unsavable: '제품 과정 아님' } as const

export function ProductPanel({ doc, pid, setDoc }: { doc: Doc; pid: string; setDoc: (d: Doc) => void }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [history, setHistory] = useState<VersionRow[] | null>(null)
  const p = doc.problems[pid]
  const sc = p ? doc.scenarios.find((s) => s.id === p.scenarioId) : undefined
  const st = sc ? doc.stages.find((s) => s.id === sc.stageId) : undefined
  if (!p || !st) return null
  const course = doc.courses.find((c) => c.id === st.courseId)
  const state = saveState(doc, st.id)
  const { file, errors } = buildStageFile(doc, st.id)
  const index = stageProblems(doc, st.id).findIndex((x) => x.id === pid) + 1
  const key = st.product?.id ?? file?.id ?? ''
  const onServer = !!st.product?.fileHash || !!st.product?.draft

  const fail = (title: string, e: unknown) => {
    const lines = e instanceof DevApiError ? [e.message, ...e.errors] : [String(e)]
    setResult({ ok: false, title, lines })
  }
  const conflict = (e: unknown) => e instanceof DevApiError && (e.code === 'stale_base' || e.code === 'draft_conflict')
  const reload = async () => {
    const snap = await loadStudioSnapshot()
    return applyMeta(syncProduct(doc, snap).doc, snap)
  }

  const save = async () => {
    if (!file || errors.length) return setResult({ ok: false, title: '저장하지 않았습니다(검증 오류)', lines: errors })
    setBusy(true)
    try {
      const r = await saveDraft(file, st.product?.baseVersion ?? null, st.product?.draft ? (st.product.fileHash ?? null) : null)
      setDoc(markSaved(doc, st.id, file, r.hash, r.baseVersion, true))
      setResult({ ok: true, title: `초안을 저장했습니다 · ${file.id}`, lines: [`문제 ${file.problems.length}개 · 랠리 ${file.rallies.length}개`, '회원에게는 아직 보이지 않습니다. 「실제 게임에서 테스트」로 확인한 뒤 「공개」하세요'] })
    } catch (e) {
      if (conflict(e)) setResult({ ok: false, title: '그 사이 서버 콘텐츠가 바뀌어 저장하지 않았습니다', lines: ['상단 「Studio 콘텐츠 다시 불러오기」로 최신 내용을 받은 뒤 다시 저장해 주세요(편집본은 덮어쓰지 않음)'] })
      else fail('저장하지 못했습니다(공개 콘텐츠는 그대로)', e)
    } finally {
      setBusy(false)
    }
  }
  const publish = async () => {
    if (!st.product?.draft || !st.product.fileHash) return
    if (!window.confirm(`${key}의 초안을 공개할까요?\n공개하면 바로 회원 화면에 반영됩니다(진행 중인 회차는 처음부터 다시 하도록 안내).`)) return
    setBusy(true)
    try {
      // 등록부 초안(새 스테이지·순서·문제 수)이 있으면 함께 공개
      const o = await loadOverview()
      const hashes: Record<string, string> = { [key]: st.product.fileHash }
      const reg = o.contents.registry?.draft
      if (reg) hashes.registry = reg.hash
      const r = await publishKeys(key, hashes)
      setDoc(await reload())
      setResult({ ok: true, title: r.repeated ? '이미 공개된 내용입니다' : `공개했습니다 · ${key} 버전 ${r.published[key]}`, lines: [reg ? '등록부(과정·스테이지 목록)도 함께 공개했습니다' : '', '재배포·재시작 없이 회원 화면에 반영됩니다'].filter(Boolean) })
    } catch (e) {
      fail('공개하지 못했습니다(공개 콘텐츠는 그대로)', e)
    } finally {
      setBusy(false)
    }
  }
  const withdraw = async () => {
    if (!window.confirm(`회원 목록에서 ${key} 스테이지를 뺄까요?\n등록부에서 빼고 공개합니다. 콘텐츠와 회원 진행 기록은 지우지 않습니다(이력에서 되돌릴 수 있음).`)) return
    setBusy(true)
    try {
      const o = await loadOverview()
      const reg = o.contents.registry
      const base = reg?.draft?.body ?? reg?.published?.body
      if (!reg || !base) throw new DevApiError(0, 'no_registry', '등록부를 읽지 못했습니다')
      const body = { ...(base as unknown as Record<string, unknown>), stages: ((base as unknown as { stages: { id: string }[] }).stages ?? []).filter((s) => s.id !== key) }
      const r = await saveRegistryDraft(body, reg.published?.version ?? null, reg.draft?.hash ?? null)
      await publishKeys('registry', { registry: r.hash })
      setDoc(await reload())
      setResult({ ok: true, title: `회원 목록에서 뺐습니다 · ${key}` })
    } catch (e) {
      fail('빼지 못했습니다', e)
    } finally {
      setBusy(false)
    }
  }
  const openHistory = async () => {
    try {
      setHistory(await listVersions(key))
    } catch (e) {
      fail('공개 이력을 읽지 못했습니다', e)
    }
  }
  const doRestore = async (v: number) => {
    const cur = history?.find((h) => h.state === 'published')?.version ?? null
    if (!window.confirm(`${key}를 버전 ${v}의 내용으로 되돌릴까요?\n새 버전으로 공개되고, 지금까지의 이력은 그대로 남습니다.`)) return
    setBusy(true)
    try {
      const r = await restoreVersion(key, v, cur)
      const snap = await loadStudioSnapshot()
      const stripped = structuredClone(doc)
      const sid = productStageId(key)
      for (const s of stripped.scenarios.filter((x) => x.stageId === sid)) for (const id of s.problemIds) delete stripped.problems[id]
      stripped.scenarios = stripped.scenarios.filter((x) => x.stageId !== sid)
      stripped.stages = stripped.stages.filter((x) => x.id !== sid)
      setDoc(applyMeta(syncProduct(stripped, snap).doc, snap))
      setHistory(null)
      setResult({ ok: true, title: `버전 ${r.restoredFrom}의 내용으로 되돌렸습니다 · 새 버전 ${r.version}` })
    } catch (e) {
      fail('되돌리지 못했습니다', e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack" data-testid="product-panel" data-state={state}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
        <span className="hint">
          제품 <b>{key || '—'}</b>
          {course?.name ? ` · ${course.name}` : ''}
          {st.product?.baseVersion ? ` · 공개 v${st.product.baseVersion}` : ''}
        </span>
        <span className={`badge ${state === 'saved' ? 'ok' : state === 'dirty' ? 'w' : state === 'draft' ? 'mint' : 'gray'}`} data-testid="product-state">
          {LABEL[state]}
        </span>
      </div>
      {state !== 'unsavable' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="primary small" onClick={() => void save()} disabled={busy || state === 'saved' || state === 'draft'} data-testid="product-save" title="검증 → 초안 저장(회원에게 안 보임)">
            <Save size={14} />초안 저장
          </button>
          <a
            className={`button small${onServer ? '' : ' disabled'}`}
            href={onServer ? testUrl(key, Math.max(1, index)) : undefined}
            target="_blank"
            rel="noreferrer"
            aria-disabled={!onServer}
            data-testid="product-test"
            title={state === 'dirty' ? '저장한 초안으로 열립니다(저장 안 된 변경은 반영되지 않음)' : '새 탭에서 실제 게임으로 이 문제부터(기록 저장 안 함)'}
          >
            <ExternalLink size={14} />실제 게임에서 테스트
          </a>
          <button className="soft small" onClick={() => void publish()} disabled={busy || !st.product?.draft || state === 'dirty'} data-testid="product-publish" title="초안을 공개(회원 화면에 바로 반영)">
            <Rocket size={14} />공개
          </button>
          {st.product?.baseVersion && (
            <button className="small ghost" onClick={() => void openHistory()} disabled={busy} data-testid="product-history" title="공개 이력·되돌리기">
              <History size={14} />공개 이력
            </button>
          )}
          {st.product?.baseVersion && (
            <button className="small ghost danger" onClick={() => void withdraw()} disabled={busy} title="등록부에서 빼고 공개(콘텐츠·기록은 남김)">
              <Undo2 size={14} />회원 목록에서 빼기
            </button>
          )}
        </div>
      )}
      {state !== 'unsavable' && errors.length > 0 && <p className="hint bad" data-testid="product-errors">저장 전 고칠 오류 {errors.length}개: {errors[0]}</p>}
      {result && (
        <div className={`notice ${result.ok ? 'ok' : 'bad'}`} role={result.ok ? 'status' : 'alert'} data-testid="product-result">
          <b>{result.title}</b>
          {result.lines?.map((l, i) => <div key={i}>{l}</div>)}
        </div>
      )}
      {history && (
        <Modal title={`공개 이력 · ${key}`} onClose={() => setHistory(null)} actions={<button onClick={() => setHistory(null)}>닫기</button>}>
          <ul className="stack" style={{ listStyle: 'none', padding: 0 }} data-testid="product-versions">
            {history.map((h) => (
              <li key={h.version} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <span>
                  <b>버전 {h.version}</b> {h.state === 'published' ? '· 지금 공개' : ''} {h.publishedAt ? `· ${new Date(h.publishedAt).toLocaleString('ko-KR')}` : ''}
                </span>
                {h.state !== 'published' && (
                  <button className="small" disabled={busy} onClick={() => void doRestore(h.version)}>
                    이 버전으로 되돌리기
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  )
}
