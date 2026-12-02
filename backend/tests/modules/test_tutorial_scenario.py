"""(CP-009) 튜토리얼 시나리오 형식·로컬 전용 콘텐츠 저장(PRD r20 AC-117 보강·AC-185·AC-186).

- 실제 콘텐츠 파일은 건드리지 않습니다: 등록부·content를 임시 폴더로 복사해 그 경로로 바꿔 끼움.
- AC-117(r20): 시나리오 형식 검사(정답 1개 이상·모든 칸 판정·질문 시점·좌표·연결·최종 대형·문제 수)
- AC-185: 공개 조회에 판정 데이터 없음(연속 문제 시작 상태도 숨김),
  서버 판정(근접 = 허용)·판정 뒤 공개
- AC-186: APP_ENV=local + 운영진만, 검사 실패·지문 불일치면 쓰지 않음, 백업·원자적 쓰기,
  재시작 없이 반영, 새 스테이지·삭제·백업 복원
"""

import copy
import json
import shutil
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy.orm import Session

from app.modules.tutorial import content as content_module
from app.modules.tutorial import dev as dev_module
from app.modules.tutorial import registry as registry_module
from app.modules.tutorial.scenario import ScenarioStage, validate_scenario
from tests.modules.authkit import kakao_login, make_user

Factory = Callable[[], TestClient]
BASE = "/api/me/tutorial"


def ac(*ids: str) -> pytest.MarkDecorator:
    """JUnit 이름에 [AC-xxx]가 들어가도록(다른 모듈과 같은 방식)."""
    tag = ", ".join(ids)
    return pytest.mark.parametrize("ac_tag", [tag], ids=[tag])


SID = "starter-1-v1"
SECRET = {"answers", "recommended", "final", "afterEvents", "feedback", "formation", "target"}


def zc(n: int, side: str, g: int) -> dict[str, float]:
    cols = 2 if g == 6 else 3
    r, c = divmod(n - 1, cols)
    y0 = 0.0 if side == "opp" else 0.5
    return {"x": (c + 0.5) / cols, "y": y0 + (r + 0.5) * (0.5 / 3)}


def state(**over: Any) -> dict[str, Any]:
    s = {
        "oppA": zc(2, "opp", 9),
        "oppB": zc(8, "opp", 9),
        "me": zc(4, "our", 9),
        "partner": zc(6, "our", 9),
        "shuttle": {**zc(8, "opp", 9), "h": 1.0, "status": "ready"},
    }
    s.update(over)
    return s


def scenario_stage(stage_id: str = SID, course: str = "starter", no: int = 1) -> dict[str, Any]:
    """검증용 2문제: 독립(9분할, 정답 2칸·근접 1칸) → 연속(6분할)."""
    ans9: dict[str, dict[str, Any]] = {
        str(z): {"verdict": "wrong", "feedback": f"{z}번은 아님"} for z in range(1, 10)
    }
    ans9["5"] = {
        "verdict": "correct",
        "feedback": "가운데로",
        "formation": {"partner": zc(3, "our", 9)},
    }
    ans9["4"] = {"verdict": "correct", "feedback": "그대로도 좋음"}
    ans9["6"] = {"verdict": "near", "feedback": "조금 왼쪽"}
    ans6 = {str(z): {"verdict": "wrong", "feedback": "아님"} for z in range(1, 7)}
    ans6["4"] = {"verdict": "correct", "feedback": "오른쪽 수비"}
    p1 = {
        "id": "p1",
        "title": "드롭 대응",
        "situation": "상대 드롭",
        "prompt": "어디로?",
        "goal": "",
        "hint": "",
        "link": {"mode": "independent", "prevId": None},
        "grids": {"our": 9, "opp": 9, "answer": 9},
        "initial": state(),
        "events": [
            {
                "id": "e1",
                "kind": "shot",
                "withPrev": False,
                "delayMs": 300,
                "durationMs": 1000,
                "hitter": "oppB",
                "shotType": "drop",
                "from": None,
                "to": zc(3, "our", 9),
                "after": "receivable",
            },
            {
                "id": "e2",
                "kind": "move",
                "withPrev": True,
                "delayMs": 200,
                "durationMs": 700,
                "player": "partner",
                "to": {"x": 0.78, "y": 0.615},
            },
        ],
        "askAt": {"eventId": "e2", "progress": 1},
        "choiceMoveMs": 600,
        "answers": {"6": {}, "9": ans9},
        "recommended": {"me": zc(5, "our", 9)},
        "afterEvents": [],
        "final": state(
            me=zc(5, "our", 9),
            partner={"x": 0.78, "y": 0.615},
            shuttle={**zc(3, "our", 9), "h": 0.6, "status": "receivable"},
        ),
        "finalMoveMs": 800,
        "branches": None,
    }
    p2 = {
        "id": "p2",
        "title": "언더 뒤",
        "situation": "파트너 언더",
        "prompt": "어디로?",
        "goal": "",
        "hint": "",
        "link": {"mode": "continued", "prevId": "p1"},
        "grids": {"our": 9, "opp": 9, "answer": 6},
        "initial": None,
        "events": [
            {
                "id": "e3",
                "kind": "shot",
                "withPrev": False,
                "delayMs": 0,
                "durationMs": 1300,
                "hitter": "partner",
                "shotType": "lift",
                "from": None,
                "to": zc(3, "opp", 9),
                "after": "receivable",
            }
        ],
        "askAt": {"eventId": "e3", "progress": 0.35},
        "choiceMoveMs": 600,
        "answers": {"6": ans6, "9": {}},
        "recommended": {},
        "afterEvents": [],
        "final": None,
        "finalMoveMs": 800,
        "branches": None,
    }
    return {
        "id": stage_id,
        "course": course,
        "no": no,
        "version": 1,
        "title": "나란히 수비 대형",
        "minutes": 3,
        "thumbnail": "AST-029",
        "format": "scenario-v1",
        "rallies": [
            {"id": "r1", "title": "드롭 → 언더", "kind": "rally", "problemIds": ["p1", "p2"]}
        ],
        "problems": [p1, p2],
    }


