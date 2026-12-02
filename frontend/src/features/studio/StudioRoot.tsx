import './studio.css'

import { StudioApp } from './App'

// (CP-010) Studio 본체(지연 로딩 묶음). 스타일은 .studio-root 안에만 적용(회원 화면과 섞이지 않음, C-41)
export default function StudioRoot() {
  return (
    <div className="studio-root" data-studio>
      <StudioApp />
    </div>
  )
}
