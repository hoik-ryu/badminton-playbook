"""(CP-010 · CP-012) 튜토리얼 Studio — 소유자 전용 접근과 DB 단일 원본 콘텐츠 관리(PRD r21·r23).

- AC-189: SCENARIO_EDITOR_OWNER_USER_ID 소유자(인증)만.
  그 밖(회원·운영진·다른 슈퍼 관리자·정지·비로그인)과 설정 없음·형식 오류는 모두 404
- AC-186(r21)·AC-192: 초안 저장은 형식·참조 검사(r23 완화), 기준 버전·초안 지문 불일치 409,
  같은 요청 반복 안전, 공개 때 전체 검사 — 실패해도 공개 버전 불변
- AC-190: 초안은 회원에게 안 보이고, 공개하면 재시작 없이 다음 요청부터 반영
- AC-191: 지난 버전으로 되돌리면 새 버전으로 공개(이력 유지)
- AC-187(r21): 소유자 미리보기(초안), 회차·기록 없음
- AC-188(r23): 새 스테이지 초안 → 그 스테이지만 공개(등록부의 그 항목 자동) → 공개 철회
- AC-193: 진행 중 새 버전 공개 → 409 안내, 기존 기록 유지, 새 기록에 콘텐츠 버전
- AC-194: 테스트 초기값(tutorialkit) = 마이그레이션 0013 공개 버전 1(본문·지문 동일)
- AC-213–219(r23, C-47): DB 단일 원본·빈 상태, 과정·스테이지 CRUD, 작성 중 초안, 공개 범위,
  철회·삭제, 오래된 기준 거부
"""

import copy
import importlib.util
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
from app.modules.user.models import User
from tests.modules.authkit import kakao_login, make_user
from tests.modules.test_tutorial_scenario import scenario_stage
from tests.modules.tutorialkit import save, seed_rows, seeded  # noqa: F401 — 픽스처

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


def overview(c: TestClient) -> dict[str, Any]:
    r = c.get(f"{S}/content")
    assert r.status_code == 200, r.text
    return r.json()["contents"]  # type: ignore[no-any-return]


def draft(c: TestClient, key: str, body: dict[str, Any], base: int | None, dh: str | None) -> Any:
    return c.put(
        f"{S}/content/{key}/draft", json={"body": body, "baseVersion": base, "draftHash": dh}
    )


def publish(c: TestClient, key: str, h: str) -> Any:
    return c.post(f"{S}/content/{key}/publish", json={"hashes": {key: h}})


def stage_file(sid: str = SID) -> dict[str, Any]:
    return json.loads((CONTENT_DIR / f"{sid}.json").read_text(encoding="utf-8"))  # type: ignore[no-any-return]


def edited(sid: str = SID, text: str = "Studio에서 고친 설명") -> dict[str, Any]:
    body = copy.deepcopy(stage_file(sid))
    body["situations"][0]["description"] = text
    return body


def rows_of(db: Session, key: str) -> list[tuple[int | None, str]]:
    return [
        (r.version, r.state)
        for r in db.scalars(
            select(TutorialContent)
            .where(TutorialContent.key == key)
            .order_by(TutorialContent.id)
            .execution_options(populate_existing=True)
        ).all()
    ]


