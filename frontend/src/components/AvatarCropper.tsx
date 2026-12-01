import { Minus, Plus } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

import { clampCrop, CROP_VIEW, cropPhoto, scaleOf, ZOOM_MAX, ZOOM_MIN, type Crop, type LoadedPhoto } from '../features/me/photo'
import { Button } from './Button'

// (CP-005) 사진 영역 조정 — VD-088, UXD-055, AC-176. 프로필 시트 안 단계(회전·필터·비율 변경 없음).
// - 원형 창(240)에 사진을 덮어 보여 주고, 끌어서 위치 이동·확대 1–3배(슬라이더·−/+ 버튼)
// - 키보드: 창에 포커스 → 화살표로 이동(8px), +/− 로 확대·축소
// - '적용' → 512 JPEG data URL을 돌려줌(미리보기, 저장은 시트의 '저장' 때), '취소' → 그대로
type Props = { photo: LoadedPhoto; onCancel: () => void; onApply: (dataUrl: string) => void }

const STEP = 8
const ZOOM_STEP = 0.25

export function AvatarCropper({ photo, onCancel, onApply }: Props) {
  const [crop, setCrop] = useState<Crop>({ zoom: 1, x: 0, y: 0 })
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const drag = useRef<{ id: number; sx: number; sy: number; x: number; y: number } | null>(null)
  const update = (c: Crop) => setCrop(clampCrop(photo, c))
  const s = scaleOf(photo, crop.zoom)

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x: crop.x, y: crop.y }
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    update({ ...crop, x: d.x + e.clientX - d.sx, y: d.y + e.clientY - d.sy })
  }
  const onUp = () => {
    drag.current = null
  }
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, [number, number]> = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }
    const move = moves[e.key]
    if (move) update({ ...crop, x: crop.x + move[0], y: crop.y + move[1] })
    else if (e.key === '+' || e.key === '=') update({ ...crop, zoom: crop.zoom + ZOOM_STEP })
    else if (e.key === '-' || e.key === '_') update({ ...crop, zoom: crop.zoom - ZOOM_STEP })
    else return
    e.preventDefault()
  }
  const apply = async () => {
    setBusy(true)
    setFailed(false)
    try {
      onApply(await cropPhoto(photo, crop))
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-center gap-4" data-testid="avatar-cropper">
      <p className="m-0 text-center text-body text-ink-muted">원 안에 보일 부분을 끌어서 맞춰 주세요</p>
      <div
        role="group"
        tabIndex={0}
        aria-label="사진 위치 조정. 화살표 키로 옮기고 더하기·빼기 키로 확대·축소"
        data-testid="crop-window"
        className="relative shrink-0 cursor-grab touch-none overflow-hidden rounded-full bg-surface outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus active:cursor-grabbing"
        style={{ width: CROP_VIEW, height: CROP_VIEW, boxShadow: '0 0 0 4px var(--color-bg-page), 0 0 0 9999px color-mix(in srgb, var(--color-text-primary) 55%, transparent)' }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={onKey}
      >
        <img
          src={photo.url}
          alt=""
          draggable={false}
          className="pointer-events-none absolute top-1/2 left-1/2 max-w-none"
          style={{ width: photo.width * s, height: photo.height * s, transform: `translate(calc(-50% + ${crop.x}px), calc(-50% + ${crop.y}px))` }}
        />
      </div>
      <div className="flex w-full max-w-[320px] items-center gap-2">
        <Button variant="secondary" size="md" className="w-11 px-0" aria-label="축소" disabled={crop.zoom <= ZOOM_MIN} onClick={() => update({ ...crop, zoom: crop.zoom - ZOOM_STEP })}>
          <Minus aria-hidden />
        </Button>
        <input
          type="range"
          aria-label="확대 배율"
          min={ZOOM_MIN}
          max={ZOOM_MAX}
          step={0.01}
          value={crop.zoom}
          onChange={(e) => update({ ...crop, zoom: Number(e.target.value) })}
          className="h-11 min-w-0 flex-1 accent-action"
        />
        <Button variant="secondary" size="md" className="w-11 px-0" aria-label="확대" disabled={crop.zoom >= ZOOM_MAX} onClick={() => update({ ...crop, zoom: crop.zoom + ZOOM_STEP })}>
          <Plus aria-hidden />
        </Button>
      </div>
      {failed && (
        <p role="alert" className="m-0 text-caption font-bold text-danger-fg">
          사진을 처리하지 못했습니다. 다른 사진을 골라 주세요
        </p>
      )}
      <div className="flex w-full gap-2">
        <Button variant="secondary" className="flex-1" disabled={busy} onClick={onCancel}>
          취소
        </Button>
        <Button className="flex-1" loading={busy} onClick={() => void apply()}>
          적용
        </Button>
      </div>
    </div>
  )
}
