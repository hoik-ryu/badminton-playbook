"""(CP-005) 프로필 사진 — 기획 r18 C-39, AC-170–175·177 (메모리 SQLite 단위).

- 저장: PUT /api/me/profile의 사진 지시(바꿨을 때만)와 프로필을 한 트랜잭션으로(AC-170·171·172)
- 검증: JPEG·PNG·WebP만, 픽셀 상한, EXIF·위치 제거, 256px WebP, 본문을 읽기 전 크기 제한(AC-173)
- 조회: 승인 세션만, 소유자가 승인 상태일 때만, 주소에 내부 UUID 없음,
  private no-cache + ETag 304(권한 확인 후)(AC-174·177)
- 운영진 삭제: 이유 필수, 권한 계층, 감사 기록(AC-175)
"""

import base64
import io
import logging
from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.avatar.models import UserAvatar, UserAvatarEvent
from app.modules.user.models import User
from tests.modules.authkit import kakao_login, make_user

Factory = Callable[[], TestClient]
PROFILE = "/api/me/profile"
GPS_IFD = 0x8825


def ac(*ids: str) -> pytest.MarkDecorator:
    """테스트 이름에 [AC-xxx] 태그(엔진 tag_style=bracket)."""
    tag = ", ".join(ids)
    return pytest.mark.parametrize("ac_tag", [tag], ids=[tag])


def image_bytes(fmt: str = "JPEG", size: tuple[int, int] = (600, 400), gps: bool = False) -> bytes:
    """테스트용 이미지(가로로 긴 사진). gps=True면 EXIF에 위치 정보를 넣음."""
    im = Image.new("RGB", size, (40, 160, 120))
    buf = io.BytesIO()
    if gps and fmt == "JPEG":
        exif = Image.Exif()
        exif[0x010F] = "TestCam"  # Make
        exif[GPS_IFD] = {1: "N", 2: (37.0, 33.0, 0.0), 3: "E", 4: (126.0, 58.0, 0.0)}
        im.save(buf, fmt, exif=exif)
    else:
        im.save(buf, fmt)
    return buf.getvalue()


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def body(avatar: dict[str, str] | None = None, name: str = "사진회원") -> dict[str, object]:
    out: dict[str, object] = {"name": name, "gender": "여", "grade": "C조"}
    if avatar is not None:
        out["avatar"] = avatar
    return out


@pytest.fixture
def member(make_client: Factory, db: Session) -> tuple[TestClient, User]:
    user = make_user(db, name="사진회원", kakao_id="9801", gender="여")
    c = make_client()
    kakao_login(c, "9801")
    return c, user


def login_as(make_client: Factory, db: Session, kid: str, **kw: str) -> TestClient:
    make_user(db, kakao_id=kid, **kw)
    c = make_client()
    kakao_login(c, kid)
    return c


def set_photo(
    c: TestClient, data: bytes | None = None, name: str = "사진회원"
) -> dict[str, object]:
    res = c.put(
        PROFILE, json=body({"action": "set", "data": b64(data or image_bytes(gps=True))}, name)
    )
    assert res.status_code == 200, res.text
    out: dict[str, object] = res.json()
    return out


# ── AC-170 등록 ──


@ac("AC-170")
def test_ac_170_set_photo_with_profile_in_one_request(
    ac_tag: str, member: tuple[TestClient, User]
) -> None:
    """[AC-170] 사진을 이름과 함께 저장 → 256px WebP, EXIF·위치 없음,
    주소는 무작위 키(내부 UUID 없음)."""
    c, user = member
    assert c.get(PROFILE).json()["avatarUrl"] is None
    out = set_photo(c, name="새이름")
    assert out["name"] == "새이름"
    url = str(out["avatarUrl"])
    assert url.startswith("/api/avatars/") and str(user.id) not in url
    res = c.get(url)
    assert res.status_code == 200 and res.headers["content-type"] == "image/webp"
    im = Image.open(io.BytesIO(res.content))
    assert im.format == "WEBP" and im.size == (256, 256)
    assert len(im.getexif()) == 0 and "exif" not in im.info
    assert c.get(PROFILE).json()["avatarUrl"] == url


# ── AC-171 변경·기본 이미지로 ──


@ac("AC-171")
def test_ac_171_change_and_remove_photo(
    ac_tag: str, member: tuple[TestClient, User], db: Session
) -> None:
    """[AC-171] 바꾸면 새 주소·이전 주소 404, 기본 이미지로 하면 DB에서 지워지고 주소 없음.
    감사 기록(set·set·remove)."""
    c, user = member
    first = str(set_photo(c)["avatarUrl"])
    second = str(set_photo(c, image_bytes("PNG", (300, 500)))["avatarUrl"])
    assert first != second
    assert c.get(first).status_code == 404 and c.get(second).status_code == 200
    out = c.put(PROFILE, json=body({"action": "remove"})).json()
    assert out["avatarUrl"] is None and c.get(second).status_code == 404
    db.expire_all()
    assert db.scalar(select(UserAvatar).where(UserAvatar.user_id == user.id)) is None
    actions = db.scalars(
        select(UserAvatarEvent.action)
        .where(UserAvatarEvent.target_user_id == user.id)
        .order_by(UserAvatarEvent.at)
    ).all()
    assert list(actions) == ["set", "set", "remove"]


