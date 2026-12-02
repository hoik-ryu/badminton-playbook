"""(CP-010) 튜토리얼 Studio — 소유자 전용 접근과 DB 콘텐츠 초안·공개·이력·복원·미리보기(PRD r21).

- AC-189: SCENARIO_EDITOR_OWNER_USER_ID 소유자(인증)만.
  그 밖(회원·운영진·다른 슈퍼 관리자·정지·비로그인)과 설정 없음·형식 오류는 모두 404
- AC-186(r21)·AC-192: 초안 저장은 서버 검사 통과 시에만, 기준 버전·초안 지문 불일치 409,
  같은 요청 반복 안전, 실패해도 공개 버전 불변
- AC-190: 초안은 회원에게 안 보이고, 공개하면 재시작 없이 다음 요청부터 반영
- AC-191: 지난 버전으로 되돌리면 새 버전으로 공개(이력 유지)
- AC-187(r21): 소유자 미리보기(초안), 회차·기록 없음
- AC-188(r21): 새 스테이지 초안 → 등록부 초안 자동 항목 → 함께 공개, 등록부에서 빼면 회원 404
- AC-193: 진행 중 새 버전 공개 → 409 안내, 기존 기록 유지, 새 기록에 콘텐츠 버전
- AC-194: DB 공개 버전 1 = 초기값 파일(지문 동일), 회원 응답 동일
"""

import copy
import json
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.modules.studio import service
from app.modules.tutorial import source
from app.modules.tutorial.content import CONTENT_DIR
from app.modules.tutorial.models import TutorialContent, TutorialProgress, TutorialRun
from app.modules.tutorial.registry import REGISTRY_PATH
from app.modules.user.models import User
from tests.modules.authkit import kakao_login, make_user
from tests.modules.tutorialkit import save

Factory = Callable[[], TestClient]
S = "/api/studio"
T = "/api/me/tutorial"
SID = "starter-1-v1"


def ac(*ids: str) -> pytest.MarkDecorator:
    tag = ", ".join(ids)
    return pytest.mark.parametrize("ac_tag", [tag], ids=[tag])


@pytest.fixture(autouse=True)
def _fresh_source() -> Iterator[None]:
    source.reset()
    yield
    source.reset()


@pytest.fixture
def settings_patch() -> dict[str, Any]:
    return {}


def login(
    make_client: Factory, db: Session, kid: str, role: str = "member", status: str = "approved"
) -> tuple[TestClient, User]:
    c = make_client()
    u = make_user(db, name=f"사용자{kid}", kakao_id=kid, role=role, status=status)
    kakao_login(c, kid)
    return c, u


@pytest.fixture
def owner(
    make_client: Factory, db: Session, settings_patch: dict[str, Any]
) -> tuple[TestClient, User]:
    c, u = login(make_client, db, "8001", "member")
    settings_patch["scenario_editor_owner_user_id"] = str(u.id)
    return c, u


@pytest.fixture
def seeded(db: Session) -> None:
    """마이그레이션 0013처럼 초기값 파일을 공개 버전 1로 넣어 둠."""
    service._ensure_seeded(db, service._rows(db, lock=True))
    db.commit()


def overview(c: TestClient) -> dict[str, Any]:
    r = c.get(f"{S}/content")
    assert r.status_code == 200, r.text
    return r.json()["contents"]  # type: ignore[no-any-return]


def draft(c: TestClient, key: str, body: dict[str, Any], base: int | None, dh: str | None) -> Any:
    return c.put(
        f"{S}/content/{key}/draft", json={"body": body, "baseVersion": base, "draftHash": dh}
    )


def stage_file(sid: str = SID) -> dict[str, Any]:
    return json.loads((CONTENT_DIR / f"{sid}.json").read_text(encoding="utf-8"))  # type: ignore[no-any-return]


def edited(sid: str = SID, text: str = "Studio에서 고친 설명") -> dict[str, Any]:
    body = copy.deepcopy(stage_file(sid))
    body["situations"][0]["description"] = text
    return body