def codes(errors: list[str]) -> str:
    return "\n".join(errors)


@ac("AC-117")
def test_ac_117_scenario_format_is_validated(
    ac_tag: str,
) -> None:
    """[AC-117] 시나리오 형식 콘텐츠의 형식·정합성 자동 검사."""
    ok = ScenarioStage.model_validate(scenario_stage())
    assert validate_scenario(ok, 2) == []
    assert "registry says 5" in codes(validate_scenario(ok, 5))
    broken = scenario_stage()
    p1, p2 = broken["problems"]
    for z in p1["answers"]["9"].values():
        z["verdict"] = "wrong"
    del p2["answers"]["6"]["3"]
    p1["final"] = None
    p1["events"][0]["hitter"] = None
    p1["initial"]["me"] = {"x": 0.5, "y": 0.2}
    p2["askAt"] = None
    errs = codes(validate_scenario(ScenarioStage.model_validate(broken), 2))
    for needle in [
        "at least one correct zone",
        "verdict missing for zones 3",
        "final formation required",
        "shot hitter required",
        "me must stay on my half",
        "askAt (질문 시점) required",
    ]:
        assert needle in errs, needle
    many = scenario_stage()
    many["problems"] = [copy.deepcopy(many["problems"][0]) | {"id": f"p{i}"} for i in range(17)]
    assert "problems must be 1..16" in codes(
        validate_scenario(ScenarioStage.model_validate(many), 17)
    )
    orphan = scenario_stage()
    orphan["problems"].reverse()
    assert "must follow an earlier problem" in codes(
        validate_scenario(ScenarioStage.model_validate(orphan), 2)
    )


