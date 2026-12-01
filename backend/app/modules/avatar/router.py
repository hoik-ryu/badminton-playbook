"""(CP-005, AC-174·177) 프로필 사진 조회 GET /api/avatars/{avatar_key}.

- 승인된 세션만(비로그인 401·미승인 403, 기존 권한 의존성).
  소유자가 승인 상태가 아니거나 키가 없으면 같은 404
- 캐시: private, no-cache + ETag. If-None-Match가 같으면 **권한·소유자 상태를 확인한 뒤에만** 304
- 사진을 바꾸거나 지우면 키가 바뀌거나 사라져 이전 주소는 404
"""

from fastapi import APIRouter, Request, Response
from sqlalchemy import select

from app.core.errors import AppError
from app.modules.auth.deps import ApprovedUser, DbSession
from app.modules.avatar.models import UserAvatar
from app.modules.user.models import User

router = APIRouter(prefix="/api/avatars", tags=["avatar"])
CACHE = "private, no-cache"


@router.get("/{avatar_key}", response_class=Response)
def get_avatar(avatar_key: str, request: Request, _: ApprovedUser, db: DbSession) -> Response:
    row = db.execute(
        select(UserAvatar.image, UserAvatar.sha256, UserAvatar.content_type)
        .join(User, User.id == UserAvatar.user_id)
        .where(UserAvatar.avatar_key == avatar_key, User.status == "approved")
    ).first()
    if row is None:
        raise AppError("avatar_not_found", "사진을 찾을 수 없습니다", 404)
    image, sha, content_type = row
    etag = f'"{sha[:16]}"'
    headers = {"ETag": etag, "Cache-Control": CACHE}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=image, media_type=content_type, headers=headers)
