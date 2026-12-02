import { ArchiveRestore, CloudUpload, ExternalLink, Trash2 } from 'lucide-react'
import { useState } from 'react'

import type { Doc } from '../model/types'
import { buildStageFile, deleteStageFile, DevApiError, listBackups, loadDevSnapshot, markSaved, putStage, restoreBackup, saveState, stageProblems, testUrl } from '../product/save'
import { productStageId, syncProduct, type ScenarioStageFile } from '../product/sync'
import { Modal } from './ui'

// (CP-009, AC-186·188) 선택한 문제가 속한 스테이지를 로컬 제품에 저장·삭제·복원하고, 실제 게임(로컬 제품)에서 테스트.
// 저장은 이 버튼으로만(자동 저장은 브라우저 초안). 결과는 성공·실패를 그대로 표시하고, 실패하면 제품 파일은 바뀌지 않음(서버가 보장)
type Result = { ok: boolean; title: string; lines?: string[] }

export function ProductPanel({ doc, pid, setDoc }: { doc: Doc; pid: string; setDoc: (d: Doc) => void }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [restore, setRestore] = useState<null | { name: string; files: string[] }[]>(null)
  const p = doc.problems[pid]
  const sc = p ? doc.scenarios.find((s) => s.id === p.scenarioId) : undefined
  const st = sc ? doc.stages.find((s) => s.id === sc.stageId) : undefined
  if (!p || !st) return null
  const course = doc.courses.find((c) => c.id === st.courseId)
  const state = saveState(doc, st.id)
  const { file, errors } = buildStageFile(doc, st.id)
  const index = stageProblems(doc, st.id).findIndex((x) => x.id === pid) + 1

  const fail = (title: string, e: unknown) => {
    const lines = e instanceof DevApiError ? [e.message, ...e.errors] : [String(e)]
    setResult({ ok: false, title, lines })
  }
  const save = async () => {
    if (!file || errors.length) return setResult({ ok: false, title: '저장하지 않았습니다(검증 오류)', lines: errors })
    setBusy(true)
    try {
      const r = await putStage(file, st.product?.fileHash ?? null)
      setDoc(markSaved(doc, st.id, file, r.hash))
      setResult({ ok: true, title: `제품에 저장했습니다 · ${file.id}`, lines: [`문제 ${file.problems.length}개 · 랠리 ${file.rallies.length}개`, `이전 파일 백업: ${r.backup}`, '로컬 제품(5173)을 새로 열면 바로 반영됩니다(재시작·빌드 불필요)'] })
    } catch (e) {
      if (e instanceof DevApiError && e.code === 'content_conflict') setResult({ ok: false, title: '그 사이 제품 파일이 바뀌어 저장하지 않았습니다', lines: ['상단 「제품 콘텐츠 가져오기」로 최신 내용을 받은 뒤 다시 저장해 주세요(편집본은 덮어쓰지 않음)'] })
      else fail('저장하지 못했습니다(제품 콘텐츠는 그대로)', e)
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!st.product?.fileHash) return
    if (!window.confirm(`제품에서 ${st.product.id} 스테이지를 삭제할까요?\n파일은 백업되고, 회원 진행 기록은 지우지 않습니다. 편집기의 문제는 남습니다.`)) return
    setBusy(true)
    try {
      const r = await deleteStageFile(st.product.id, st.product.fileHash)
      const d = structuredClone(doc)
      const s = d.stages.find((x) => x.id === st.id)!
      delete s.product
      for (const x of stageProblems(d, st.id)) delete x.origin
      setDoc(d)
      setResult({ ok: true, title: `제품에서 삭제했습니다 · 백업 ${r.backup}` })
    } catch (e) {
      fail('삭제하지 못했습니다', e)
    } finally {
      setBusy(false)
    }
  }
  const openRestore = async () => {
    try {
      setRestore(await listBackups())
    } catch (e) {
      fail('백업 목록을 읽지 못했습니다', e)
    }
  }
  const doRestore = async (name: string, stageId: string) => {
    setBusy(true)
    try {
      await restoreBackup(name, stageId)
      const snap = await loadDevSnapshot()
      const f = snap.stages.find((x) => x.id === stageId)
      // 되살린 파일을 편집기에 다시 읽음(시나리오 형식이면 그대로, 기존 형식이면 일반 가져오기)
      const sid = productStageId(stageId)
      setDoc(f ? syncProduct(stripStage(doc, sid), snap).doc : doc)
      setRestore(null)
      setResult({ ok: true, title: `백업 ${name}에서 ${stageId}를 되살렸습니다` })
    } catch (e) {
      fail('복원하지 못했습니다', e)
    } finally {
      setBusy(false)
    }
  }

  const label = state === 'saved' ? '저장됨' : state === 'dirty' ? '저장 안 된 변경' : state === 'new' ? '새 스테이지(아직 제품에 없음)' : '제품 과정 아님'
  return (
    <div className="stack" data-testid="product-panel" data-state={state}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
        <span className="hint">
          제품 <b>{file?.id ?? st.product?.id ?? '—'}</b>
          {course?.name ? ` · ${course.name}` : ''}
        </span>
        <span className={`badge ${state === 'saved' ? 'ok' : state === 'dirty' ? 'w' : 'gray'}`} data-testid="product-state">{label}</span>
      </div>
      {state !== 'unsavable' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="primary small" onClick={() => void save()} disabled={busy || state === 'saved'} data-testid="product-save" title="검증 → 백업 → 제품 파일 저장(로컬 전용)">
            <CloudUpload size={14} />제품에 저장
          </button>
          <a
            className={`button small${st.product?.fileHash ? '' : ' disabled'}`}
            href={st.product?.fileHash ? testUrl(st.product.id, Math.max(1, index)) : undefined}
            target="_blank"
            rel="noreferrer"
            aria-disabled={!st.product?.fileHash}
            data-testid="product-test"
            title={state === 'dirty' ? '저장한 내용으로 열립니다(저장 안 된 변경은 반영되지 않음)' : '새 탭에서 실제 게임으로 이 문제부터(기록 저장 안 함)'}
          >
            <ExternalLink size={14} />실제 게임에서 테스트
          </a>
          <button className="small ghost" onClick={() => void openRestore()} disabled={busy} title="제품 파일 백업에서 되살리기">
            <ArchiveRestore size={14} />백업 복원
          </button>
          {st.product?.fileHash && (
            <button className="small ghost danger" onClick={() => void remove()} disabled={busy} title="제품에서 이 스테이지 파일 삭제(백업 후)">
              <Trash2 size={14} />제품에서 삭제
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
      {restore && (
        <Modal title="제품 파일 백업에서 되살리기" onClose={() => setRestore(null)} actions={<button onClick={() => setRestore(null)}>닫기</button>}>
          {restore.length === 0 ? (
            <p>백업이 없습니다(제품에 저장·삭제할 때마다 이전 파일을 .tmp/tutorial-content-backups/에 보관).</p>
          ) : (
            <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
              {restore.map((b) => (
                <li key={b.name}>
                  <b>{b.name}</b>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    {b.files.filter((f) => f !== 'stage_registry.json').map((f) => {
                      const id = f.replace(/\.json$/, '')
                      return (
                        <button key={f} className="small" disabled={busy} onClick={() => void doRestore(b.name, id)}>
                          {id} 되살리기
                        </button>
                      )
                    })}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </div>
  )
}

/** 복원 직후: 그 스테이지의 편집기 데이터를 비워 다시 가져오기가 되살린 파일로 채우도록 */
function stripStage(doc: Doc, sid: string): Doc {
  const d = structuredClone(doc)
  for (const s of d.scenarios.filter((x) => x.stageId === sid)) for (const id of s.problemIds) delete d.problems[id]
  d.scenarios = d.scenarios.filter((x) => x.stageId !== sid)
  d.stages = d.stages.filter((x) => x.id !== sid)
  return d
}

export type { ScenarioStageFile }
