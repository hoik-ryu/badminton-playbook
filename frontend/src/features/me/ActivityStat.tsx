import { Info } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useRef, useState, type ReactNode } from 'react'

// (CP-005) 마이페이지 '나의 활동' 한 칸: 아이콘 · 항목명(+ 정보 아이콘) · 핵심 수치 3줄만. 보조 정보는 팝오버(radix-ui Popover)로.
// - 칸 전체가 버튼: 누르거나 터치하면 열고 닫음, Enter·Space도 같음. 바깥을 누르거나 Esc면 닫힘(Radix)
// - PC: 마우스를 올리면 열리고 벗어나면 닫힘(누르면 고정), 키보드 포커스로도 열림
// - 팝오버는 포털에 떠서 카드 높이·주변 배치가 바뀌지 않음. 포커스는 칸 버튼에 그대로 둠(내용은 읽기 전용)
type Props = { testId: string; icon: ReactNode; label: string; value: ReactNode; title: string; children: ReactNode }

const focusVisible = (el: HTMLElement) => {
  try {
    return el.matches(':focus-visible')
  } catch {
    return false
  }
}

export function ActivityStat({ testId, icon, label, value, title, children }: Props) {
  const [open, setOpen] = useState(false)
  const byHover = useRef(false) // 마우스 올림·키보드 포커스로 열린 상태(누르면 고정)
  return (
    <Popover.Root open={open} onOpenChange={(o) => { byHover.current = false; setOpen(o) }}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="mp-stat"
          data-testid={testId}
          onPointerEnter={(e) => {
            if (e.pointerType !== 'mouse' || open) return
            byHover.current = true
            setOpen(true)
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse' && byHover.current) {
              byHover.current = false
              setOpen(false)
            }
          }}
          onClick={(e) => {
            if (byHover.current) {
              e.preventDefault() // 올려서 열린 것을 누르면 닫지 않고 고정
              byHover.current = false
            }
          }}
          onFocus={(e) => {
            if (open || !focusVisible(e.currentTarget)) return
            byHover.current = true // 키보드 포커스로 열린 것도 Enter·Space로 닫지 않고 고정
            setOpen(true)
          }}
          onBlur={() => setOpen(false)}
        >
          {icon}
          <span className="mp-stat-label">
            {label}
            <Info aria-hidden className="mp-stat-info" />
          </span>
          <span className="mp-stat-value">{value}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="center"
          sideOffset={6}
          collisionPadding={12}
          aria-label={title}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className="mp-pop z-50 w-[min(260px,calc(100vw-32px))] rounded-md border border-line bg-page p-3 text-body text-ink shadow-sheet"
          data-testid={`${testId}-info`}
        >
          <p className="m-0 mb-1 font-bold">{title}</p>
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
