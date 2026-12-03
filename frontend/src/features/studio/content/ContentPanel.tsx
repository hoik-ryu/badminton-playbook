import { ExternalLink, EyeOff, History, RotateCcw, Rocket, Save, Trash2, Undo2 } from 'lucide-react'
import { useState } from 'react'

import { Modal } from '../editor/ui'
import {
  deleteContent,
  deleteDraft,
  errorLines,
  listVersions,
  publishContent,
  restoreVersion,
  testUrl,
  withdrawContent,
  type Entry,
  type VersionRow,
} from './api'
import { STATUS_LABEL, STATUS_TONE, statusKeys } from './status'

// (CP-012, C-47, AC-213–218) 공통 콘텐츠 관리 영역 — 시나리오 탭·교육 단계 탭의 같은 위치(왼쪽 패널 아래)에 같은 모양으로.
//  초안 저장 · 변경 취소 · 초안 삭제 · 실제 게임 테스트 · 공개(이 콘텐츠만) · 공개 철회 · 이력/복원 · 삭제
//  결과는 성공·실패를 그대로 보이고, 실패하면 DB는 바뀌지 않음(서버가 보장). '저장 완료'는 서버 성공 뒤 다시 읽은 DB 상태로만.
export type Result = { ok: boolean; title: string; lines?: string[] }

export interface ContentPanelProps {
  /** DB 콘텐츠 키(스테이지 ID). 아직 정해지지 않은 새 콘텐츠면 null */
  contentKey: string | null
  title: string
  entry: Entry | undefined
  unsaved: boolean
  recovery: boolean
  /** 화면에서 고칠 것(저장은 되지만 공개 전에 확인할 경고 — 서버 전체 검사는 공개 때) */
  warnings?: string[]
  /** 실제 게임 테스트 시작 위치(문제·단계 번호) */
  testFrom?: number
  onSave: () => Promise<Result>
  onDiscard: () => void
  onApplyRecovery?: () => void
  onDropRecovery?: () => void
  /** DB 상태가 바뀐 뒤 다시 읽기(삭제·공개 등). removed = 이 콘텐츠가 목록에서 빠짐 */
  refresh: (removed?: boolean) => Promise<void>
  /** DB에 없는 새 콘텐츠를 지움(화면에서만) */
  onDropLocal?: () => void
  /** 이 콘텐츠가 목록에서 빠지는 작업(삭제)의 결과 — 관리 영역이 사라져도 화면에 남기도록 부모가 보여 줌 */
  onRemoved?: (r: Result) => void
}

/** 관리 영역이 사라진 뒤(삭제) 같은 자리에 남기는 결과 */
export function RemovedNote({ result, onClose }: { result: Result | null; onClose: () => void }) {
  if (!result) return null
  return (
    <div className={`notice ${result.ok ? 'ok' : 'bad'}`} role="status" data-testid="content-result">
      <b>{result.title}</b>
      {result.lines?.filter(Boolean).map((l, i) => <div key={i}>{l}</div>)}
      <button className="small ghost" onClick={onClose}>닫기</button>
    </div>
  )
}

