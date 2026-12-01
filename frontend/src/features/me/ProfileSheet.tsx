import { Pencil } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useBlocker } from 'react-router'

import { Avatar } from '../../components/Avatar'
import { AvatarCropper } from '../../components/AvatarCropper'
import { Button } from '../../components/Button'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { NoticeBox } from '../../components/NoticeBox'
import { OverflowMenu } from '../../components/OverflowMenu'
import { ChoiceGrid, SegmentedControl } from '../../components/RadioButtons'
import { Sheet } from '../../components/Sheet'
import { TextField } from '../../components/TextField'
import { useToast } from '../../components/toastContext'
import { isApiError } from '../../lib/api'
import { GRADES, type Gender, type Grade } from '../auth/types'
import { focusFirstError, validatePerson, type PersonErrors } from '../roster/personForm'
import { updateMyProfile, type AvatarChange, type Profile } from './api'
import { base64Of, loadPhoto, PHOTO_ACCEPT, PhotoError, PHOTO_MESSAGES, releasePhoto, type LoadedPhoto } from './photo'

// SCR-122 프로필 수정(SCR-121 위 하단 시트, PC 가운데). US-019, FLOW-007-S2, AC-054·098, UXD-055·067
// - 가입 화면과 같은 입력: 이름, 성별 두 버튼, 급수 8개 버튼(4×2). 현재 값으로 채움
// - 저장 → 시트 닫힘 + 토스트 "저장했습니다"(운영진 명단에도 반영). 실패 → 위쪽 안내 상자, 입력값 유지
// - 바뀐 값이 있는 채로 닫기 → "변경 내용을 버릴까요?"
// (CP-005, C-39, VD-088) 프로필 사진: 위쪽 사진 원 + '사진 선택/변경'·'기본 이미지로'. 고르면 시트 안에서 영역 조정(AvatarCropper).
//   바꾼 사진은 미리보기로만 두고 '저장' 때 이름·성별·급수와 한 요청으로 반영(AC-170–172), 닫으면 버림. 바꿨을 때만 avatar를 보냄
type Props = { profile: Profile; onClose: () => void; onSaved: (p: Profile) => void }
type PhotoDraft = { kind: 'keep' } | { kind: 'set'; dataUrl: string } | { kind: 'remove' }

const REMOVE_NOTICE = '삭제한 사진은 서비스에서 바로 지워지지만, 백업과 이미 내려받은 화면 캐시에는 잠시 남을 수 있습니다'
const PHOTO_SAVE_FAILED = '사진을 저장하지 못했습니다. 다른 사진을 골라 주세요'