def member_stage_ids(m: TestClient) -> list[str]:
    return [s["id"] for c in m.get(f"{T}/courses").json()["courses"] for s in c["stages"]]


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
@pytest.mark.usefixtures("seeded")
def test_ac_186_ac_192_draft_save_checks_conflicts_and_keeps_published(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
) -> None:
    oc, _ = owner
    pub = overview(oc)[SID]["published"]
    assert pub["body"] == stage_file() and pub["version"] == 1
    broken = edited()
    del broken["situations"][0]["question"]  # 형식(본문 모양) 오류는 초안도 거부
    r = draft(oc, SID, broken, 1, None)
    assert r.status_code == 422 and r.json()["error"]["code"] == "content_invalid"
    assert overview(oc)[SID]["draft"] is None
    assert draft(oc, SID, edited(), None, None).status_code == 409  # 기준 버전 불일치
    ok = draft(oc, SID, edited(), 1, None)
    assert ok.status_code == 200, ok.text
    h = ok.json()["hash"]
    assert ok.json()["baseVersion"] == 1
    assert draft(oc, SID, edited(), 1, None).status_code == 200  # 같은 본문 다시(중복 요청)
    assert draft(oc, SID, edited(text="다른 창"), 1, None).status_code == 409  # 초안 지문 불일치
    # 정합성 오류(없는 칸)는 초안으로는 저장되고, 공개 때 전체 검사에서 거부 — 공개본 그대로
    bad = edited(text="이어서 고침")
    bad["situations"][0]["answer"] = 99
    r2 = draft(oc, SID, bad, 1, h)
    assert r2.status_code == 200, r2.text
    p = publish(oc, SID, r2.json()["hash"])
    assert p.status_code == 422 and p.json()["error"]["code"] == "content_invalid"
    assert p.json()["error"]["details"]["errors"]
    after = overview(oc)[SID]
    assert after["published"]["body"] == stage_file() and after["published"]["version"] == 1
    assert after["draft"]["body"] == bad  # 작성 중 초안은 남음


