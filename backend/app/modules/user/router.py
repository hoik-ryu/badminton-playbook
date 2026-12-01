"""본인 프로필(SCR-121·122, US-019, AC-053·054·098, C-21). 승인된 본인만.

응답에는 이름·성별·급수·사진 주소만 있습니다(1–10 점수·지인·튜토리얼 권장 여부 없음, AC-017·066).
(CP-005) 사진은 같은 저장 요청의 avatar 지시로 바꾸고,
프로필과 한 트랜잭션으로 반영합니다(AC-170–172).
"""

from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.modules.auth.deps import ApprovedUser, DbSession, verify_origin
from app.modules.avatar import service as avatar
from app.modules.user.models import User
from app.modules.user.schemas import Gender, Grade

router = APIRouter(prefix="/api/me", tags=["user"], dependencies=[Depends(verify_origin)])


class ProfileRead(BaseModel):
    name: str
    gender: Gender
    grade: Grade
    avatarUrl: str | None = None  # noqa: N815

    @classmethod
    def of(cls, user: User, db: Session) -> "ProfileRead":
        key = avatar.own_avatar_key(db, user.id)
        return cls(
            name=user.name, gender=user.gender, grade=user.grade, avatarUrl=avatar.avatar_url(key)
        )


class AvatarChange(BaseModel):
    """바꿨을 때만 보냄. set은 Base64 사진(data), remove는 기본 이미지로."""

    action: Literal["set", "remove"]
    data: str | None = Field(default=None, max_length=6_000_000)


class ProfileUpdate(BaseModel):
    name: str = Field(max_length=30)
    gender: Gender
    grade: Grade
    avatar: AvatarChange | None = None

    @field_validator("name")
    @classmethod
    def name_not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("이름을 입력해 주세요")
        return value


@router.get("/profile")
def get_profile(user: ApprovedUser, db: DbSession) -> ProfileRead:
    return ProfileRead.of(user, db)


@router.put("/profile")
def update_profile(body: ProfileUpdate, db: DbSession, user: ApprovedUser) -> ProfileRead:
    """이름·성별·급수(+사진) 저장(AC-054·170–172). 운영진 명단(같은 users 행)에도 그대로 반영.

    사진은 먼저 검사·변환하고, 실패하면 아무것도 바꾸지 않습니다(한 트랜잭션).
    """
    change = body.avatar
    image = None
    if change is not None and change.action == "set":
        image = avatar.process_image(change.data or "")
    user.name, user.gender, user.grade = body.name, body.gender, body.grade
    if image is not None:
        avatar.set_avatar(db, user, image, actor=user)
    elif change is not None and change.action == "remove":
        avatar.remove_avatar(db, user, actor=user)
    db.commit()
    return ProfileRead.of(user, db)