@ac("AC-189")
def test_ac_189_only_the_owner_gets_in(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
) -> None:
    oc, _ = owner
    assert oc.get(f"{S}/access").status_code == 200
    assert oc.get(f"{S}/content").status_code == 200
    unknown = oc.get(f"{S}/no-such-route").json()
    others = [
        login(make_client, db, "8002")[0],
        login(make_client, db, "8003", "admin")[0],
        login(make_client, db, "8004", "super_admin")[0],
        make_client(),  # 비로그인
    ]
    for c in others:
        for method, path in [
            ("get", "/access"),
            ("get", "/content"),
            ("get", f"/preview/{SID}"),
            ("get", f"/content/{SID}/versions"),
        ]:
            r = getattr(c, method)(f"{S}{path}")
            assert r.status_code == 404 and r.json() == unknown, (path, r.text)
        assert draft(c, SID, edited(), 1, None).status_code == 404
        assert c.post(f"{S}/content/{SID}/publish", json={"hashes": {SID: "x"}}).status_code == 404


@ac("AC-189")
def test_ac_189_owner_suspended_or_setting_missing_is_blocked(
    ac_tag: str,
    make_client: Factory,
    db: Session,
    owner: tuple[TestClient, User],
    settings_patch: dict[str, Any],
) -> None:
    oc, user = owner
    for value in ["", "not-a-uuid", "  "]:
        settings_patch["scenario_editor_owner_user_id"] = value
        assert oc.get(f"{S}/access").status_code == 404
    settings_patch["scenario_editor_owner_user_id"] = str(user.id)
    assert oc.get(f"{S}/access").status_code == 200
    user.status = "inactive"  # 이용 정지
    db.commit()
    assert oc.get(f"{S}/access").status_code == 404
    user.status = "approved"
    user.role = "super_admin"  # 역할을 바꿔도 소유자 판정은 ID로만
    db.commit()
    assert oc.get(f"{S}/access").status_code == 200


@ac("AC-186", "AC-192")
def test_ac_186_ac_192_draft_save_checks_conflicts_and_keeps_published(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
) -> None:
    oc, _ = owner
    pub = overview(oc)[SID]["published"]
    assert pub["body"] == stage_file()
    bad = edited()
    bad["situations"][0]["answer"] = 99
    r = draft(oc, SID, bad, pub["version"], None)
    assert r.status_code == 422 and r.json()["error"]["code"] == "content_invalid"
    after = overview(oc)[SID]
    assert after["published"]["body"] == stage_file() and after["draft"] is None
    assert (
        after["published"]["version"] is None
    )  # 실패한 저장은 아무것도 남기지 않음(초기값 그대로)
    assert draft(oc, SID, edited(), 0, None).status_code == 409  # 기준 버전 불일치
    ok = draft(oc, SID, edited(), None, None)  # 화면이 본 초기값 = 공개 버전 1
    assert ok.status_code == 200, ok.text
    h = ok.json()["hash"]
    base = overview(oc)[SID]["published"]["version"]
    assert base == 1 and ok.json()["baseVersion"] == 1
    assert draft(oc, SID, edited(), base, None).status_code == 200  # 같은 본문 다시(중복 요청)
    assert draft(oc, SID, edited(text="다른 창"), base, None).status_code == 409  # 초안 지문 불일치
    assert draft(oc, SID, edited(text="이어서 고침"), base, h).status_code == 200
    assert overview(oc)[SID]["published"]["body"] == stage_file()  # 공개 버전 그대로