@ac("AC-190", "AC-187")
@pytest.mark.usefixtures("seeded")
def test_ac_190_draft_hidden_until_publish_then_live(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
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
    p = publish(oc, SID, h)
    assert p.status_code == 200, p.text
    assert p.json()["published"][SID] == base + 1
    again = publish(oc, SID, h)
    assert again.status_code == 200 and again.json()["repeated"] is True  # 버전이 두 번 오르지 않음
    # 재시작 없이 다음 요청부터 새 버전
    assert m.get(f"{T}/stages/{SID}").json()["situations"][0]["description"] == "Studio 공개본"


@ac("AC-191")
@pytest.mark.usefixtures("seeded")
def test_ac_191_restore_publishes_a_new_version_and_keeps_history(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
) -> None:
    oc, _ = owner
    r = draft(oc, SID, edited(text="버전2"), 1, None)
    publish(oc, SID, r.json()["hash"])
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


@ac("AC-188", "AC-216", "AC-217")
@pytest.mark.usefixtures("seeded")
def test_ac_188_new_stage_publishes_alone_and_can_be_withdrawn(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
) -> None:
    oc, _ = owner
    new = copy.deepcopy(stage_file("starter-3-v1"))
    new["id"], new["no"], new["title"] = "starter-4-v1", 4, "새 스테이지"
    r = draft(oc, "starter-4-v1", new, None, None)  # 새 키(공개 버전 없음)
    assert r.status_code == 200 and r.json()["registryDraft"] is False
    assert overview(oc)["registry"]["draft"] is None  # 등록부 초안을 건드리지 않음
    pr = publish(oc, "starter-4-v1", r.json()["hash"])
    assert pr.status_code == 200, pr.text
    assert pr.json()["registryVersion"] == 2
    m, _ = login(make_client, db, "8030")
    starter = next(c for c in m.get(f"{T}/courses").json()["courses"] if c["id"] == "starter")
    assert [s["id"] for s in starter["stages"]][-1] == "starter-4-v1"
    # 공개 철회 → 회원 404, 콘텐츠는 이력으로, Studio에는 '공개 철회됨'
    w = oc.post(f"{S}/content/starter-4-v1/withdraw", json={"baseVersion": 1})
    assert w.status_code == 200, w.text
    assert m.get(f"{T}/stages/starter-4-v1").status_code == 404
    assert "starter-4-v1" not in member_stage_ids(m)
    assert rows_of(db, "starter-4-v1") == [(1, "archived")]
    entry = overview(oc)["starter-4-v1"]
    assert entry["published"] is None and entry["withdrawn"]["version"] == 1
    assert entry["hasHistory"] is True


@ac("AC-193")
@pytest.mark.usefixtures("seeded")
def test_ac_193_new_version_mid_run_and_record_versions(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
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
    publish(oc, SID, r.json()["hash"])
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
def test_ac_194_test_seed_equals_migration_0013_published_v1(ac_tag: str) -> None:
    """[AC-194] 테스트가 DB에 넣는 초기값(tutorialkit) = 마이그레이션 0013이 넣는 공개 버전 1."""
    path = sorted((CONTENT_DIR.parents[3] / "alembic" / "versions").glob("*_0013_*.py"))[0]
    spec = importlib.util.spec_from_file_location("m0013", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    migration = {r["key"]: (r["body"], r["content_hash"]) for r in mod._seed_rows()}
    seeds = seed_rows()
    assert set(migration) == set(seeds)
    for key, body in seeds.items():
        assert migration[key] == (body, service.body_hash(key, body))


# ── (CP-012) DB 단일 원본 콘텐츠 관리(r23) ──


@ac("AC-213")
def test_ac_213_empty_db_is_empty_and_never_rebuilt_from_files(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
) -> None:
    oc, _ = owner
    m, _ = login(make_client, db, "8100")
    assert m.get(f"{T}/courses").json()["courses"] == []
    assert m.get(f"{T}/stages/{SID}").status_code == 404
    res = oc.get(f"{S}/content").json()
    assert res == {"source": "empty", "contents": {}}
    # 새 과정·스테이지 초안을 저장해도 파일에서 공개 콘텐츠를 만들지 않음
    c = oc.put(f"{S}/courses/drill", json={"name": "연습", "grid": "grid-3x3"})
    assert c.status_code == 200, c.text
    st = scenario_stage("drill-1-v1", course="drill", no=1)
    assert draft(oc, "drill-1-v1", st, None, None).status_code == 200
    published = db.scalar(
        select(func.count()).select_from(TutorialContent).where(TutorialContent.state != "draft")
    )
    assert published == 0
    # 서버 재시작(읽어 둔 내용 비움) 뒤에도 DB 그대로
    source.reset()
    assert m.get(f"{T}/courses").json()["courses"] == []
    ov = overview(oc)
    assert set(ov) == {"registry", "drill-1-v1"}
    assert ov["drill-1-v1"]["draft"]["body"] == st


@ac("AC-214")
@pytest.mark.usefixtures("seeded")
def test_ac_214_courses_and_stages_crud_persist_and_deleted_stays_deleted(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
) -> None:
    oc, _ = owner
    # 과정 추가·수정·순서
    r = oc.put(f"{S}/courses/drill", json={"name": "연습", "grid": "grid-3x3", "released": True})
    assert r.status_code == 200, r.text
    r = oc.put(
        f"{S}/courses/drill", json={"name": "연습 과정", "order": 2, "draftHash": r.json()["hash"]}
    )
    assert r.status_code == 200, r.text
    reg_hash = r.json()["hash"]
    courses = overview(oc)["registry"]["draft"]["body"]["courses"]
    assert next(c for c in courses if c["id"] == "drill")["name"] == "연습 과정"
    # 스테이지가 있는 과정은 지우지 않음
    st = scenario_stage("drill-1-v1", course="drill", no=1)
    d = draft(oc, "drill-1-v1", st, None, None)
    assert d.status_code == 200, d.text
    busy = oc.delete(f"{S}/courses/drill", params={"draftHash": reg_hash})
    assert busy.status_code == 409 and busy.json()["error"]["details"]["stages"] == ["drill-1-v1"]
    # 과정 공개 → 스테이지 공개 → 다른 세션(새 클라이언트·재시작)에서도 같음
    pc = oc.post(f"{S}/courses/publish", json={"draftHash": reg_hash})
    assert pc.status_code == 200, pc.text
    assert publish(oc, "drill-1-v1", d.json()["hash"]).status_code == 200
    source.reset()
    m, _ = login(make_client, db, "8110")
    assert "drill-1-v1" in member_stage_ids(m)
    # 공개된 스테이지 삭제 = 철회 + 초안 정리: 다시 열어도 되살아나지 않고 이력은 남음
    gone = oc.delete(f"{S}/content/drill-1-v1")
    assert gone.status_code == 200 and gone.json()["deleted"] == "unlisted"
    assert "drill-1-v1" not in overview(oc)
    assert "drill-1-v1" not in member_stage_ids(m)
    assert rows_of(db, "drill-1-v1") == [(1, "archived")]
    # 이제 빈 과정 → 삭제(등록부 초안), 과정 공개 뒤 회원 목록에서도 빠짐
    dc = oc.delete(f"{S}/courses/drill")
    assert dc.status_code == 200, dc.text
    assert oc.post(f"{S}/courses/publish", json={"draftHash": dc.json()["hash"]}).status_code == 200
    assert "drill" not in [c["id"] for c in m.get(f"{T}/courses").json()["courses"]]
    # 공개 이력이 없는 새 초안 스테이지 삭제 = 행 완전 삭제
    nd = draft(
        oc,
        "starter-4-v1",
        {**stage_file("starter-3-v1"), "id": "starter-4-v1", "no": 4},
        None,
        None,
    )
    assert nd.status_code == 200, nd.text
    assert (
        oc.delete(f"{S}/content/starter-4-v1", params={"draftHash": "다른 지문"}).status_code == 409
    )
    rm = oc.delete(f"{S}/content/starter-4-v1", params={"draftHash": nd.json()["hash"]})
    assert rm.status_code == 200 and rm.json()["deleted"] == "draft"
    assert rows_of(db, "starter-4-v1") == []


@ac("AC-215")
@pytest.mark.usefixtures("seeded")
def test_ac_215_work_in_progress_draft_saves_and_publish_shows_full_check(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
) -> None:
    oc, _ = owner
    st = scenario_stage("starter-4-v1", no=4)
    empty = {**copy.deepcopy(st), "problems": [], "rallies": []}  # 문제 0개(작성 중)
    r = draft(oc, "starter-4-v1", empty, None, None)
    assert r.status_code == 200, r.text
    p = publish(oc, "starter-4-v1", r.json()["hash"])
    assert p.status_code == 422
    assert any("problems must be 1.." in e for e in p.json()["error"]["details"]["errors"])
    # 문제 추가·삭제·순서 변경을 저장하면 그대로 남음(새로고침 = 다시 읽기)
    full = copy.deepcopy(st)
    full["problems"] = list(reversed(full["problems"]))
    r2 = draft(oc, "starter-4-v1", full, None, r.json()["hash"])
    assert r2.status_code == 200, r2.text
    assert overview(oc)["starter-4-v1"]["draft"]["body"] == full
    one = copy.deepcopy(st)
    one["problems"] = one["problems"][:1]
    one["rallies"] = [{**one["rallies"][0], "problemIds": [one["problems"][0]["id"]]}]
    r3 = draft(oc, "starter-4-v1", one, None, r2.json()["hash"])
    assert r3.status_code == 200, r3.text
    assert overview(oc)["starter-4-v1"]["draft"]["body"]["problems"] == one["problems"]
    # 없는 과정은 참조 오류
    ghost = scenario_stage("ghost-1-v1", course="ghost", no=1)
    g = draft(oc, "ghost-1-v1", ghost, None, None)
    assert g.status_code == 422 and "없는 과정" in g.json()["error"]["details"]["errors"][0]


@ac("AC-216")
@pytest.mark.usefixtures("seeded")
def test_ac_216_publishing_one_stage_does_not_publish_other_drafts(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
) -> None:
    oc, _ = owner
    m, _ = login(make_client, db, "8130")
    before_courses = m.get(f"{T}/courses").json()
    # 다른 스테이지 초안 + 과정 이름 변경(등록부 초안)
    other = draft(oc, "starter-2-v1", edited("starter-2-v1", "다른 초안"), 1, None)
    assert other.status_code == 200
    rename = oc.put(f"{S}/courses/starter", json={"name": "왕초보"})
    assert rename.status_code == 200
    mine = draft(oc, SID, edited(text="이것만 공개"), 1, None)
    # 두 키를 한 번에 공개하려 하면 거부(아무것도 안 바뀜)
    both = oc.post(
        f"{S}/content/{SID}/publish",
        json={"hashes": {SID: mine.json()["hash"], "registry": rename.json()["hash"]}},
    )
    assert both.status_code == 422 and both.json()["error"]["code"] == "single_publish_only"
    assert publish(oc, SID, mine.json()["hash"]).status_code == 200
    after = m.get(f"{T}/courses").json()
    assert [(c["id"], c["name"]) for c in after["courses"]] == [
        (c["id"], c["name"]) for c in before_courses["courses"]
    ]  # 과정 이름은 그대로
    assert m.get(f"{T}/stages/{SID}").json()["situations"][0]["description"] == "이것만 공개"
    assert m.get(f"{T}/stages/starter-2-v1").json()["situations"][0]["description"] != "다른 초안"
    ov = overview(oc)
    assert ov["starter-2-v1"]["draft"] is not None and ov["registry"]["draft"] is not None
    # 과정 공개는 과정 정보만(다른 스테이지 초안은 그대로 초안)
    pc = oc.post(f"{S}/courses/publish", json={"draftHash": ov["registry"]["draft"]["hash"]})
    assert pc.status_code == 200, pc.text
    names = {c["id"]: c["name"] for c in m.get(f"{T}/courses").json()["courses"]}
    assert names["starter"] == "왕초보"
    assert overview(oc)["starter-2-v1"]["draft"] is not None
    assert m.get(f"{T}/stages/starter-2-v1").json()["situations"][0]["description"] != "다른 초안"


@ac("AC-217")
@pytest.mark.usefixtures("seeded")
def test_ac_217_withdraw_and_delete_keep_history_and_learning_records(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
) -> None:
    oc, _ = owner
    m, mu = login(make_client, db, "8140")
    save(m, SID, 5)
    assert oc.post(f"{S}/content/{SID}/withdraw", json={"baseVersion": 2}).status_code == 409
    w = oc.post(f"{S}/content/{SID}/withdraw", json={"baseVersion": 1})
    assert w.status_code == 200, w.text
    assert SID not in member_stage_ids(m)
    assert m.get(f"{T}/stages/{SID}").status_code == 404
    assert db.get(TutorialProgress, (mu.id, SID), populate_existing=True) is not None
    assert [v["version"] for v in oc.get(f"{S}/content/{SID}/versions").json()] == [1]
    assert overview(oc)[SID]["withdrawn"]["version"] == 1
    # 다시 공개(이력에서 되돌리기) → 회원 목록에 다시
    res = oc.post(f"{S}/content/{SID}/versions/1/restore", json={"baseVersion": None})
    assert res.status_code == 200, res.text
    assert SID in member_stage_ids(m)
    # 삭제(공개 이력 있음) = 철회 + 초안 정리, Studio 목록에서도 빠지고 이력은 남음
    d = draft(oc, SID, edited(text="지울 초안"), 2, None)
    gone = oc.delete(f"{S}/content/{SID}", params={"draftHash": d.json()["hash"]})
    assert gone.status_code == 200 and gone.json()["deleted"] == "unlisted"
    assert SID not in overview(oc) and SID not in member_stage_ids(m)
    assert rows_of(db, SID) == [(1, "archived"), (2, "archived")]
    assert db.get(TutorialProgress, (mu.id, SID), populate_existing=True) is not None


@ac("AC-218")
@pytest.mark.usefixtures("seeded")
def test_ac_218_stale_base_is_rejected_after_other_window_publishes(
    ac_tag: str, make_client: Factory, db: Session, owner: tuple[TestClient, User]
) -> None:
    oc, _ = owner
    a = draft(oc, SID, edited(text="창 A"), 1, None)
    assert publish(oc, SID, a.json()["hash"]).status_code == 200  # 다른 창이 공개(버전 2)
    stale = draft(oc, SID, edited(text="창 B — 버전 1 기준"), 1, None)
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "stale_base"
    assert stale.json()["error"]["details"]["currentVersion"] == 2
    assert overview(oc)[SID]["published"]["body"]["situations"][0]["description"] == "창 A"
