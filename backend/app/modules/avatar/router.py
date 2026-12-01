"""(CP-005, AC-174·177) 프로필 사진 조회 GET /api/avatars/{avatar_key}.

- (CP-006) 로그인 회원(이용 정지 제외). 본인·인증 회원(인증된 소유자)·운영진(인증 대상자 포함)만,
  그 밖은 같은 404, 미인증 열람자가 다른 회원 사진을 열면 403
- 캐시: private, no-cache + ETag. If-None-Match가 같으면 **권한·소유자 상태를 확인한 뒤에만** 304
- 사진을 바꾸거나 지우면 키가 바뀌거나 사라져 이전 주소는 404
"""

import uuid

from fastapi import APIRouter, Request, Response
from sqlalchemy import select

from app.core.errors import AppError
from app.modules.auth.deps import DbSession, MemberUser
from app.modules.avatar.models import UserAvatar
from app.modules.user.models import User

router = APIRouter(prefix="/api/avatars", tags=["avatar"])
CACHE = "private, no-cache"


def _can_view(viewer: User, owner_id: uuid.UUID, owner_status: str) -> bool | None:
    """(CP-006, AC-174·182) True=허용, None=거부(404, 있는지 숨김), False=미인증 열람자(403).

    - 본인은 항상(인증 대기·거절도 자기 사진)
    - 인증된 운영진 이상: 인증·인증 대기·인증 거절 회원(회원 인증 대상자 확인)
    - 인증 회원: 인증된 소유자만 / 미인증 열람자는 다른 회원 사진 불가
    - 이용 정지 소유자의 사진은 누구에게도 보이지 않음(본인 제외 — 이용 정지는 로그인 불가)
    """
    if viewer.id == owner_id:
        return True
    if owner_status == "inactive":
        return None
    if viewer.status == "approved" and viewer.role in ("admin", "super_admin"):
        return True
    if owner_status != "approved":
        return None
    return viewer.status == "approved"


@router.get("/{avatar_key}", response_class=Response)
def get_avatar(avatar_key: str, request: Request, viewer: MemberUser, db: DbSession) -> Response:
    row = db.execute(
        select(UserAvatar.image, UserAvatar.sha256, UserAvatar.content_type, User.id, User.status)
        .join(User, User.id == UserAvatar.user_id)
        .where(UserAvatar.avatar_key == avatar_key)
    ).first()
    allowed = _can_view(viewer, row[3], row[4]) if row is not None else None
    if row is None or allowed is None:
        raise AppError("avatar_not_found", "사진을 찾을 수 없습니다", 404)
    if allowed is False:
        raise AppError("account_restricted", "회원 인증 후 볼 수 있습니다", 403)
    image, sha, content_type = row[0], row[1], row[2]
    etag = f'"{sha[:16]}"'
    headers = {"ETag": etag, "Cache-Control": CACHE}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=image, media_type=content_type, headers=headers)