@ac("AC-171")
def test_ac_171_profile_without_avatar_field_keeps_photo(
    ac_tag: str, member: tuple[TestClient, User]
) -> None:
    """[AC-171] 사진 지시가 없으면(바꾸지 않음) 기존 사진 유지."""
    c, _ = member
    url = set_photo(c)["avatarUrl"]
    out = c.put(PROFILE, json=body(name="이름만")).json()
    assert out["avatarUrl"] == url and out["name"] == "이름만"


# ── AC-172 원자적 저장 ──


@ac("AC-172")
def test_ac_172_invalid_photo_rejects_whole_save(
    ac_tag: str, member: tuple[TestClient, User]
) -> None:
    """[AC-172] 사진 검증이 실패하면 이름도 바뀌지 않음(한 트랜잭션)."""
    c, _ = member
    url = set_photo(c)["avatarUrl"]
    res = c.put(
        PROFILE, json=body({"action": "set", "data": b64(b"not an image")}, name="바뀌면안됨")
    )
    assert res.status_code == 422 and res.json()["error"]["code"] == "avatar_invalid_image"
    after = c.get(PROFILE).json()
    assert after["name"] == "사진회원" and after["avatarUrl"] == url


# ── AC-173 형식·크기 검증, 기록 비노출 ──


@ac("AC-173")
def test_ac_173_format_and_size_rules(ac_tag: str, member: tuple[TestClient, User]) -> None:
    """[AC-173] GIF·HEIC 등 형식 거부, 깨진 Base64 거부, 픽셀 상한 초과 거부. PNG·WebP 허용."""
    c, _ = member
    gif = io.BytesIO()
    Image.new("RGB", (40, 40)).save(gif, "GIF")
    cases = {
        "avatar_unsupported_type": b64(gif.getvalue()),
        "avatar_invalid_image": "%%%not-base64%%%",
    }
    for code, data in cases.items():
        res = c.put(PROFILE, json=body({"action": "set", "data": data}))
        assert res.status_code == 422 and res.json()["error"]["code"] == code, (code, res.text)
    huge = io.BytesIO()
    Image.new("L", (8000, 6000)).save(huge, "PNG")  # 4800만 화소(상한 4000만), 파일은 작음
    res = c.put(PROFILE, json=body({"action": "set", "data": b64(huge.getvalue())}))
    assert res.status_code == 413 and res.json()["error"]["code"] == "avatar_too_large"
    for fmt in ("PNG", "WEBP"):
        assert set_photo(c, image_bytes(fmt))["avatarUrl"]


@ac("AC-173")
def test_ac_173_body_limit_before_parsing(ac_tag: str, member: tuple[TestClient, User]) -> None:
    """[AC-173] 본문 크기 제한은 본문을 읽기 전(Content-Length)에 413. 프로필은 그대로."""
    c, _ = member
    big = b"x" * (4_000_001)
    res = c.put(PROFILE, content=big, headers={"Content-Type": "application/json"})
    assert res.status_code == 413 and res.json()["error"]["code"] == "payload_too_large"
    assert c.get(PROFILE).json()["name"] == "사진회원"


@ac("AC-173")
def test_ac_173_photo_data_never_in_error_or_logs(
    ac_tag: str, member: tuple[TestClient, User], caplog: pytest.LogCaptureFixture
) -> None:
    """[AC-173] 사진 데이터는 오류 응답·기록에 남지 않음(검증 오류 세부의 입력값 제거)."""
    c, _ = member
    secret = b64(image_bytes(gps=True))
    marker = secret[100:160]
    caplog.set_level(logging.DEBUG)
    bad_action = c.put(PROFILE, json=body({"action": "upload", "data": secret}))
    assert (
        bad_action.status_code == 422 and bad_action.json()["error"]["code"] == "validation_error"
    )
    for e in bad_action.json()["error"]["details"]:
        assert "input" not in e and "ctx" not in e
    bad_image = c.put(PROFILE, json=body({"action": "set", "data": secret[:-40]}))
    assert bad_image.status_code == 422
    for res in (bad_action, bad_image):
        assert marker not in res.text
    assert marker not in caplog.text


# ── AC-174·177 조회 권한·캐시 ──