export function ProfileSheet({ profile, onClose, onSaved }: Props) {
  const toast = useToast()
  const [name, setName] = useState(profile.name)
  const [gender, setGender] = useState<Gender | null>(profile.gender)
  const [grade, setGrade] = useState<Grade | null>(profile.grade)
  const [errors, setErrors] = useState<PersonErrors>({})
  const [failed, setFailed] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [photo, setPhoto] = useState<PhotoDraft>({ kind: 'keep' })
  const [cropping, setCropping] = useState<LoadedPhoto | null>(null)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const formRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const leaving = useRef(false)
  const original = profile.avatarUrl ?? null
  const preview = photo.kind === 'set' ? photo.dataUrl : photo.kind === 'remove' ? null : original
  const dirty = name !== profile.name || gender !== profile.gender || grade !== profile.grade || photo.kind !== 'keep'
  const blocker = useBlocker(({ currentLocation, nextLocation }) => !leaving.current && dirty && (currentLocation.state as { sheet?: string } | null)?.sheet !== (nextLocation.state as { sheet?: string } | null)?.sheet)

  // 영역 조정에 쓴 임시 주소 정리
  useEffect(() => () => {
    if (cropping) releasePhoto(cropping)
  }, [cropping])

  const pick = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = '' // 같은 파일을 다시 골라도 동작
    if (!file) return
    setPhotoError(null)
    try {
      setCropping(await loadPhoto(file))
    } catch (e) {
      setPhotoError(e instanceof PhotoError ? e.message : PHOTO_MESSAGES.unsupported)
    }
  }

  const removePhoto = () => setPhoto(original ? { kind: 'remove' } : { kind: 'keep' })

  const save = async () => {
    const e = validatePerson({ name, gender, grade, score: null, referrer: '' })
    setErrors(e)
    setFailed(null)
    if (Object.values(e).some(Boolean) || !gender || !grade) return focusFirstError(formRef.current, e)
    setSaving(true)
    const avatar: AvatarChange | undefined = photo.kind === 'set' ? { action: 'set', data: base64Of(photo.dataUrl) } : photo.kind === 'remove' ? { action: 'remove' } : undefined
    try {
      const saved = await updateMyProfile({ name, gender, grade }, avatar)
      leaving.current = true
      onSaved(saved)
      toast('저장했습니다')
      onClose()
    } catch (err) {
      const photoFailed = isApiError(err) && (err.code.startsWith('avatar_') || err.code === 'payload_too_large')
      setFailed(photoFailed ? PHOTO_SAVE_FAILED : '저장하지 못했습니다. 잠시 후 다시 시도해 주세요')
      setSaving(false)
    }
  }

  return (
    <>
      <Sheet
        open
        title="프로필 수정"
        onRequestClose={onClose}
        testId="profile-sheet"
        footer={
          cropping ? undefined : (
            <Button fullWidth loading={saving} onClick={() => void save()}>
              저장
            </Button>
          )
        }
      >
        {cropping ? (
          <AvatarCropper
            photo={cropping}
            onCancel={() => setCropping(null)}
            onApply={(dataUrl) => {
              setPhoto({ kind: 'set', dataUrl })
              setCropping(null)
            }}
          />
        ) : (
          <div ref={formRef} data-scr="SCR-122" data-st={failed || Object.values(errors).some(Boolean) ? 'SCR-122-ST4' : saving ? 'SCR-122-ST2' : 'SCR-122-ST1'} className="flex flex-col gap-5 pt-1">
            {failed && <NoticeBox tone="danger">{failed}</NoticeBox>}
            <div className="flex flex-col items-center gap-3" data-field="photo">
              {/* (CP-005 개선) 사진 원 우측 하단(4–5시)에 원형 연필 버튼(보이는 크기 30, 누름 영역 44). 사진 유무와 관계없이 같은 아이콘, 누르면 기존 선택·변경·기본 이미지로 메뉴 */}
              <div className="relative">
                <Avatar name={name} src={preview} size="lg" />
                <div className="absolute -right-2.5 -bottom-2.5">
                  <OverflowMenu
                    label="프로필 사진 수정"
                    triggerClassName="grid size-11 place-items-center rounded-full outline-none focus-visible:outline-2 focus-visible:outline-focus"
                    icon={
                      <span aria-hidden className="grid size-7.5 place-items-center rounded-full border-2 border-page bg-ink-accent text-page shadow-sheet">
                        <Pencil className="size-3.5" strokeWidth={2.5} />
                      </span>
                    }
                    items={[
                      { label: preview ? '사진 변경' : '사진 선택', onSelect: () => fileRef.current?.click() },
                      ...(preview ? [{ label: '기본 이미지로', onSelect: () => (photo.kind === 'set' ? removePhoto() : setConfirmRemove(true)) }] : []),
                    ]}
                  />
                </div>
              </div>
              <input ref={fileRef} type="file" accept={PHOTO_ACCEPT} className="sr-only" tabIndex={-1} aria-hidden data-testid="photo-input" onChange={(e) => void pick(e.target.files?.[0])} />
              {photoError && (
                <p role="alert" className="m-0 text-center text-caption font-bold text-danger-fg">
                  {photoError}
                </p>
              )}
            </div>
            <div data-field="name">
              <TextField label="이름" name="name" autoComplete="name" value={name} onChange={(e) => { setName(e.target.value); setErrors((x) => ({ ...x, name: undefined })) }} error={errors.name} />
            </div>
            <div data-field="gender">
              <SegmentedControl label="성별" options={['남', '여'] as const} value={gender} onChange={(v) => { setGender(v); setErrors((x) => ({ ...x, gender: undefined })) }} error={errors.gender} />
            </div>
            <div data-field="grade">
              <ChoiceGrid label="급수" kind="grade" options={GRADES} value={grade} onChange={(v) => { setGrade(v); setErrors((x) => ({ ...x, grade: undefined })) }} error={errors.grade} />
            </div>
          </div>
        )}
      </Sheet>
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="프로필 사진을 기본 이미지로 바꿀까요?"
        description={`'저장'을 누르면 반영됩니다. ${REMOVE_NOTICE}`}
        tone="danger"
        confirmLabel="기본 이미지로"
        onConfirm={removePhoto}
      />
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(o) => !o && blocker.state === 'blocked' && blocker.reset()}
        title="변경 내용을 버릴까요?"
        tone="danger"
        confirmLabel="버리기"
        cancelLabel="계속 수정"
        onConfirm={() => {
          if (blocker.state === 'blocked') blocker.proceed()
        }}
      />
    </>
  )
}
