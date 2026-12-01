"""(CP-006) 회원 인증·역할 권한 — 기획 r19 C-40, AC-178–180·182·184.

- 인증 대기(pending)·인증 거절(rejected) 회원: 회원용 조회·본인 프로필 허용,
  이용 정지(inactive)만 거부
- 경기 참여 대상은 인증 회원만(서버 거부)
- 회원 인증: 대기·거절 회원만 대상, 거절 회원 재인증, 운영진은 인증 대상자 사진을 봄
- 역할: 인증 회원만 운영진 지정, 슈퍼 관리자 변경 불가, 운영 권한은 인증된 운영진만
"""

import base64
import io
import uuid
from collections.abc import Callable, Iterator

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.main import create_app
from app.modules.auth.kakao import get_kakao_client
from app.modules.user.models import User, UserIdentity
from tests.modules.authkit import (
    ORIGIN,
    FakeKakao,
    auth_settings,
    kakao_login,
    make_user,
    new_kakao_id,
)

Factory = Callable[[], TestClient]
CM = "/api/club-matches"


def ac(*ids: str) -> pytest.MarkDecorator:
    """테스트 이름에 [AC-xxx] 태그(엔진 tag_style=bracket)."""
    tag = ", ".join(ids)
    return pytest.mark.parametrize("ac_tag", [tag], ids=[tag])


def login_as(make_client: Factory, db: Session, kid: str, **kw: str) -> tuple[TestClient, User]:
    user = make_user(db, kakao_id=kid, **kw)
    c = make_client()
    kakao_login(c, kid)
    return c, user


def photo() -> str:
    buf = io.BytesIO()
    Image.new("RGB", (300, 300), (20, 140, 110)).save(buf, "JPEG")
    return base64.b64encode(buf.getvalue()).decode()


def set_photo(c: TestClient, name: str) -> str:
    body = {
        "name": name,
        "gender": "남",
        "grade": "C조",
        "avatar": {"action": "set", "data": photo()},
    }
    res = c.put("/api/me/profile", json=body)
    assert res.status_code == 200, res.text
    url: str = res.json()["avatarUrl"]
    return url


# ── AC-178 미인증 회원 열람·본인 프로필 ──


@ac("AC-178")
def test_ac_178_unverified_members_can_browse_and_edit_profile(
    ac_tag: str, make_client: Factory, db: Session
) -> None:
    """[AC-178] 인증 대기·거절 회원: 회원용 조회와 본인 프로필(사진 포함) 수정 허용."""
    for kid, status in (("7811", "pending"), ("7812", "rejected")):
        c, _ = login_as(make_client, db, kid, name=f"미인증{kid}", status=status)
        for path in (
            "/api/me/profile",
            "/api/me/record",
            "/api/member/club-matches",
            "/api/me/tutorial/courses",
            "/api/me/tutorial/progress",
        ):
            res = c.get(path)
            assert res.status_code == 200, (status, path, res.status_code, res.text)
        url = set_photo(c, f"새이름{kid}")
        assert c.get("/api/me/profile").json()["name"] == f"새이름{kid}"
        assert c.get(url).status_code == 200  # 본인 사진은 본인이 봄


@ac("AC-178")
def test_ac_178_inactive_account_is_still_blocked(
    ac_tag: str, make_client: Factory, db: Session
) -> None:
    """[AC-178] 이용 정지(비활성) 계정만 회원 기능 거부(403 account_restricted).

    로그인하면 계정 상태 안내로 보냄.
    """
    make_user(db, name="정지", status="inactive", kakao_id="7891")
    c = make_client()
    res = kakao_login(c, "7891")
    assert res.headers["location"] == "/account-status"
    blocked = c.get("/api/me/profile")
    assert blocked.status_code == 403 and blocked.json()["error"]["code"] == "account_restricted"


@ac("AC-178")
def test_ac_178_unverified_login_goes_home(ac_tag: str, make_client: Factory, db: Session) -> None:
    """[AC-178] 인증 대기·거절 회원 로그인은 계정 상태 안내가 아니라 회원 홈으로."""
    for kid, status in (("7892", "pending"), ("7893", "rejected")):
        make_user(db, name=f"미인증{kid}", status=status, kakao_id=kid)
        res = kakao_login(make_client(), kid)
        assert res.headers["location"] == "/tutorial", (status, res.headers["location"])


