// (CP-011, AC-209) Studio 단계 편집기 입력 부품 — JSON 없이 폼으로 동작·타격·강조·보기·문제를 편집.
// 기술·대형·강조는 프리셋(게임과 같은 표)에서 고르고 값은 고칠 수 있음. 문제 유형마다 필요한 항목만 보임.
import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'

import { AREAS, FORMATIONS, PLAYER_KO } from '../../tutorial/lesson/areas'
import { heightAtNet, PRESETS, presetShot, TECHNIQUES, trajOf } from '../../tutorial/lesson/shots'
import type { Action, ActionKind, Checkpoint, Choice, ChoiceMedia, Highlight, PlayerId, Pt, ShotSpec, Technique, Tone } from '../../tutorial/lesson/types'
import { ACTION_LABEL, TECHNIQUE_LABEL } from '../../tutorial/lesson/types'
import { clone, move, newAction, row, uid } from './model'

const box: CSSProperties = { border: '1px solid var(--border-soft)', borderRadius: 8, padding: 8, display: 'flex', flexDirection: 'column', gap: 6, background: 'var(--card)' }
const PLAYERS: PlayerId[] = ['me', 'partner', 'oppA', 'oppB']

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="muted">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}
export function Text({ value, onChange, area, placeholder, testid }: { value: string | undefined; onChange: (v: string) => void; area?: boolean; placeholder?: string; testid?: string }) {
  return area ? (
    <textarea value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} data-testid={testid} />
  ) : (
    <input type="text" value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} data-testid={testid} />
  )
}
export function NumIn({ value, onChange, step = 0.01, min, max, w = 72, label }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; w?: number; label?: string }) {
  return (
    <input type="number" aria-label={label} value={Number.isFinite(value) ? value : ''} step={step} min={min} max={max} style={{ width: w }}
      onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(v) }} />
  )
}
export function Sel<T extends string>({ value, options, onChange, label, testid }: { value: T; options: [T, string][]; onChange: (v: T) => void; label?: string; testid?: string }) {
  return (
    <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value as T)} data-testid={testid}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  )
}
export function PtIn({ value, onChange, label }: { value: Pt; onChange: (p: Pt) => void; label: string }) {
  return (
    <span style={row} title="정규화 좌표: x 0 왼쪽 → 1 오른쪽, y 0 상대 뒤 → 0.5 네트 → 1 우리 뒤">
      <span className="muted">{label}</span>
      x <NumIn label={`${label} x`} value={value.x} onChange={(x) => onChange({ ...value, x })} min={-0.2} max={1.2} w={64} />
      y <NumIn label={`${label} y`} value={value.y} onChange={(y) => onChange({ ...value, y })} min={-0.2} max={1.2} w={64} />
    </span>
  )
}
/** 목록 행 도구: 위·아래·복제·삭제 */
export function RowTools({ i, n, onMove, onDup, onDel }: { i: number; n: number; onMove: (d: -1 | 1) => void; onDup?: () => void; onDel: () => void }) {
  return (
    <span style={{ ...row, marginLeft: 'auto' }}>
      <button className="icon ghost small" disabled={i === 0} onClick={() => onMove(-1)} aria-label="위로"><ArrowUp size={13} /></button>
      <button className="icon ghost small" disabled={i === n - 1} onClick={() => onMove(1)} aria-label="아래로"><ArrowDown size={13} /></button>
      {onDup && <button className="icon ghost small" onClick={onDup} aria-label="복제"><Copy size={13} /></button>}
      <button className="icon ghost small danger" onClick={onDel} aria-label="삭제"><Trash2 size={13} /></button>
    </span>
  )
}

const techOpts: [Technique | '', string][] = [['', '사용자 정의(이름 없음)'], ...TECHNIQUES.map((t) => [t, TECHNIQUE_LABEL[t]] as [Technique, string])]