export function ContentPanel(p: ContentPanelProps) {
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [history, setHistory] = useState<VersionRow[] | null>(null)
  const e = p.entry
  const keys = statusKeys({ entry: e, unsaved: p.unsaved, recovery: p.recovery })
  const onServer = !!(e?.draft || e?.published)
  const exists = !!(e?.draft || e?.published || e?.withdrawn)
  const key = p.contentKey

  const run = async (label: string, fn: () => Promise<Result | void>, removed = false) => {
    setBusy(label)
    try {
      const r = await fn()
      if (removed && r) p.onRemoved?.(r)
      await p.refresh(removed)
      if (r) setResult(r)
    } catch (err) {
      setResult({ ok: false, title: `${label}하지 못했습니다(DB는 그대로)`, lines: errorLines(err) })
      await p.refresh().catch(() => undefined)
    } finally {
      setBusy(null)
    }
  }
  const save = async () => {
    setBusy('저장')
    setResult(null)
    try {
      setResult(await p.onSave())
    } catch (err) {
      setResult({ ok: false, title: '저장하지 않았습니다(DB는 그대로)', lines: errorLines(err) })
    } finally {
      setBusy(null)
    }
  }
  const publish = () => {
    if (!key || !e?.draft) return
    if (!window.confirm(`${key}의 DB 초안을 공개할까요?\n이 스테이지와 공개 목록의 이 항목만 바뀝니다(다른 초안·과정 변경은 함께 공개되지 않음).\n진행 중인 회원 회차는 처음부터 다시 하도록 안내됩니다.`)) return
    void run('공개', async () => {
      const r = await publishContent(key, e.draft!.hash)
      return { ok: true, title: r.repeated ? '이미 공개된 내용입니다' : `공개했습니다 · ${key} 버전 ${r.published[key]}`, lines: [...(r.replaced?.length ? [`같은 과정·순번의 이전 스테이지(${r.replaced.join(', ')})는 공개 목록에서 빠지고 이력으로 남습니다`] : []), '재배포·재시작 없이 회원 화면에 반영됩니다'] }
    })
  }
  const withdraw = () => {
    if (!key || !e?.published) return
    if (!window.confirm(`${key}의 공개를 철회할까요?\n다음 요청부터 회원 목록에서 빠집니다. 공개 이력·회원 학습 기록·DB 초안은 그대로 남고, 이력에서 다시 공개할 수 있습니다.`)) return
    void run('공개 철회', async () => {
      await withdrawContent(key, e.published!.version)
      return { ok: true, title: `공개를 철회했습니다 · ${key}`, lines: ['공개 이력과 학습 기록은 그대로입니다'] }
    })
  }
  const discardDraft = () => {
    if (!key || !e?.draft) return
    const msg = e.published || e.withdrawn ? `${key}의 DB 초안을 지울까요?\n공개본(또는 마지막 공개본)은 그대로입니다.` : `${key}의 DB 초안을 지울까요?\n공개된 적이 없는 콘텐츠라 DB에서 완전히 지워집니다.`
    if (!window.confirm(msg)) return
    void run('초안 삭제', async () => {
      await deleteDraft(key, e.draft!.hash)
      return { ok: true, title: `DB 초안을 지웠습니다 · ${key}` }
    }, !e.published && !e.withdrawn && !e.hasHistory)
  }
  const remove = () => {
    if (!exists) {
      if (p.onDropLocal && window.confirm(`「${p.title}」을(를) 지울까요?\nDB에 저장된 적이 없는 새 콘텐츠라 화면에서만 사라집니다.`)) {
        p.onRemoved?.({ ok: true, title: `화면에서 지웠습니다 · ${p.title}`, lines: ['DB에는 저장된 적이 없어 바뀐 것이 없습니다'] })
        p.onDropLocal()
      }
      return
    }
    if (!key) return
    const hist = !!e?.hasHistory
    const msg = hist
      ? `${key}을(를) 삭제할까요?\n공개 이력이 있어 '공개 철회 + 초안 정리'로 처리합니다: 회원 목록과 Studio 목록에서 빠지고, 공개 이력·회원 학습 기록은 지우지 않습니다.`
      : `${key}을(를) 삭제할까요?\n공개된 적이 없는 초안이라 DB에서 완전히 지워집니다.`
    if (!window.confirm(msg)) return
    void run('삭제', async () => {
      const r = await deleteContent(key, e?.draft?.hash ?? null)
      return { ok: true, title: r.deleted === 'draft' ? `DB에서 지웠습니다 · ${key}` : `공개 철회 + 초안 정리로 지웠습니다 · ${key}`, lines: r.deleted === 'draft' ? [] : ['공개 이력과 학습 기록은 남아 있습니다'] }
    }, true)
  }
  const openHistory = async () => {
    if (!key) return
    try {
      setHistory(await listVersions(key))
    } catch (err) {
      setResult({ ok: false, title: '공개 이력을 읽지 못했습니다', lines: errorLines(err) })
    }
  }
  const restore = (v: number) => {
    if (!key) return
    if (!window.confirm(`${key}를 버전 ${v}의 내용으로 되돌릴까요?\n새 버전으로 공개되고(철회됐으면 다시 공개), 지금까지의 이력은 그대로 남습니다.`)) return
    setHistory(null)
    void run('되돌리기', async () => {
      const r = await restoreVersion(key, v, e?.published?.version ?? null)
      return { ok: true, title: `버전 ${r.restoredFrom}의 내용으로 되돌렸습니다 · 새 버전 ${r.version}` }
    })
  }

  return (
    <div className="stack" data-testid="content-panel" data-key={key ?? ''} data-status={keys.join(' ')}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <span className="hint">
          <b>{p.title}</b> {key ? <span className="muted">{key}</span> : null}
          {e?.published ? ` · 공개 v${e.published.version}` : e?.withdrawn ? ` · 마지막 공개 v${e.withdrawn.version}` : ''}
        </span>
        <span className="row" style={{ gap: 4, flexWrap: 'wrap' }} data-testid="content-status">
          {busy && <span className="badge gray" role="status">{busy} 중…</span>}
          {keys.map((k) => <span key={k} className={`badge ${STATUS_TONE[k]}`} data-status-key={k}>{STATUS_LABEL[k]}</span>)}
        </span>
      </div>
      {p.recovery && (
        <div className="note warn" data-testid="content-recovery">
          이 콘텐츠의 브라우저 임시 복구 데이터가 있습니다(자동으로 적용하지 않음).
          <span className="row" style={{ gap: 6, marginTop: 4 }}>
            {p.onApplyRecovery && <button className="small" onClick={p.onApplyRecovery} data-testid="recovery-apply"><RotateCcw size={13} />복구 데이터 적용</button>}
            {p.onDropRecovery && <button className="small ghost" onClick={p.onDropRecovery} data-testid="recovery-drop">버리기</button>}
          </span>
        </div>
      )}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="primary small" onClick={() => void save()} disabled={!!busy || !p.unsaved} data-testid="content-save" title="형식·참조 검사 → DB 초안 저장(회원에게 안 보임)">
          <Save size={14} />초안 저장
        </button>
        <button className="small ghost" onClick={p.onDiscard} disabled={!!busy || !p.unsaved || !exists} data-testid="content-discard" title="저장 안 된 변경을 버리고 DB 내용으로">
          <Undo2 size={14} />변경 취소
        </button>
        <a className={`button small${onServer && key ? '' : ' disabled'}`} href={onServer && key ? testUrl(key, Math.max(1, p.testFrom ?? 1)) : undefined} target="_blank" rel="noreferrer" aria-disabled={!onServer} data-testid="content-test" title={p.unsaved ? 'DB에 저장된 초안으로 열립니다(저장 안 된 변경은 반영되지 않음)' : '새 탭에서 실제 게임으로(기록 저장 안 함)'}>
          <ExternalLink size={14} />실제 게임에서 테스트
        </a>
        <button className="soft small" onClick={publish} disabled={!!busy || !e?.draft || p.unsaved} data-testid="content-publish" title={p.unsaved ? '저장한 뒤 공개할 수 있습니다' : 'DB 초안을 공개(이 콘텐츠만)'}>
          <Rocket size={14} />공개
        </button>
        <button className="small ghost" onClick={withdraw} disabled={!!busy || !e?.published} data-testid="content-withdraw" title="회원 목록에서 빼기(이력·학습 기록 유지)">
          <EyeOff size={14} />공개 철회
        </button>
        <button className="small ghost" onClick={() => void openHistory()} disabled={!!busy || !e?.hasHistory} data-testid="content-history" title="공개 이력·되돌리기">
          <History size={14} />이력
        </button>
        <button className="small ghost" onClick={discardDraft} disabled={!!busy || !e?.draft} data-testid="content-discard-draft" title="DB 초안 지우기">
          <Trash2 size={14} />초안 삭제
        </button>
        <button className="small ghost danger" onClick={remove} disabled={!!busy} data-testid="content-delete" title="삭제(공개 이력이 있으면 공개 철회 + 초안 정리)">
          <Trash2 size={14} />삭제
        </button>
      </div>
      {!!p.warnings?.length && <p className="hint" data-testid="content-warnings">공개 전에 확인할 것 {p.warnings.length}개: {p.warnings[0]} (초안 저장은 됩니다 — 전체 검사는 공개 때)</p>}
      {result && (
        <div className={`notice ${result.ok ? 'ok' : 'bad'}`} role={result.ok ? 'status' : 'alert'} data-testid="content-result">
          <b>{result.title}</b>
          {result.lines?.filter(Boolean).slice(0, 20).map((l, i) => <div key={i}>{l}</div>)}
        </div>
      )}
      {history && (
        <Modal title={`공개 이력 · ${key}`} onClose={() => setHistory(null)} actions={<button onClick={() => setHistory(null)}>닫기</button>}>
          <ul className="stack" style={{ listStyle: 'none', padding: 0 }} data-testid="content-versions">
            {history.map((h) => (
              <li key={h.version} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <span>
                  <b>버전 {h.version}</b> {h.state === 'published' ? '· 지금 공개' : ''} {h.publishedAt ? `· ${new Date(h.publishedAt).toLocaleString('ko-KR')}` : ''}
                </span>
                {h.state !== 'published' && <button className="small" disabled={!!busy} onClick={() => restore(h.version)}>이 버전으로 되돌리기</button>}
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  )
}
