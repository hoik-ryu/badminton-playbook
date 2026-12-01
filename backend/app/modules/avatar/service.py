"""(CP-005, 기획 r18 C-39) 프로필 사진 처리·조회 도우미.

- 이미지: Base64 해독 → 실제 형식 확인(JPEG·PNG·WebP만) → 화소 상한 → EXIF 방향 보정
  → 메타데이터 제거 → 가운데 정사각형 → 256px WebP. 오류 메시지에 사진 데이터를 넣지 않습니다.
- 키: 교체마다 새로 발급하는 무작위 키(내부 회원 UUID 비노출).
  목록 응답은 키만 한 번에 조회(N+1 방지).
- 열람: 소유자가 승인 상태일 때만(비활성·거절·대기 회원의 사진은 보관하되 보이지 않음).
"""

import base64
import binascii
import hashlib
import io
import secrets
import uuid
from collections.abc import Iterable
from dataclasses import dataclass

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.modules.avatar.models import UserAvatar, UserAvatarEvent
from app.modules.user.models import User

ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}
MAX_SOURCE_BYTES = 5 * 1024 * 1024  # 원본 5MB(C-39). 실제 요청은 본문 상한(4MB)이 먼저 막음
MAX_PIXELS = 40_000_000  # 압축 폭탄 방지
SIZE = 256
URL_PREFIX = "/api/avatars/"


@dataclass(frozen=True)
class ProcessedImage:
    data: bytes
    width: int
    height: int
    sha256: str


def _invalid() -> AppError:
    return AppError("avatar_invalid_image", "사진을 읽을 수 없습니다. 다른 사진을 골라 주세요", 422)


def process_image(encoded: str) -> ProcessedImage:
    """Base64 사진 → 256px WebP(메타데이터 없음).

    실패하면 AppError(사진 데이터는 메시지에 넣지 않음).
    """
    payload = encoded.split(",", 1)[1] if encoded.startswith("data:") else encoded
    try:
        raw = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError):
        raise _invalid() from None
    if len(raw) > MAX_SOURCE_BYTES:
        raise AppError("avatar_too_large", "사진은 5MB 이하만 올릴 수 있습니다", 413)
    try:
        with Image.open(io.BytesIO(raw)) as probe:
            fmt = probe.format
            width, height = probe.size
            probe.verify()
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError):
        raise _invalid() from None
    if fmt not in ALLOWED_FORMATS:
        raise AppError("avatar_unsupported_type", "JPEG·PNG·WebP 사진만 올릴 수 있습니다", 422)
    if width * height > MAX_PIXELS:
        raise AppError("avatar_too_large", "사진 해상도가 너무 큽니다", 413)
    try:
        with Image.open(io.BytesIO(raw)) as src:
            im: Image.Image = ImageOps.exif_transpose(src)
            im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
            side = min(im.size)
            left, top = (im.width - side) // 2, (im.height - side) // 2
            im = im.crop((left, top, left + side, top + side)).resize(
                (SIZE, SIZE), Image.Resampling.LANCZOS
            )
            out = io.BytesIO()
            im.save(
                out, "WEBP", quality=80, method=4
            )  # exif·icc 인자를 넘기지 않아 메타데이터 없음
    except (OSError, ValueError, Image.DecompressionBombError):
        raise _invalid() from None
    data = out.getvalue()
    return ProcessedImage(data, SIZE, SIZE, hashlib.sha256(data).hexdigest())


def avatar_url(key: str | None) -> str | None:
    return f"{URL_PREFIX}{key}" if key else None


def own_avatar_key(db: Session, user_id: uuid.UUID) -> str | None:
    """본인 사진 키(본인 화면은 상태와 무관하게 본인 것)."""
    return db.scalar(select(UserAvatar.avatar_key).where(UserAvatar.user_id == user_id))


def visible_avatar_keys(db: Session, user_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, str]:
    """다른 사람에게 보여 줄 사진 키(소유자가 승인 상태일 때만).

    바이너리는 읽지 않고 한 번에 조회합니다.
    """
    ids = list({i for i in user_ids if i})
    if not ids:
        return {}
    rows = db.execute(
        select(UserAvatar.user_id, UserAvatar.avatar_key)
        .join(User, User.id == UserAvatar.user_id)
        .where(UserAvatar.user_id.in_(ids), User.status == "approved")
    ).all()
    return {uid: key for uid, key in rows}


def set_avatar(db: Session, user: User, image: ProcessedImage, actor: User) -> UserAvatar:
    """사진 저장(교체 시 새 키). 커밋은 호출자가 프로필과 함께(한 트랜잭션)."""
    row = db.get(UserAvatar, user.id)
    if row is None:
        row = UserAvatar(user_id=user.id)
        db.add(row)
    row.avatar_key = secrets.token_urlsafe(16)
    row.image, row.width, row.height = image.data, image.width, image.height
    row.bytes, row.sha256, row.content_type = len(image.data), image.sha256, "image/webp"
    db.add(UserAvatarEvent(target_user_id=user.id, actor_id=actor.id, action="set"))
    return row


def remove_avatar(db: Session, user: User, actor: User, *, reason: str | None = None) -> bool:
    """사진 삭제(운영 DB에서 제거). 없으면 False. 커밋은 호출자가."""
    if db.get(UserAvatar, user.id) is None:
        return False
    db.execute(delete(UserAvatar).where(UserAvatar.user_id == user.id))
    action = "admin_remove" if reason is not None else "remove"
    db.add(UserAvatarEvent(target_user_id=user.id, actor_id=actor.id, action=action, reason=reason))
    return True
