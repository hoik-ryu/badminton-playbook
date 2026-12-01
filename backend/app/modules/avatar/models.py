"""(CP-005, 기획 r18 C-39) 프로필 사진.

- user_avatars: 회원당 1행. 256px WebP 바이너리(bytea)와 무작위 조회 키
  (교체마다 새로 발급, 내부 회원 UUID 비노출).
  목록 응답은 키만 조회하고 바이너리는 사진 조회 API에서만 읽습니다.
- user_avatar_events: 등록·삭제·운영진 삭제 감사 기록(추가만). 사진·해시는 저장하지 않습니다.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

AVATAR_ACTIONS = ("set", "remove", "admin_remove")


class UserAvatar(Base):
    __tablename__ = "user_avatars"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    avatar_key: Mapped[str] = mapped_column(String(32), unique=True)
    image: Mapped[bytes] = mapped_column(LargeBinary)
    content_type: Mapped[str] = mapped_column(
        String(20), default="image/webp", server_default="image/webp"
    )
    width: Mapped[int] = mapped_column(SmallInteger)
    height: Mapped[int] = mapped_column(SmallInteger)
    bytes: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class UserAvatarEvent(Base):
    __tablename__ = "user_avatar_events"
    __table_args__ = (
        CheckConstraint(
            "action IN ('set', 'remove', 'admin_remove')", name="ck_user_avatar_events_action"
        ),
        CheckConstraint(
            "action <> 'admin_remove' OR reason IS NOT NULL", name="ck_user_avatar_events_reason"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    target_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), index=True
    )
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    action: Mapped[str] = mapped_column(String(20))
    reason: Mapped[str | None] = mapped_column(String(200))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
