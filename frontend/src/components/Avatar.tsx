import { useState } from 'react'

// CMP-057 Avatar — UX Spec r10 04, DD r13 VD-076, (CP-005) 개정: 프로필 사진(원 가득) 또는 셔틀콕 기본 이미지.
// - 사진이 없거나(null·게스트) 불러오지 못하면(onError) 셔틀콕 기본 이미지(C-39, AC-176)
// - size: sm 24(경기 카드 자리) · 기본 32(목록 행) · md 40(시트 머리글) · lg 88(프로필 시트)
// - 장식이라 aria-hidden(이름은 옆 글자로 읽힘). 표현은 .su-avatar(styles/clubmatch-setup.css) — 팀 카드 겹침(.su-stack)·팀 색 변형도 이 클래스를 씁니다.
export const DEFAULT_AVATAR_URL = `${import.meta.env.BASE_URL}assets/AST-046.png`

type Props = { name: string; src?: string | null; size?: 'sm' | 'md' | 'lg'; className?: string }

export function Avatar({ src, size, className }: Props) {
  // 실패한 주소만 기억(주소가 바뀌면 다시 시도)
  const [failed, setFailed] = useState<string | null>(null)
  const photo = src && src !== failed ? src : null
  return (
    <span className={className ? `su-avatar ${className}` : 'su-avatar'} data-size={size} data-photo={photo ? 'true' : 'false'} data-cmp="CMP-057" aria-hidden>
      <img src={photo ?? DEFAULT_AVATAR_URL} alt="" draggable={false} decoding="async" onError={photo ? () => setFailed(photo) : undefined} />
    </span>
  )
}