# ── AC-179 경기 참여는 인증 회원만 ──


@ac("AC-179")
def test_ac_179_only_verified_members_can_take_part(
    ac_tag: str, make_client: Factory, db: Session
) -> None:
    """[AC-179] 청백전 참가 후보는 인증 회원만, 인증 대기·거절 회원을 넣는 요청은 서버가 거부."""
    admin, _ = login_as(make_client, db, "7894", name="운영진", role="admin")
    ok = make_user(db, name="인증회원", kakao_id="7895")
    waiting = make_user(db, name="대기회원", status="pending", kakao_id="7896")
    refused = make_user(db, name="거절회원", status="rejected", kakao_id="7897")
    res = admin.post(CM, json={"method": "individual", "date": "2026-12-20", "name": "인증 테스트"})
    assert res.status_code == 201, res.text
    view = admin.get(f"{CM}/{res.json()['id']}").json()
    keys = {r["key"] for r in view["rows"]}
    assert f"member:{ok.id}" in keys
    assert f"member:{waiting.id}" not in keys and f"member:{refused.id}" not in keys
    for u in (waiting, refused):
        bad = admin.put(
            f"{CM}/{view['id']}/participants",
            json={"keys": [f"member:{ok.id}", f"member:{u.id}"], "version": view["version"]},
        )
        assert bad.status_code == 422 and bad.json()["error"]["code"] == "not_eligible", bad.text


# ── AC-180 인증 거절 후 다시 인증 ──


@ac("AC-180")
def test_ac_180_rejected_member_can_be_verified_again(
    ac_tag: str, make_client: Factory, db: Session
) -> None:
    """[AC-180] 회원 인증 목록에 인증 대기·거절 회원, 거절 회원도 다시 인증 → 명단·참여 대상."""
    admin, _ = login_as(make_client, db, "7801", name="운영진", role="admin")
    waiting = make_user(db, name="대기", status="pending", kakao_id="7802")
    refused = make_user(db, name="거절", status="rejected", kakao_id="7803")
    listed = {a["id"]: a for a in admin.get("/api/approvals").json()}
    assert str(waiting.id) in listed and str(refused.id) in listed
    assert admin.get("/api/approvals/count").json()["count"] == 1  # 배지는 인증 대기만
    res = admin.post(f"/api/approvals/{refused.id}/approve")
    assert res.status_code == 204, res.text
    db.refresh(refused)
    assert refused.status == "approved"
    roster = admin.get("/api/roster").json()
    assert any(m["id"] == str(refused.id) for m in roster["members"])


@ac("AC-180")
def test_ac_180_verification_targets_only_unverified(
    ac_tag: str, make_client: Factory, db: Session
) -> None:
    """[AC-180] 인증 처리는 대기·거절 회원만.

    인증 회원·운영진·이용 정지 대상은 거부(운영진 권한에 영향 없음).
    """
    admin, _ = login_as(make_client, db, "7804", name="운영진", role="admin")
    other_admin = make_user(db, name="다른운영진", role="admin", kakao_id="7805")
    verified = make_user(db, name="인증", kakao_id="7806")
    stopped = make_user(db, name="정지", status="inactive", kakao_id="7807")
    for u in (other_admin, verified, stopped):
        res = admin.post(f"/api/approvals/{u.id}/reject")
        assert res.status_code == 409, (u.name, res.status_code)
        db.refresh(u)
    assert (other_admin.status, other_admin.role) == ("approved", "admin")
    assert verified.status == "approved" and stopped.status == "inactive"


# ── AC-182 인증 대상자 사진 ──