@pytest.fixture
def sandbox(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    """등록부·콘텐츠를 임시 폴더로 복사해 바꿔 끼움(실제 파일 보호)."""
    content = tmp_path / "content"
    shutil.copytree(content_module.CONTENT_DIR, content, ignore=shutil.ignore_patterns("*.md"))
    reg = tmp_path / "stage_registry.json"
    shutil.copy(registry_module.REGISTRY_PATH, reg)
    monkeypatch.setattr(content_module, "CONTENT_DIR", content)
    monkeypatch.setattr(registry_module, "REGISTRY_PATH", reg)
    monkeypatch.setattr(dev_module, "BACKUP_DIR", tmp_path / "backups")
    yield tmp_path


def login(make_client: Factory, db: Session, kid: str, role: str = "member") -> TestClient:
    c = make_client()
    make_user(db, name=f"사용자{kid}", kakao_id=kid, role=role)
    kakao_login(c, kid)
    return c


def put(c: TestClient, stage: dict[str, Any], base: str | None) -> Any:
    return c.put(f"{BASE}/dev/content/{stage['id']}", json={"stage": stage, "baseHash": base})


E2E = {"app_env": "e2e", "session_secret": SecretStr("s" * 40)}


@pytest.mark.parametrize("settings_patch", [E2E])
@ac("AC-186")
def test_ac_186_dev_api_absent_outside_local(
    ac_tag: str, make_client: Factory, db: Session, sandbox: Path
) -> None:
    """[AC-186] 로컬 개발 환경(APP_ENV=local)이 아니면 콘텐츠 관리 API가 없음(404)."""
    admin = login(make_client, db, "9501", "admin")
    assert admin.get(f"{BASE}/dev/status").status_code == 404
    assert put(admin, scenario_stage(), None).status_code == 404


@ac("AC-186")
def test_ac_186_dev_api_is_admin_only(
    ac_tag: str, make_client: Factory, db: Session, sandbox: Path
) -> None:
    """[AC-186] 콘텐츠 관리 API는 운영진만."""
    member = login(make_client, db, "9502")
    assert member.get(f"{BASE}/dev/status").status_code == 403
    admin = login(make_client, db, "9503", "admin")
    assert admin.get(f"{BASE}/dev/status").json()["enabled"] is True


@ac("AC-186", "AC-188")
def test_ac_186_save_validates_backs_up_and_reflects_without_restart(
    ac_tag: str, make_client: Factory, db: Session, sandbox: Path
) -> None:
    """[AC-186] [AC-188] 검사·백업 뒤 재시작 없이 반영, 지문이 다르면 409."""
    admin = login(make_client, db, "9504", "admin")
    before = admin.get(f"{BASE}/dev/content").json()
    assert set(before["stages"]) >= {SID} and before["hashes"][SID]
    original = (sandbox / "content" / f"{SID}.json").read_bytes()
    # 검사 실패 → 쓰지 않음
    bad = scenario_stage()
    for z in bad["problems"][0]["answers"]["9"].values():
        z["verdict"] = "wrong"
    r = put(admin, bad, before["hashes"][SID])
    assert r.status_code == 422 and r.json()["error"]["code"] == "content_invalid"
    assert "at least one correct zone" in json.dumps(r.json()["error"]["details"])
    assert (sandbox / "content" / f"{SID}.json").read_bytes() == original
    # 지문 불일치 → 409
    assert put(admin, scenario_stage(), "0" * 16).status_code == 409
    # 정상 저장
    r = put(admin, scenario_stage(), before["hashes"][SID])
    assert r.status_code == 200, r.text
    saved = r.json()
    assert (sandbox / "backups" / saved["backup"] / f"{SID}.json").read_bytes() == original
    reg = json.loads((sandbox / "stage_registry.json").read_text())
    assert next(s for s in reg["stages"] if s["id"] == SID)["situations"] == 2
    assert json.loads((sandbox / "content" / f"{SID}.json").read_text())["format"] == "scenario-v1"
    # 재시작 없이 다음 요청부터 새 콘텐츠
    member = login(make_client, db, "9505")
    stage = member.get(f"{BASE}/stages/{SID}").json()
    assert stage["format"] == "scenario-v1" and len(stage["situations"]) == 2
    courses = member.get(f"{BASE}/courses").json()
    starter = next(c for c in courses["courses"] if c["id"] == "starter")
    assert next(s for s in starter["stages"] if s["id"] == SID)["situations"] == 2
    # 다시 저장할 때는 새 지문이 필요
    assert put(admin, scenario_stage(), before["hashes"][SID]).status_code == 409
    assert put(admin, scenario_stage(), saved["hash"]).status_code == 200


@ac("AC-188", "AC-186")
def test_ac_186_new_stage_delete_and_restore(
    ac_tag: str, make_client: Factory, db: Session, sandbox: Path
) -> None:
    """[AC-188] [AC-186] 같은 원본으로 새 스테이지 추가·삭제·백업 복원."""
    admin = login(make_client, db, "9506", "admin")
    new = scenario_stage("starter-4-v1", "starter", 4)
    r = put(admin, new, None)
    assert r.status_code == 200, r.text
    reg = json.loads((sandbox / "stage_registry.json").read_text())
    ids = [s["id"] for s in reg["stages"]]
    assert ids.index("starter-4-v1") == ids.index("starter-3-v1") + 1  # 과정 안 순서 유지
    assert (
        put(admin, scenario_stage("starter-4-v1", "starter", 4), None).status_code == 409
    )  # 이미 있음
    d = admin.delete(f"{BASE}/dev/content/starter-4-v1", params={"baseHash": r.json()["hash"]})
    assert d.status_code == 200
    assert not (sandbox / "content" / "starter-4-v1.json").exists()
    assert "starter-4-v1" not in (sandbox / "stage_registry.json").read_text()
    backup = d.json()["backup"]
    assert any(b["name"] == backup for b in admin.get(f"{BASE}/dev/backups").json())
    res = admin.post(f"{BASE}/dev/backups/{backup}/restore", json={"stageId": "starter-4-v1"})
    assert res.status_code == 200, res.text
    assert (sandbox / "content" / "starter-4-v1.json").exists()


@ac("AC-185", "AC-117")
def test_ac_185_public_payload_hides_judging_data_and_judge_reveals(
    ac_tag: str, make_client: Factory, db: Session, sandbox: Path
) -> None:
    """[AC-185] [AC-117] 공개 응답에는 판정 데이터가 없고, 판정 뒤에만 공개."""
    admin = login(make_client, db, "9507", "admin")
    base = admin.get(f"{BASE}/dev/content").json()["hashes"][SID]
    assert put(admin, scenario_stage(), base).status_code == 200
    m = login(make_client, db, "9508")
    stage = m.get(f"{BASE}/stages/{SID}").json()
    problems = stage["scenario"]["problems"]
    keys = {k for p in problems for k in p}
    assert not keys & SECRET
    assert problems[1]["initial"] is None  # 이전 문제 최종 대형은 그 문제 판정 뒤 공개
    run_id = m.post(f"{BASE}/stages/{SID}/runs").json()["runId"]
    j1 = m.post(f"{BASE}/runs/{run_id}/judge", json={"situation": 1, "cell": 6}).json()
    assert (j1["verdict"], j1["points"]) == ("allow", 0)  # 근접 = 허용
    assert j1["scenario"]["feedback"] == "조금 왼쪽" and j1["scenario"]["final"]["me"] == zc(
        5, "our", 9
    )
    assert j1["scenario"]["correct"] == [4, 5] and j1["scenario"]["near"] == [6]
    j1b = m.post(f"{BASE}/runs/{run_id}/judge", json={"situation": 1, "cell": 5}).json()
    assert (j1b["verdict"], j1b["firstVerdict"], j1b["points"]) == ("correct", "allow", 0)
    assert j1b["scenario"]["formation"] == {"partner": zc(3, "our", 9)}  # 칸별 대응 대형
    assert (
        m.post(f"{BASE}/runs/{run_id}/judge", json={"situation": 2, "cell": 7}).status_code == 422
    )  # 6분할
    j2 = m.post(f"{BASE}/runs/{run_id}/judge", json={"situation": 2, "cell": 4}).json()
    assert (j2["verdict"], j2["points"]) == ("correct", 1)
    done = m.put(f"{BASE}/stages/{SID}", json={"runId": run_id}).json()
    assert done["run"]["score"] == 1 and done["run"]["total"] == 2
    review = m.get(f"{BASE}/runs/{run_id}").json()
    assert review["scenarioReview"][0]["no"] == 1 and review["scenarioReview"][0]["correct"] == [
        4,
        5,
    ]


@ac("AC-186")
def test_ac_186_registry_rewrite_keeps_original_formatting(
    ac_tag: str,
) -> None:
    """[AC-186] 저장 때 등록부를 다시 써도 기존 표기(한 줄 항목·중괄호 안 공백) 유지."""
    from app.modules.tutorial import dev
    from app.modules.tutorial.registry import REGISTRY_PATH

    text = REGISTRY_PATH.read_text(encoding="utf-8")
    assert dev._dump_registry(json.loads(text)) == text


@ac("AC-113", "AC-114")
def test_ac_113_ac_114_landing_cell_is_judged_apart_from_answer_and_partner_moves(
    ac_tag: str, make_client: Factory, db: Session, sandbox: Path
) -> None:
    """[AC-113] 떨어지는 칸을 골라도 정답이 아니면 오답. [AC-114] 파트너는 데이터대로 이동."""
    f = sandbox / "content" / f"{SID}.json"
    raw = json.loads(f.read_text(encoding="utf-8"))
    s1 = raw["situations"][0]
    assert s1["answer"] == 6 and 3 not in s1["allow"]
    s1["shuttle"]["landing"] = [15.25, 100.5]  # 3번 칸 중심(2×3)
    s1["shuttle"]["landingCell"] = 3
    f.write_text(json.dumps(raw, ensure_ascii=False, indent=2), encoding="utf-8")
    member = login(make_client, db, "9511")
    run = member.post(f"{BASE}/stages/{SID}/runs").json()["runId"]
    j = member.post(f"{BASE}/runs/{run}/judge", json={"situation": 1, "cell": 3}).json()
    assert (j["landingCell"], j["answer"], j["verdict"]) == (3, 6, "wrong")
    assert j["move"]["partnerCell"] == s1.get("partnerByCell", {}).get("3", s1["partnerCell"])
    ok = member.post(f"{BASE}/runs/{run}/judge", json={"situation": 1, "cell": 6}).json()
    assert ok["verdict"] == "correct" and ok["correctMove"]["partnerCell"] == s1["partnerCell"]
