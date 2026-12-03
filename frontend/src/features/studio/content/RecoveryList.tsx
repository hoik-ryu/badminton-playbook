import { RotateCcw } from 'lucide-react'

import type { RecoveryItem } from './recovery'

// (CP-012, AC-218·219) 브라우저 임시 복구 데이터 목록 — 두 탭 공통. 자동으로 적용하지 않고 소유자가 고를 때만 편집 화면에 올림.
export function RecoveryList({ items, inDb, onApply, onDrop }: { items: RecoveryItem[]; inDb: (key: string) => boolean; onApply: (it: RecoveryItem) => void; onDrop: (it: RecoveryItem) => void }) {
  if (!items.length) return null
  return (
    <div className="note warn stack" data-testid="recovery-list">
      <b>브라우저 임시 복구 데이터 {items.length}개 — 자동으로 적용하지 않았습니다</b>
      {items.map((it) => (
        <div key={it.key} className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-recovery={it.key}>
          <span style={{ flex: 1, minWidth: 120 }}>
            {it.title ?? it.key} <span className="muted">{it.key}{inDb(it.key) ? '' : ' · DB에 없음'}{it.at ? ` · ${new Date(it.at).toLocaleString('ko-KR')}` : ''}</span>
          </span>
          <button className="small" onClick={() => onApply(it)}><RotateCcw size={13} />적용</button>
          <button className="small ghost" onClick={() => onDrop(it)}>버리기</button>
        </div>
      ))}
    </div>
  )
}