/** 타격: 기술 프리셋(값 채움) + 출발·도착·궤적 값. 네트 통과 높이를 바로 보여 줌 */
export function ShotEditor({ value, onChange, mirrorable = true }: { value: ShotSpec; onChange: (s: ShotSpec) => void; mirrorable?: boolean }) {
  const r = value.traj
  const net = heightAtNet(value)
  const setTech = (t: Technique | '') => {
    if (!t) return onChange({ ...value, technique: null })
    const ours = value.from.y > 0.5
    const p = presetShot(t, value.from.x)
    onChange(ours ? { ...p, from: { ...p.from, x: value.from.x }, to: { ...p.to, x: value.to.x } } : { ...p, from: { x: value.from.x, y: 1 - p.from.y }, to: { x: value.to.x, y: 1 - p.to.y } })
  }
  return (
    <div style={box} data-testid="shot-editor">
      <span style={row}>
        <span className="muted">기술</span>
        <Sel value={(value.technique ?? '') as Technique | ''} options={techOpts} onChange={setTech} label="기술" />
        {value.technique && <button className="small ghost" onClick={() => onChange({ ...value, traj: trajOf(value.technique!) })} title="이 기술의 기본 궤적 값으로">프리셋 값</button>}
        {mirrorable && <button className="small ghost" onClick={() => onChange({ ...value, from: { x: 1 - value.from.x, y: 1 - value.from.y }, to: { x: 1 - value.to.x, y: 1 - value.to.y } })} title="우리 편 ↔ 상대 편">방향 뒤집기</button>}
        <span className={`badge ${net == null ? 'gray' : net > 1.524 ? 'ok' : 'e'}`}>{net == null ? '네트 안 지남' : `네트 위 ${net.toFixed(2)}m`}</span>
      </span>
      <PtIn label="출발" value={value.from} onChange={(from) => onChange({ ...value, from })} />
      <PtIn label="도착" value={value.to} onChange={(to) => onChange({ ...value, to })} />
      <span style={row}>
        <span className="muted">타점</span><NumIn label="타점 높이" value={r.h0} onChange={(h0) => onChange({ ...value, traj: { ...r, h0 } })} step={0.05} min={0} max={4.5} w={60} />m
        <span className="muted">정점 조절</span><NumIn label="조절점 높이" value={r.ch} onChange={(ch) => onChange({ ...value, traj: { ...r, ch } })} step={0.1} min={0} max={16} w={60} />m
        <span className="muted">위치</span><NumIn label="조절점 위치" value={r.cf} onChange={(cf) => onChange({ ...value, traj: { ...r, cf } })} step={0.025} min={0.02} max={0.98} w={60} />
        <span className="muted">도착 높이</span><NumIn label="도착 높이" value={r.h1} onChange={(h1) => onChange({ ...value, traj: { ...r, h1 } })} step={0.05} min={0} max={4.5} w={60} />m
        <span className="muted">시간</span><NumIn label="비행 시간" value={r.ms} onChange={(ms) => onChange({ ...value, traj: { ...r, ms } })} step={50} min={100} max={6000} w={70} />ms
        <Sel value={r.ease} options={[['out', '감속'], ['linear', '일정']]} onChange={(ease) => onChange({ ...value, traj: { ...r, ease } })} label="속도 변화" />
      </span>
      {value.technique && <span className="hint">{PRESETS[value.technique].note}</span>}
    </div>
  )
}

const ACTION_KINDS = Object.keys(ACTION_LABEL) as ActionKind[]
/** 단계에 들어가면 재생할 동작 목록(배치·자동 이동·자동 타격·셔틀·점수·서브권·서브 위치·대기) */
export function ActionsEditor({ value, onChange, title = '재생할 동작' }: { value: Action[]; onChange: (a: Action[]) => void; title?: string }) {
  const set = (i: number, a: Action) => onChange(value.map((x, k) => (k === i ? a : x)))
  return (
    <div className="stack" data-testid="actions-editor">
      <span style={row}>
        <b>{title}</b>
        <span className="hint">위에서부터 차례로 재생 · 「앞과 함께」면 동시에</span>
        <select aria-label="동작 추가" value="" onChange={(e) => { if (e.target.value) onChange([...value, newAction(e.target.value as ActionKind)]) }} data-testid="add-action">
          <option value="">+ 동작 추가</option>
          {ACTION_KINDS.map((k) => <option key={k} value={k}>{ACTION_LABEL[k]}</option>)}
        </select>
      </span>
      {value.map((a, i) => (
        <div key={i} style={box} data-action={a.t}>
          <span style={row}>
            <b>{i + 1}. {ACTION_LABEL[a.t]}</b>
            <label className="inline"><input type="checkbox" checked={!!a.withPrev} disabled={i === 0} onChange={(e) => set(i, { ...a, withPrev: e.target.checked })} /> 앞과 함께</label>
            <span className="muted">지연</span><NumIn label="지연" value={a.delayMs ?? 0} onChange={(delayMs) => set(i, { ...a, delayMs })} step={50} min={0} w={64} />
            <RowTools i={i} n={value.length} onMove={(d) => onChange(move(value, i, d))} onDup={() => onChange([...value.slice(0, i + 1), clone(a), ...value.slice(i + 1)])} onDel={() => onChange(value.filter((_, k) => k !== i))} />
          </span>
          <ActionBody a={a} set={(x) => set(i, x)} />
        </div>
      ))}
    </div>
  )
}

