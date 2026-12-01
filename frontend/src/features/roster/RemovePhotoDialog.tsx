import { AlertDialog } from 'radix-ui'
import { useState } from 'react'

import { Button } from '../../components/Button'
import { TextField } from '../../components/TextField'
import { isApiError } from '../../lib/api'
import { eulReul } from '../../lib/josa'
import { removeMemberAvatar } from './api'

// (CP-005, AC-175, SCR-212, VD-088) 운영진 프로필 사진 삭제 확인 창 — 이유 필수(감사 기록). 공통 확인 창과 같은 표현에 이유 입력칸만 더함.
// 권한 범위(운영진→회원, 슈퍼 관리자→운영진·회원)는 서버가 판단: 밖이면 403 → 창 안에 안내
type Props = { open: boolean; memberId: string; memberName: string; onOpenChange: (o: boolean) => void; onRemoved: () => void }

export function RemovePhotoDialog({ open, memberId, memberName, onOpenChange, onRemoved }: Props) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const close = (o: boolean) => {
    if (pending) return
    if (!o) {
      setReason('')
      setError(null)
      setFailed(null)
    }
    onOpenChange(o)
  }
  const run = async () => {
    if (!reason.trim()) return setError('삭제 이유를 입력해 주세요')
    setPending(true)
    setFailed(null)
    try {
      await removeMemberAvatar(memberId, reason.trim())
      setPending(false)
      setReason('')
      onRemoved()
      onOpenChange(false)
    } catch (err) {
      setPending(false)
      setFailed(
        isApiError(err) && err.status === 403
          ? '이 회원의 사진은 지울 수 없습니다'
          : isApiError(err) && err.status === 404
            ? '이미 삭제된 사진입니다'
            : '삭제하지 못했습니다. 잠시 후 다시 시도해 주세요',
      )
    }
  }

  return (
    <AlertDialog.Root open={open} onOpenChange={close}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-ink/50" />
        <AlertDialog.Content data-tone="danger" data-testid="remove-photo-dialog" className="fixed top-1/2 left-1/2 z-50 flex w-[min(calc(100%-32px),400px)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-md bg-page p-5 shadow-sheet">
          <AlertDialog.Title className="m-0 text-title font-bold text-ink">{eulReul(`${memberName}님의 프로필 사진`)} 삭제할까요?</AlertDialog.Title>
          <AlertDialog.Description className="m-0 text-body text-ink-muted">삭제 이유는 기록으로 남습니다. 삭제한 사진은 서비스에서 바로 지워지지만, 백업과 이미 내려받은 화면 캐시에는 잠시 남을 수 있습니다</AlertDialog.Description>
          <TextField
            label="삭제 이유"
            name="reason"
            value={reason}
            maxLength={200}
            onChange={(e) => {
              setReason(e.target.value)
              setError(null)
            }}
            error={error ?? undefined}
          />
          {failed && (
            <p role="alert" className="m-0 text-caption font-bold text-danger-fg">
              {failed}
            </p>
          )}
          <div className="mt-2 flex gap-2">
            <AlertDialog.Cancel asChild>
              <Button variant="secondary" className="flex-1" disabled={pending}>
                취소
              </Button>
            </AlertDialog.Cancel>
            <Button variant="danger" className="flex-1" loading={pending} onClick={() => void run()}>
              삭제
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
