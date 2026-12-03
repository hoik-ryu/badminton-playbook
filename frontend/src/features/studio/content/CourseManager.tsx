import { ArrowDown, ArrowUp, Plus, Rocket, Trash2 } from 'lucide-react'
import { useState } from 'react'

import { Modal } from '../editor/ui'
import { coursesOf, deleteCourse, errorLines, publishCourses, saveCourse, type CourseRow, type Overview } from './api'
import { STATUS_LABEL, STATUS_TONE, statusKeys } from './status'
import type { Result } from './ContentPanel'

// (CP-012, AC-214·216, C-47) 과정 관리 — 두 탭 공통. 과정(이름·순서·코트 분할·출시·숨김)은 등록부 DB 초안에 바로 저장되고,
// '과정 공개'로만 회원 화면에 반영됩니다(스테이지 공개와 따로). 스테이지가 있는 과정은 지울 수 없습니다(서버 확인).
const GRIDS: [string, string][] = [['grid-2x3', '6칸(2×3)'], ['grid-3x3', '9칸(3×3)'], ['grid-5x3', '15칸(5×3)']]

export function CourseManager({ overview, refresh, onClose }: { overview: Overview | null; refresh: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [adding, setAdding] = useState({ id: '', name: '' })
  const reg = overview?.contents.registry
  const courses = coursesOf(overview)
  const keys = statusKeys({ entry: reg, unsaved: false, recovery: false })
  const draftHash = reg?.draft?.hash ?? null

  const act = async (title: string, fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
      setResult({ ok: true, title })
    } catch (e) {
      setResult({ ok: false, title: `${title.replace(/했습니다.*$/, '')}하지 못했습니다(DB는 그대로)`, lines: errorLines(e) })
    } finally {
      await refresh().catch(() => undefined)
      setBusy(false)
    }
  }
  const patch = (c: CourseRow, fields: Partial<Omit<CourseRow, 'id'>>, title = `과정을 저장했습니다 · ${c.name}`) => void act(title, () => saveCourse(c.id, fields, draftHash))
  const swap = (i: number, d: -1 | 1) => {
    const a = courses[i]
    const b = courses[i + d]
    if (!a || !b) return
    void act('순서를 바꿨습니다', async () => {
      const r = await saveCourse(a.id, { order: b.order }, draftHash)
      await saveCourse(b.id, { order: a.order }, r.hash)
    })
  }
  const add = () => {
    const id = adding.id.trim()
    const name = adding.name.trim()
    if (!/^[a-z]{2,16}$/.test(id) || !name) return setResult({ ok: false, title: '과정 ID는 영문 소문자 2–16자, 이름은 필수입니다' })
    void act(`과정을 만들었습니다 · ${name}`, async () => {
      await saveCourse(id, { name, grid: 'grid-3x3' }, draftHash)
      setAdding({ id: '', name: '' })
    })
  }
  const remove = (c: CourseRow) => {
    if (!window.confirm(`과정 「${c.name}」을(를) 지울까요?\n스테이지가 하나라도 있으면 지워지지 않습니다. 과정 공개 전까지 회원 화면은 그대로입니다.`)) return
    void act(`과정을 지웠습니다 · ${c.name}`, () => deleteCourse(c.id, draftHash))
  }
  const publish = () => {
    if (!draftHash) return
    if (!window.confirm('과정 정보(이름·순서·분할·출시·숨김)를 공개할까요?\n스테이지 내용·다른 초안은 함께 공개되지 않습니다.')) return
    void act('과정 정보를 공개했습니다', () => publishCourses(draftHash))
  }

  return (
    <Modal title="과정 관리" onClose={onClose} actions={<><button className="soft" onClick={publish} disabled={busy || !draftHash} data-testid="course-publish"><Rocket size={14} />과정 공개</button><button onClick={onClose}>닫기</button></>}>
      <div className="row" style={{ gap: 4, flexWrap: 'wrap' }} data-testid="course-status">
        {keys.filter((k) => k !== 'local').map((k) => <span key={k} className={`badge ${STATUS_TONE[k]}`}>{k === 'draft' ? '과정 초안 저장됨' : STATUS_LABEL[k]}</span>)}
        {!reg && <span className="badge gray">과정 없음</span>}
      </div>
      <div className="muted">고친 내용은 바로 DB 초안에 저장됩니다. 회원 화면에는 「과정 공개」 뒤에 반영됩니다.</div>
      <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }} data-testid="course-list">
        {courses.map((c, i) => (
          <li key={c.id} className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-course={c.id}>
            <input type="text" defaultValue={c.name} aria-label={`${c.id} 이름`} style={{ width: 120 }} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.name) patch(c, { name: v }) }} />
            <span className="muted">{c.id}</span>
            <select value={c.grid} aria-label={`${c.id} 분할`} onChange={(e) => patch(c, { grid: e.target.value })} disabled={busy}>
              {GRIDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <label className="inline"><input type="checkbox" checked={c.released} onChange={(e) => patch(c, { released: e.target.checked })} disabled={busy} /> 출시</label>
            <label className="inline"><input type="checkbox" checked={!!c.hidden} onChange={(e) => patch(c, { hidden: e.target.checked })} disabled={busy} /> 숨김</label>
            <label className="inline"><input type="checkbox" checked={c.guided} onChange={(e) => patch(c, { guided: e.target.checked })} disabled={busy} /> 안내형</label>
            <button className="icon ghost small" aria-label="위로" onClick={() => swap(i, -1)} disabled={busy || i === 0}><ArrowUp size={13} /></button>
            <button className="icon ghost small" aria-label="아래로" onClick={() => swap(i, 1)} disabled={busy || i === courses.length - 1}><ArrowDown size={13} /></button>
            <button className="icon ghost small danger" aria-label={`${c.name} 삭제`} onClick={() => remove(c)} disabled={busy}><Trash2 size={13} /></button>
          </li>
        ))}
        {!courses.length && <li className="muted">과정이 없습니다. 아래에서 새 과정을 만드세요.</li>}
      </ul>
      <div className="row" style={{ gap: 6 }}>
        <input type="text" placeholder="과정 ID(영문 소문자)" aria-label="새 과정 ID" value={adding.id} onChange={(e) => setAdding({ ...adding, id: e.target.value })} style={{ width: 150 }} />
        <input type="text" placeholder="과정 이름" aria-label="새 과정 이름" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} style={{ width: 140 }} />
        <button className="small" onClick={add} disabled={busy} data-testid="course-add"><Plus size={13} />과정 추가</button>
      </div>
      {result && (
        <div className={`notice ${result.ok ? 'ok' : 'bad'}`} role={result.ok ? 'status' : 'alert'} data-testid="course-result">
          <b>{result.title}</b>
          {result.lines?.map((l, i) => <div key={i}>{l}</div>)}
        </div>
      )}
    </Modal>
  )
}