function ActionBody({ a, set }: { a: Action; set: (a: Action) => void }) {
  const ms = 'ms' in a ? <span style={row}><span className="muted">시간</span><NumIn label="시간" value={a.ms} onChange={(v) => set({ ...a, ms: v } as Action)} step={50} min={0} max={20000} />ms</span> : null
  switch (a.t) {
    case 'setup':
      return (
        <>
          <span style={row}>
            <span className="muted">대형 프리셋</span>
            <select aria-label="대형 프리셋" value="" onChange={(e) => { const f = FORMATIONS[e.target.value]; if (f) set({ ...a, players: { ...a.players, me: f.me, partner: f.partner } }) }}>
              <option value="">고르기…</option>
              {Object.entries(FORMATIONS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
            </select>
            {ms}
          </span>
          {PLAYERS.map((p) => (
            <span key={p} style={row}>
              <label className="inline"><input type="checkbox" checked={!!a.players[p]} onChange={(e) => { const players = { ...a.players }; if (e.target.checked) players[p] = p === 'me' || p === 'partner' ? { x: 0.5, y: 0.75 } : { x: 0.5, y: 0.25 }; else delete players[p]; set({ ...a, players }) }} /> {PLAYER_KO[p]}</label>
              {a.players[p] && <PtIn label="" value={a.players[p]!} onChange={(v) => set({ ...a, players: { ...a.players, [p]: v } })} />}
            </span>
          ))}
        </>
      )
    case 'move':
      return <span style={row}><Sel value={a.player} options={PLAYERS.map((p) => [p, PLAYER_KO[p]])} onChange={(player) => set({ ...a, player })} label="선수" /><PtIn label="도착" value={a.to} onChange={(to) => set({ ...a, to })} />{ms}</span>
    case 'shot':
      return (
        <>
          <span style={row}>
            <span className="muted">치는 선수</span><Sel value={(a.hitter ?? '') as PlayerId | ''} options={[['', '없음'], ...PLAYERS.map((p) => [p, PLAYER_KO[p]] as [PlayerId, string])]} onChange={(h) => set({ ...a, hitter: h || null })} label="치는 선수" />
            <span className="muted">끝나면</span><Sel value={a.after} options={[['grounded', '바닥에 떨어짐'], ['receivable', '받을 수 있게 멈춤']]} onChange={(after) => set({ ...a, after })} label="끝나면" />
          </span>
          <ShotEditor value={a.shot} onChange={(shot) => set({ ...a, shot })} />
        </>
      )
    case 'shuttle':
      return <span style={row}><PtIn label="위치" value={a.at} onChange={(at) => set({ ...a, at })} /><span className="muted">높이</span><NumIn label="높이" value={a.h} onChange={(h) => set({ ...a, h })} step={0.1} />m<Sel value={a.status} options={[['ready', '준비'], ['receivable', '받을 수 있음'], ['down', '바닥']]} onChange={(status) => set({ ...a, status })} label="상태" />{ms}</span>
    case 'score':
      return (
        <span style={row}>
          <span className="muted">우리</span><NumIn label="우리 점수" value={a.score.us} onChange={(us) => set({ ...a, score: { ...a.score, us } })} step={1} min={0} max={30} w={56} />
          <span className="muted">상대</span><NumIn label="상대 점수" value={a.score.them} onChange={(them) => set({ ...a, score: { ...a.score, them } })} step={1} min={0} max={30} w={56} />
          <span className="muted">서브권</span><Sel value={a.score.serving} options={[['us', '우리'], ['them', '상대']]} onChange={(serving) => set({ ...a, score: { ...a.score, serving } })} label="서브권" />
          <span className="muted">우리 오른쪽 서비스 코트</span><Sel value={a.score.usRight} options={[['me', '나'], ['partner', '파트너']]} onChange={(usRight) => set({ ...a, score: { ...a.score, usRight } })} label="우리 오른쪽" />
          <span className="muted">상대 오른쪽</span><Sel value={a.score.themRight} options={[['oppA', '상대 A'], ['oppB', '상대 B']]} onChange={(themRight) => set({ ...a, score: { ...a.score, themRight } })} label="상대 오른쪽" />
        </span>
      )
    case 'rally':
      return <span style={row}><span className="muted">랠리를 이긴 팀</span><Sel value={a.winner} options={[['us', '우리'], ['them', '상대']]} onChange={(winner) => set({ ...a, winner })} label="이긴 팀" /><span className="hint">점수·서브권·서버 좌우를 복식 규칙으로 계산</span></span>
    case 'servePos':
      return <span style={row}><span className="hint">지금 점수로 서버·리시버와 파트너를 서브 자리에 세움</span>{ms}</span>
    case 'wait':
      return ms
  }
}

const TONE_OPTS: [Tone, string][] = [['mint', '민트(범위·담당)'], ['blue', '파랑(구간)'], ['warn', '주의'], ['danger', '틀린 범위']]
/** 코트 강조: 프리셋 영역 또는 사용자 정의 사각형 */
export function HighlightsEditor({ value, onChange }: { value: Highlight[]; onChange: (h: Highlight[]) => void }) {
  const set = (i: number, h: Highlight) => onChange(value.map((x, k) => (k === i ? h : x)))
  return (
    <div className="stack">
      <span style={row}><b>코트 강조</b><button className="small soft" onClick={() => onChange([...value, { area: 'our_half', tone: 'mint' }])}><Plus size={13} />강조 추가</button></span>
      {value.map((h, i) => (
        <div key={i} style={box}>
          <span style={row}>
            <select aria-label="영역" value={h.area ?? '__custom'} onChange={(e) => set(i, e.target.value === '__custom' ? { ...h, area: null, rect: h.rect ?? { x0: 0.3, y0: 0.6, x1: 0.7, y1: 0.8 } } : { ...h, area: e.target.value })}>
              {Object.entries(AREAS).map(([k, a]) => <option key={k} value={k}>{a.label}</option>)}
              <option value="__custom">사용자 정의 사각형</option>
            </select>
            <Sel value={h.tone} options={TONE_OPTS} onChange={(tone) => set(i, { ...h, tone })} label="색" />
            <Text value={h.label} onChange={(label) => set(i, { ...h, label: label || undefined })} placeholder="이름표(선택)" />
            <label className="inline"><input type="checkbox" checked={!!h.dashed} onChange={(e) => set(i, { ...h, dashed: e.target.checked })} /> 점선</label>
            <RowTools i={i} n={value.length} onMove={(d) => onChange(move(value, i, d))} onDel={() => onChange(value.filter((_, k) => k !== i))} />
          </span>
          {!h.area && h.rect && (
            <span style={row}>
              {(['x0', 'y0', 'x1', 'y1'] as const).map((k) => <span key={k} style={row}>{k}<NumIn label={k} value={h.rect![k]} onChange={(v) => set(i, { ...h, rect: { ...h.rect!, [k]: v } })} w={60} /></span>)}
            </span>
          )}
        </div>
      ))}
    </div>
  )
}

const MEDIA_OPTS: [ChoiceMedia, string][] = [['text', '글'], ['trajectory', '궤적 카드'], ['formation', '대형 카드'], ['area', '코트 영역']]
/** 보기 목록(정답 표시·보기별 해설·표현 방식). single=true면 정답 하나만 */
export function ChoicesEditor({ choices, answer, onChange, single, media = true }: { choices: Choice[]; answer: string[]; onChange: (c: Choice[], a: string[]) => void; single: boolean; media?: boolean }) {
  const set = (i: number, c: Choice) => {
    const old = choices[i]!.id
    onChange(choices.map((x, k) => (k === i ? c : x)), answer.map((a) => (a === old ? c.id : a)))
  }
  const toggle = (id: string) => onChange(choices, single ? [id] : answer.includes(id) ? answer.filter((a) => a !== id) : [...answer, id])
  return (
    <div className="stack" data-testid="choices-editor">
      <span style={row}><b>보기</b><span className="hint">{single ? '정답 하나' : '정답 여러 개(모두 골라야 정답, 일부만 고르면 근접)'}</span>
        <button className="small soft" onClick={() => onChange([...choices, { id: uid('c').slice(-6), label: `보기 ${choices.length + 1}`, media: 'text' }], answer)}><Plus size={13} />보기 추가</button>
      </span>
      {choices.map((c, i) => (
        <div key={i} style={box}>
          <span style={row}>
            <label className="inline"><input type={single ? 'radio' : 'checkbox'} checked={answer.includes(c.id)} onChange={() => toggle(c.id)} aria-label={`${c.label || c.id} 정답`} /> 정답</label>
            <input type="text" value={c.id} aria-label="보기 ID" style={{ width: 90 }} onChange={(e) => set(i, { ...c, id: e.target.value.trim() })} />
            <Text value={c.label} onChange={(label) => set(i, { ...c, label })} placeholder="보기 글" />
            {media && <Sel value={c.media} options={MEDIA_OPTS} onChange={(m) => set(i, { ...c, media: m, ...(m === 'trajectory' && !c.shot ? { shot: presetShot('drop') } : {}), ...(m === 'formation' && !c.formation ? { formation: { me: FORMATIONS.attack!.me, partner: FORMATIONS.attack!.partner } } : {}), ...(m === 'area' && !c.area ? { area: { area: 'our_front', tone: 'mint' as Tone } } : {}) })} label="표현" />}
            <RowTools i={i} n={choices.length} onMove={(d) => onChange(move(choices, i, d), answer)} onDel={() => onChange(choices.filter((_, k) => k !== i), answer.filter((a) => a !== c.id))} />
          </span>
          <Text value={c.feedback} onChange={(feedback) => set(i, { ...c, feedback: feedback || undefined })} placeholder="이 보기를 골랐을 때 해설(선택 — 판정 뒤에만 보임)" />
          {c.media === 'trajectory' && c.shot && <ShotEditor value={c.shot} onChange={(shot) => set(i, { ...c, shot })} />}
          {c.media === 'formation' && c.formation && (
            <span style={row}>
              <select aria-label="대형 프리셋" value="" onChange={(e) => { const f = FORMATIONS[e.target.value]; if (f) set(i, { ...c, formation: { me: f.me, partner: f.partner } }) }}>
                <option value="">대형 프리셋…</option>
                {Object.entries(FORMATIONS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
              </select>
              {c.formation.me && <PtIn label="나" value={c.formation.me} onChange={(me) => set(i, { ...c, formation: { ...c.formation, me } })} />}
              {c.formation.partner && <PtIn label="파트너" value={c.formation.partner} onChange={(partner) => set(i, { ...c, formation: { ...c.formation, partner } })} />}
            </span>
          )}
          {c.media === 'area' && c.area && <HighlightsEditor value={[c.area]} onChange={(h) => set(i, { ...c, area: h[0] ?? c.area })} />}
        </div>
      ))}
    </div>
  )
}

export function CheckpointsEditor({ value, onChange }: { value: Checkpoint[]; onChange: (c: Checkpoint[]) => void }) {
  const set = (i: number, c: Checkpoint) => onChange(value.map((x, k) => (k === i ? c : x)))
  return (
    <div className="stack" data-testid="checkpoints-editor">
      <span style={row}><b>확인 지점</b><span className="hint">지점마다 동작을 이어서 재생한 뒤 묻고 판정·해설(모든 지점 첫 정답일 때만 1점)</span>
        <button className="small soft" onClick={() => onChange([...value, { id: uid('cp').slice(-6), prompt: '질문', actions: [], choices: [{ id: 'c1', label: '보기 1', media: 'text' }, { id: 'c2', label: '보기 2', media: 'text' }], answer: ['c1'], feedback: { correct: '맞아요', wrong: '아니에요' } }])}><Plus size={13} />지점 추가</button>
      </span>
      {value.map((c, i) => (
        <div key={i} style={box}>
          <span style={row}><b>{i + 1}번 지점</b><RowTools i={i} n={value.length} onMove={(d) => onChange(move(value, i, d))} onDel={() => onChange(value.filter((_, k) => k !== i))} /></span>
          <Field label="질문"><Text value={c.prompt} onChange={(prompt) => set(i, { ...c, prompt })} /></Field>
          <ActionsEditor title="이 지점까지 재생할 동작" value={c.actions} onChange={(actions) => set(i, { ...c, actions })} />
          <ChoicesEditor choices={c.choices} answer={c.answer} single media={false} onChange={(choices, answer) => set(i, { ...c, choices, answer })} />
          <span style={row}>
            <Field label="맞혔을 때 해설"><Text value={c.feedback.correct} onChange={(correct) => set(i, { ...c, feedback: { ...c.feedback, correct } })} /></Field>
            <Field label="틀렸을 때 해설"><Text value={c.feedback.wrong} onChange={(wrong) => set(i, { ...c, feedback: { ...c.feedback, wrong } })} /></Field>
          </span>
        </div>
      ))}
    </div>
  )
}