@ac("AC-190", "AC-187")
def test_ac_190_draft_hidden_until_publish_then_live(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User], seeded: None
) -> None:
    oc, _ = owner
    m, _ = login(make_client, db, "8010")
    assert m.get(f"{T}/stages/{SID}").json()["situations"][0]["description"] != "Studio 공개본"
    base = overview(oc)[SID]["published"]["version"]
    r = draft(oc, SID, edited(text="Studio 공개본"), base, None)
    assert r.status_code == 200, r.text
    h = r.json()["hash"]
    # 초안은 회원 응답에 없음, 소유자 미리보기에는 있음(회차 없음)
    assert m.get(f"{T}/stages/{SID}").json()["situations"][0]["description"] != "Studio 공개본"
    pv = oc.get(f"{S}/preview/{SID}").json()
    assert (
        pv["source"] == "draft" and pv["stage"]["situations"][0]["description"] == "Studio 공개본"
    )
    assert pv["course"]["id"] == "starter"
    assert db.scalar(select(func.count()).select_from(TutorialRun)) == 0
    p = oc.post(f"{S}/content/{SID}/publish", json={"hashes": {SID: h}})
    assert p.status_code == 200, p.text
    assert p.json()["published"][SID] == base + 1
    again = oc.post(f"{S}/content/{SID}/publish", json={"hashes": {SID: h}})
    assert again.status_code == 200 and again.json()["repeated"] is True  # 버전이 두 번 오르지 않음
    # 재시작 없이 다음 요청부터 새 버전
    assert m.get(f"{T}/stages/{SID}").json()["situations"][0]["description"] == "Studio 공개본"


@ac("AC-191")
def test_ac_191_restore_publishes_a_new_version_and_keeps_history(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User], seeded: None
) -> None:
    oc, _ = owner
    r = draft(oc, SID, edited(text="버전2"), 1, None)
    oc.post(f"{S}/content/{SID}/publish", json={"hashes": {SID: r.json()["hash"]}})
    hist = oc.get(f"{S}/content/{SID}/versions").json()
    assert [(v["version"], v["state"]) for v in hist] == [(2, "published"), (1, "archived")]
    assert (
        oc.post(f"{S}/content/{SID}/versions/1/restore", json={"baseVersion": 1}).status_code == 409
    )
    res = oc.post(f"{S}/content/{SID}/versions/1/restore", json={"baseVersion": 2})
    assert res.status_code == 200 and res.json() == {"key": SID, "version": 3, "restoredFrom": 1}
    hist = oc.get(f"{S}/content/{SID}/versions").json()
    assert [(v["version"], v["state"]) for v in hist] == [
        (3, "published"),
        (2, "archived"),
        (1, "archived"),
    ]
    assert hist[0]["hash"] == hist[2]["hash"]
    m, _ = login(make_client, db, "8020")
    assert (
        m.get(f"{T}/stages/{SID}").json()["situations"][0]["description"]
        == (stage_file()["situations"][0]["description"])
    )


@ac("AC-188")
def test_ac_188_new_stage_publishes_with_registry_and_can_be_withdrawn(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User], seeded: None
) -> None:
    oc, _ = owner
    new = copy.deepcopy(stage_file("starter-3-v1"))
    new["id"], new["no"], new["title"] = "starter-4-v1", 4, "새 스테이지"
    r = draft(oc, "starter-4-v1", new, None, None)  # 새 키(공개 버전 없음)
    assert r.status_code == 200 and r.json()["registryDraft"] is True
    ov = overview(oc)
    reg_draft = ov["registry"]["draft"]
    ids = [s["id"] for s in reg_draft["body"]["stages"]]
    assert ids.index("starter-4-v1") == ids.index("starter-3-v1") + 1
    # 새 스테이지만 공개하면 등록부가 없어 검사 실패 → 등록부와 함께 공개
    alone = oc.post(
        f"{S}/content/starter-4-v1/publish", json={"hashes": {"starter-4-v1": r.json()["hash"]}}
    )
    assert alone.status_code == 422
    both = oc.post(
        f"{S}/content/starter-4-v1/publish",
        json={"hashes": {"starter-4-v1": r.json()["hash"], "registry": reg_draft["hash"]}},
    )
    assert both.status_code == 200, both.text
    m, _ = login(make_client, db, "8030")
    starter = next(c for c in m.get(f"{T}/courses").json()["courses"] if c["id"] == "starter")
    assert [s["id"] for s in starter["stages"]][-1] == "starter-4-v1"
    # 등록부에서 빼고 공개 → 회원 404, 콘텐츠는 이력으로
    ov = overview(oc)
    reg = copy.deepcopy(ov["registry"]["published"]["body"])
    reg["stages"] = [s for s in reg["stages"] if s["id"] != "starter-4-v1"]
    rd = draft(oc, "registry", reg, ov["registry"]["published"]["version"], None)
    assert rd.status_code == 200, rd.text
    pr = oc.post(f"{S}/content/registry/publish", json={"hashes": {"registry": rd.json()["hash"]}})
    assert pr.status_code == 200, pr.text
    assert m.get(f"{T}/stages/starter-4-v1").status_code == 404
    states = db.scalars(
        select(TutorialContent.state).where(TutorialContent.key == "starter-4-v1")
    ).all()
    assert list(states) == ["archived"]


