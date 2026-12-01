"""(CP-005) 프로필 사진 — 실제 PostgreSQL(마이그레이션 0012). AC-172·174.

- bytea 저장·키 고유·감사 기록이 프로필과 한 트랜잭션(검증 실패 시 이름·사진·기록 모두 그대로)
- 키 교체·삭제 뒤 이전 키 404,
    비활성 소유자 404
테스트가 만든 행만 지웁니다.
"""

import base64
import io
import uuid
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.main import create_app
from app.modules.auth.kakao import get_kakao_client
from app.modules.avatar.models import UserAvatar, UserAvatarEvent
from app.modules.user.models import User, UserIdentity
from tests.modules.authkit import ORIGIN, FakeKakao, auth_settings, kakao_login, new_kakao_id

pytestmark = pytest.mark.db
TAG = f"pp-{uuid.uuid4().hex[:6]}"


def ac(*ids: str) -> pytest.MarkDecorator:
    """테스트 이름에 [AC-xxx] 태그(엔진 tag_style=bracket)."""
    tag = ", ".join(ids)
    return pytest.mark.parametrize("ac_tag", [tag], ids=[tag])


def jpeg() -> str:
    buf = io.BytesIO()
    Image.new("RGB", (500, 300), (10, 120, 90)).save(buf, "JPEG")
    return base64.b64encode(buf.getvalue()).decode()


@pytest.fixture
def pg() -> Iterator[Session]:
    with get_sessionmaker()() as session:
        yield session
        session.rollback()
        ids = select(User.id).where(User.name.startswith(TAG))
        session.execute(delete(UserAvatarEvent).where(UserAvatarEvent.target_user_id.in_(ids)))
        session.execute(delete(User).where(User.name.startswith(TAG)))
        session.commit()


def client_for(pg: Session, name: str, role: str = "member") -> tuple[TestClient, User]:
    app = create_app()
    settings = get_settings()
    app.dependency_overrides[get_settings] = lambda: auth_settings(settings.database_url)
    app.dependency_overrides[get_kakao_client] = lambda: FakeKakao()
    kid = new_kakao_id()
    user = User(name=f"{TAG}{name}", gender="남", grade="C조", role=role, status="approved")
    user.identities.append(UserIdentity(provider="kakao", provider_user_id=kid))
    pg.add(user)
    pg.commit()
    c = TestClient(app, base_url=ORIGIN, follow_redirects=False, headers={"Origin": ORIGIN})
    kakao_login(c, kid)
    return c, user


def body(name: str, avatar: dict[str, str] | None = None) -> dict[str, object]:
    out: dict[str, object] = {"name": f"{TAG}{name}", "gender": "남", "grade": "C조"}
    if avatar:
        out["avatar"] = avatar
    return out


@ac("AC-172")
def test_ac_172_atomic_on_postgres(ac_tag: str, pg: Session) -> None:
    """[AC-172] 실제 PostgreSQL: 사진 실패 시 이름·사진·감사 기록 모두 그대로, 성공 시 함께 반영."""
    c, user = client_for(pg, "원자")
    ok = c.put("/api/me/profile", json=body("원자", {"action": "set", "data": jpeg()}))
    assert ok.status_code == 200
    events_before = pg.scalar(
        select(func.count())
        .select_from(UserAvatarEvent)
        .where(UserAvatarEvent.target_user_id == user.id)
    )
    bad = c.put(
        "/api/me/profile",
        json=body("바뀌면안됨", {"action": "set", "data": base64.b64encode(b"nope").decode()}),
    )
    assert bad.status_code == 422
    pg.expire_all()
    assert pg.get(User, user.id).name == f"{TAG}원자"  # type: ignore[union-attr]
    row = pg.scalar(select(UserAvatar).where(UserAvatar.user_id == user.id))
    assert (
        row is not None and ok.json()["avatarUrl"].endswith(row.avatar_key) and len(row.image) > 100
    )
    events_after = pg.scalar(
        select(func.count())
        .select_from(UserAvatarEvent)
        .where(UserAvatarEvent.target_user_id == user.id)
    )
    assert events_before == events_after == 1


@ac("AC-174")
def test_ac_174_keys_and_visibility_on_postgres(ac_tag: str, pg: Session) -> None:
    """[AC-174] 실제 PostgreSQL: 교체 시 키 변경·이전 키 404,
    비활성 소유자 404, 다른 승인 회원 200."""
    owner, user = client_for(pg, "소유자")
    viewer, _ = client_for(pg, "열람자")
    first = owner.put(
        "/api/me/profile", json=body("소유자", {"action": "set", "data": jpeg()})
    ).json()["avatarUrl"]
    second = owner.put(
        "/api/me/profile", json=body("소유자", {"action": "set", "data": jpeg()})
    ).json()["avatarUrl"]
    assert (
        first != second
        and viewer.get(first).status_code == 404
        and viewer.get(second).status_code == 200
    )
    user.status = "inactive"
    pg.commit()
    assert viewer.get(second).status_code == 404
