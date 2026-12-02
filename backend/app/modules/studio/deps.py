"""(CP-010, C-41·AC-189) Studio 접근: 지정한 소유자 계정 한 명만.

- 기존 로그인 세션의 사용자 고유 ID(users.id)가 SCENARIO_EDITOR_OWNER_USER_ID와 같고
  인증(approved) 상태일 때만.
- 역할(운영진·슈퍼 관리자)로는 통과하지 않음(역할 검사 자체를 하지 않음 — 역할 관리로 권한을 줄 수
  없음).
- 설정이 없거나 UUID 형식이 아니면 모든 계정 차단. 비로그인·다른 계정·정지·거절 계정 모두 404
  (없는 주소와 같은 응답 — 기능이 있다는 사실을 알리지 않음).
"""

import uuid
from typing import Annotated

from fastapi import Depends, HTTPException

from app.modules.auth.deps import AppSettings, optional_user
from app.modules.user.models import User


def _owner_id(raw: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(raw.strip())
    except (ValueError, AttributeError):
        return None


def studio_owner(
    user: Annotated[User | None, Depends(optional_user)], settings: AppSettings
) -> User:
    owner = _owner_id(settings.scenario_editor_owner_user_id)
    if owner is None or user is None or user.id != owner or user.status != "approved":
        raise HTTPException(status_code=404)
    return user


StudioOwner = Annotated[User, Depends(studio_owner)]