@ac("AC-193")
def test_ac_193_new_version_mid_run_and_record_versions(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User], seeded: None
) -> None:
    oc, _ = owner
    m, mu = login(make_client, db, "8040")
    # 버전 기록 이전의 기존 기록(버전 미상)
    db.add(
        TutorialProgress(
            user_id=mu.id, stage_id=SID, passed=True, best=5, first_passed_at=datetime.now(UTC)
        )
    )
    db.commit()
    before = db.get(TutorialProgress, (mu.id, SID), populate_existing=True)
    assert before is not None and before.passed and before.best_version is None
    run = m.post(f"{T}/stages/{SID}/runs").json()["runId"]
    r = draft(oc, SID, edited(text="진행 중 새 버전"), 1, None)
    oc.post(f"{S}/content/{SID}/publish", json={"hashes": {SID: r.json()["hash"]}})
    j = m.post(f"{T}/runs/{run}/judge", json={"situation": 1, "cell": 1})
    assert j.status_code == 409 and j.json()["error"]["code"] == "content_changed"
    assert "새 버전" in j.json()["error"]["message"]
    after = db.get(TutorialProgress, (mu.id, SID), populate_existing=True)
    assert after is not None and (after.passed, after.best, after.first_passed_at) == (
        before.passed,
        before.best,
        before.first_passed_at,
    )
    # 새로 시작한 회차는 지금 공개 버전으로, 같은 점수는 기록 버전을 바꾸지 않음
    v = overview(oc)[SID]["published"]["version"]
    save(m, SID, 5)
    row = db.get(TutorialProgress, (mu.id, SID), populate_existing=True)
    assert row is not None and row.best_version is None and row.first_passed_version is None
    m2, mu2 = login(make_client, db, "8041")
    save(m2, SID, 4)
    fresh = db.get(TutorialProgress, (mu2.id, SID), populate_existing=True)
    assert fresh is not None and (fresh.best_version, fresh.first_passed_version) == (v, v)
    last = db.scalars(select(TutorialRun).where(TutorialRun.user_id == mu2.id)).first()
    assert last is not None and last.content_version == v


@ac("AC-194")
def test_ac_194_db_version_one_equals_seed_files(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
) -> None:
    m, _ = login(make_client, db, "8050")
    seed_courses = m.get(f"{T}/courses").json()
    seed_stage = m.get(f"{T}/stages/{SID}").json()
    oc, user = owner
    rows = service._ensure_seeded(db, service._rows(db, lock=True))
    db.commit()
    pub = {r.key: r for r in rows if r.state == "published"}
    assert pub["registry"].body == json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    for f in CONTENT_DIR.glob("*.json"):
        body = json.loads(f.read_text(encoding="utf-8"))
        assert pub[body["id"]].body == body and pub[body["id"]].version == 1
        assert pub[body["id"]].content_hash == service.body_hash(body["id"], body)
    source.reset()
    assert m.get(f"{T}/courses").json() == seed_courses
    assert m.get(f"{T}/stages/{SID}").json() == seed_stage
    assert source.loaded() is not None and source.loaded()["source"] == "db"  # type: ignore[index]