@ac("AC-182")
def test_ac_182_admin_sees_photo_of_verification_target(
    ac_tag: str, make_client: Factory, db: Session
) -> None:
    """[AC-182] 운영진은 회원 인증 목록에서 대상자 사진을 보고, 다른 일반 회원은 못 봄."""
    target, user = login_as(make_client, db, "7821", name="사진대기", status="pending")
    url = set_photo(target, "사진대기")
    admin, _ = login_as(make_client, db, "7822", name="운영진", role="admin")
    member, _ = login_as(make_client, db, "7823", name="일반회원")
    row = next(a for a in admin.get("/api/approvals").json() if a["id"] == str(user.id))
    assert row["avatarUrl"] == url
    assert admin.get(url).status_code == 200
    assert member.get(url).status_code == 404
    other_pending, _ = login_as(make_client, db, "7824", name="다른대기", status="pending")
    assert other_pending.get(url).status_code == 404


# ── AC-184 역할 지정 제약 ──


@ac("AC-184")
def test_ac_184_only_verified_members_can_become_admin(
    ac_tag: str, make_client: Factory, db: Session
) -> None:
    """[AC-184] 인증 회원만 운영진 지정, 슈퍼 관리자는 바꿀 수 없음, 운영진은 역할 API 거부."""
    sup, _ = login_as(make_client, db, "7841", name="슈퍼", role="super_admin")
    other_super = make_user(db, name="다른슈퍼", role="super_admin", kakao_id="7842")
    verified = make_user(db, name="인증", kakao_id="7843")
    waiting = make_user(db, name="대기", status="pending", kakao_id="7844")
    assert sup.put(f"/api/roles/{verified.id}", json={"role": "admin"}).status_code == 204
    for u in (waiting, other_super):
        res = sup.put(f"/api/roles/{u.id}", json={"role": "admin"})
        assert res.status_code in (404, 409, 422), (u.name, res.status_code)
    listed = {m["id"] for m in sup.get("/api/roles").json()}
    assert str(waiting.id) not in listed
    db.refresh(waiting)
    db.refresh(other_super)
    assert waiting.role == "member" and other_super.role == "super_admin"
    admin_c = make_client()
    kakao_login(admin_c, "7843")  # 방금 운영진이 된 인증 회원
    assert admin_c.get("/api/roles").status_code == 403
    assert admin_c.get("/api/approvals").status_code == 200


# ── 실제 PostgreSQL ──

TAG = f"mv-{uuid.uuid4().hex[:6]}"


@pytest.fixture
def pg() -> Iterator[Session]:
    with get_sessionmaker()() as session:
        yield session
        session.rollback()
        session.execute(delete(User).where(User.name.startswith(TAG)))
        session.commit()


def pg_user(pg: Session, name: str, role: str = "member", status: str = "approved") -> User:
    user = User(name=f"{TAG}{name}", gender="남", grade="C조", role=role, status=status)
    user.identities.append(UserIdentity(provider="kakao", provider_user_id=new_kakao_id()))
    pg.add(user)
    pg.commit()
    return user


def pg_client(user: User) -> TestClient:
    app = create_app()
    settings = get_settings()
    app.dependency_overrides[get_settings] = lambda: auth_settings(settings.database_url)
    app.dependency_overrides[get_kakao_client] = lambda: FakeKakao()
    c = TestClient(app, base_url=ORIGIN, follow_redirects=False, headers={"Origin": ORIGIN})
    kakao_login(c, user.identities[0].provider_user_id)
    return c


@pytest.mark.db
@ac("AC-180")
def test_ac_180_reverify_rejected_member_on_postgres(ac_tag: str, pg: Session) -> None:
    """[AC-180] 실제 PostgreSQL: 거절 회원 재인증 반영.

    두 번째 처리는 409(이미 처리), 운영진 대상은 거부.
    """
    admin = pg_client(pg_user(pg, "운영진", role="admin"))
    refused = pg_user(pg, "거절", status="rejected")
    other_admin = pg_user(pg, "다른운영진", role="admin")
    assert admin.post(f"/api/approvals/{refused.id}/approve").status_code == 204
    assert admin.post(f"/api/approvals/{refused.id}/approve").status_code == 409
    assert admin.post(f"/api/approvals/{other_admin.id}/reject").status_code == 409
    pg.expire_all()
    assert pg.get(User, refused.id).status == "approved"  # type: ignore[union-attr]
    assert pg.get(User, other_admin.id).status == "approved"  # type: ignore[union-attr]