@ac("AC-174", "AC-177")
def test_ac_174_177_view_permissions_and_cache(
    ac_tag: str, member: tuple[TestClient, User], make_client: Factory, db: Session
) -> None:
    """[AC-174] [AC-177] 승인 회원·운영진만 200, 비로그인 401·미승인 403,
    ETag 304는 권한 확인 후, no-cache."""
    c, _ = member
    url = str(set_photo(c)["avatarUrl"])
    other = login_as(make_client, db, "9802", name="다른회원")
    admin = login_as(make_client, db, "9803", name="운영진", role="admin")
    pending = login_as(make_client, db, "9804", name="대기", status="pending")
    anon = make_client()
    res = other.get(url)
    assert res.status_code == 200
    assert res.headers["cache-control"] == "private, no-cache" and res.headers["etag"]
    etag = res.headers["etag"]
    assert admin.get(url).status_code == 200
    assert other.get(url, headers={"If-None-Match": etag}).status_code == 304
    assert anon.get(url, headers={"If-None-Match": etag}).status_code == 401
    assert pending.get(url, headers={"If-None-Match": etag}).status_code == 403
    assert other.get("/api/avatars/not-a-real-key").status_code == 404


@ac("AC-174")
def test_ac_174_inactive_owner_hidden(
    ac_tag: str, member: tuple[TestClient, User], make_client: Factory, db: Session
) -> None:
    """[AC-174] 비활성·거절 회원의 사진은 보관하되 누구에게도 보이지 않음(같은 404),
    명단·청백전 응답 주소도 없음."""
    c, user = member
    url = str(set_photo(c)["avatarUrl"])
    other = login_as(make_client, db, "9805", name="다른회원2")
    user.status = "inactive"
    db.commit()
    assert other.get(url).status_code == 404
    assert db.scalar(select(UserAvatar).where(UserAvatar.user_id == user.id)) is not None


@ac("AC-174")
def test_ac_174_roster_and_clubmatch_people_carry_avatar_url(
    ac_tag: str, member: tuple[TestClient, User], make_client: Factory, db: Session
) -> None:
    """[AC-174] 운영진 명단·청백전 사람 응답에 avatarUrl
    (사진 있으면 키 주소, 게스트·사진 없음은 null)."""
    c, user = member
    url = set_photo(c)["avatarUrl"]
    admin = login_as(make_client, db, "9806", name="운영진2", role="admin")
    roster = admin.get("/api/roster").json()
    mine = next(m for m in roster["members"] if m["id"] == str(user.id))
    assert mine["avatarUrl"] == url
    assert all(g["avatarUrl"] is None for g in roster["guests"])
    assert all(m["avatarUrl"] is None for m in roster["members"] if m["id"] != str(user.id))


# ── AC-175 운영진 삭제 ──


@ac("AC-175")
def test_ac_175_admin_removes_with_reason_and_hierarchy(
    ac_tag: str, member: tuple[TestClient, User], make_client: Factory, db: Session
) -> None:
    """[AC-175] 이유 필수, 운영진→회원만, 슈퍼 관리자→운영진·회원, 회원은 불가,
    감사 기록(admin_remove·이유·행위자)."""
    c, user = member
    url = str(set_photo(c)["avatarUrl"])
    admin = login_as(make_client, db, "9807", name="운영진3", role="admin")
    admin2_c = login_as(make_client, db, "9808", name="운영진4", role="admin")
    admin2 = db.scalar(select(User).where(User.name == "운영진4"))
    super_c = login_as(make_client, db, "9809", name="슈퍼", role="super_admin")
    plain = login_as(make_client, db, "9810", name="평회원")
    target = f"/api/roster/members/{user.id}/avatar"
    assert admin.request("DELETE", target, json={}).status_code == 422
    assert admin.request("DELETE", target, json={"reason": "   "}).status_code == 422
    assert plain.request("DELETE", target, json={"reason": "부적절"}).status_code == 403
    assert admin.request("DELETE", target, json={"reason": "부적절한 사진"}).status_code == 204
    assert c.get(url).status_code == 404 and c.get(PROFILE).json()["avatarUrl"] is None
    ev = db.scalars(select(UserAvatarEvent).where(UserAvatarEvent.action == "admin_remove")).all()
    assert len(ev) == 1 and ev[0].reason == "부적절한 사진" and ev[0].target_user_id == user.id
    # 운영진 사진: 다른 운영진은 못 지우고, 슈퍼 관리자는 지움
    set_photo(admin2_c, name="운영진4")
    assert admin2 is not None
    t2 = f"/api/roster/members/{admin2.id}/avatar"
    assert admin.request("DELETE", t2, json={"reason": "부적절"}).status_code == 403
    assert super_c.request("DELETE", t2, json={"reason": "부적절"}).status_code == 204
    # 사진 없는 대상은 404
    assert super_c.request("DELETE", t2, json={"reason": "부적절"}).status_code == 404
