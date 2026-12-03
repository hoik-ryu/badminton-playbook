"""(CP-011) 단계형 교육 시나리오(scenario-v2) — PRD r22 FR-028~032, C-43~46, ASM-040.

- 판정 골든: frontend lesson/judge.ts와 같은 결과
  (tests/golden/lesson_judge.json, 예시 스테이지 lesson_sample.json)
- AC-117(r22): 단계형 검사(단계·동작·문제 유형별 필수 값·서브 점수 상태·순서 지점)
- AC-212: 공개 응답에 정답·해설·보기별 해설·판정 뒤 재생·칸별 판정·문제 안 기술 이름이 없음
- AC-200·203·205: 서버 판정·첫 판정만 점수(근접 = 허용 0점), 서브 규칙 계산,
  순서 지점별 판정과 전 지점 첫 시도 정답만 1점
- AC-210(C-44): 같은 과정·순번의 새 ID 스테이지는 등록부에서 그 자리를 교체(공개 전까지 초안)
실제 콘텐츠 파일은 건드리지 않음(테스트 DB에 Studio 경로로 공개).
"""

import copy
import json
import uuid
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.studio import service
from app.modules.tutorial import source
from app.modules.tutorial.models import TutorialContent, TutorialRun
from app.modules.tutorial.scenario_v2 import (
    LessonStage,
    after_rally,
    judge,
    public_lesson,
    serve_of,
    validate_lesson,
)
from tests.modules.authkit import kakao_login, make_user
from tests.modules.tutorialkit import seed_published

Factory = Callable[[], TestClient]
BASE = "/api/me/tutorial"
GOLDEN = Path(__file__).parents[1] / "golden"
SAMPLE: dict[str, Any] = json.loads((GOLDEN / "lesson_sample.json").read_text(encoding="utf-8"))
SID = "starter-1-v2"


def ac(*ids: str) -> pytest.MarkDecorator:
    tag = ", ".join(ids)
    return pytest.mark.parametrize("ac_tag", [tag], ids=[tag])


def sample(**over: Any) -> dict[str, Any]:
    s = copy.deepcopy(SAMPLE)
    s.update({"id": SID, "course": "starter", "no": 1, "version": 2})
    s.update(over)
    return s


def step_index(body: dict[str, Any], sid: str) -> int:
    return next(i for i, s in enumerate(body["steps"]) if s["id"] == sid)


@ac("AC-200", "AC-203", "AC-205")
def test_judge_matches_frontend_golden(ac_tag: str) -> None:
    """[AC-200] [AC-203] [AC-205] 서버 판정 = 프런트 judge.ts(골든 JSON) — 모든 문제 유형."""
    st = LessonStage.model_validate(SAMPLE)
    cases = json.loads((GOLDEN / "lesson_judge.json").read_text(encoding="utf-8"))
    assert len(cases) >= 20
    for c in cases:
        got = judge(st, step_index(SAMPLE, c["step"]), c["answer"], c.get("first"))
        assert got == c["expected"], c


@ac("AC-203")
def test_doubles_serve_rules(ac_tag: str) -> None:
    """[AC-203] BWF 복식 규칙: 짝수 오른쪽·홀수 왼쪽.

    서브팀 득점은 같은 서버 좌우 교대, 리시브팀 득점은 서브권 이동."""
    s0 = {"us": 0, "them": 0, "serving": "us", "usRight": "me", "themRight": "oppA"}
    assert serve_of(s0) == {"team": "us", "server": "me", "side": "right", "receiver": "oppA"}
    s1 = after_rally(s0, "us")
    assert serve_of(s1)["server"] == "me" and serve_of(s1)["side"] == "left"
    t1 = after_rally(s0, "them")
    assert (t1["serving"], t1["usRight"], serve_of(t1)["server"]) == ("them", "me", "oppB")
    back = after_rally(t1, "us")
    assert serve_of(back) == {"team": "us", "server": "partner", "side": "left", "receiver": "oppB"}


def errs(body: dict[str, Any], situations: int | None = None) -> str:
    return "\n".join(validate_lesson(LessonStage.model_validate(body), situations))


@ac("AC-117", "AC-209")
def test_ac_117_lesson_format_is_validated(ac_tag: str) -> None:
    """[AC-117] [AC-209] 단계형 검사: 예시는 통과, 빠진 값·잘못된 연결은 이유와 함께 거부."""
    assert errs(SAMPLE, 11) == ""
    assert "11 questions, registry says 10" in errs(SAMPLE, 10)
    bad = copy.deepcopy(SAMPLE)
    q = bad["steps"][step_index(bad, "q-multi")]["q"]
    q["answer"] = ["nope"]
    q["feedback"]["near"] = ""
    e = errs(bad)
    assert "answer must be choice ids" in e and "feedback near" in e
    bad = copy.deepcopy(SAMPLE)
    bad["steps"][step_index(bad, "q-tech")]["q"]["reviewStepId"] = "q-cards"
    assert "must point to a non-question step" in errs(bad)
    bad = copy.deepcopy(SAMPLE)
    bad["steps"] = [s for s in bad["steps"] if s["id"] != "s-score"]  # 서브 문제 앞 점수판 없음
    assert "needs a score state" in errs(bad)
    bad = copy.deepcopy(SAMPLE)
    bad["steps"][step_index(bad, "q-seq")]["q"]["checkpoints"] = bad["steps"][
        step_index(bad, "q-seq")
    ]["q"]["checkpoints"][:1]
    assert "at least 2 checkpoints" in errs(bad)
    bad = copy.deepcopy(SAMPLE)
    bad["steps"][step_index(bad, "s-demo")]["actions"][1]["shot"]["traj"]["ms"] = 0
    assert "traj.ms" in errs(bad)
    bad = copy.deepcopy(SAMPLE)
    bad["steps"][step_index(bad, "q-player")]["actions"][0]["players"]["me"] = {"x": 0.5, "y": 0.2}
    assert "setup me invalid" in errs(bad)


SECRET_Q = {"answer", "feedback", "after", "zones"}


@ac("AC-212", "AC-201")
def test_ac_212_public_lesson_hides_answers_and_technique_names(ac_tag: str) -> None:
    """[AC-212] [AC-201] 공개 단계에 문제의 정답·해설·판정 뒤 재생·칸별 판정·
    보기 해설·기술 이름이 없음.
    설명·시연·비교 단계는 그대로(기술 이름 포함)."""
    pub = public_lesson(LessonStage.model_validate(SAMPLE))
    text = json.dumps(pub, ensure_ascii=False)
    for s in pub["steps"]:
        if s["kind"] != "question":
            continue
        assert not set(s["q"]) & SECRET_Q
        assert all("feedback" not in c for c in s["q"]["choices"])
        for cp in s["q"].get("checkpoints") or []:
            assert "answer" not in cp and "feedback" not in cp
        shots = [a["shot"] for a in s["actions"] if a["t"] == "shot"]
        shots += [c["shot"] for c in s["q"]["choices"] if c.get("shot")]
        assert all(x["technique"] is None for x in shots)
    demo = next(s for s in pub["steps"] if s["id"] == "s-demo")
    assert demo["actions"][1]["shot"]["technique"] == "drop"
    assert "헤어핀은 네트 앞" not in text


@pytest.fixture(autouse=True)
def _fresh_source() -> Iterator[None]:
    source.reset()
    yield
    source.reset()


def publish_stage(db: Session, body: dict[str, Any]) -> None:
    """Studio와 같은 경로: 초기값을 공개 버전 1로 명시적으로 넣은 뒤(C-47 — 서버는 파일을 읽지 않음)
    초안 저장 → 그 스테이지만 공개(등록부의 같은 과정·순번 자리를 교체, AC-216)."""
    seed_published(db)
    author = make_user(db, name="Studio", role="member").id
    r = service.save_draft(db, body["id"], body, None, None, author)
    service.publish(db, [body["id"]], {body["id"]: r["hash"]}, author)


def login(make_client: Factory, db: Session, kid: str) -> TestClient:
    c = make_client()
    make_user(db, name=f"사용자{kid}", kakao_id=kid, role="member")
    kakao_login(c, kid)
    return c


@ac("AC-210", "AC-216")
def test_ac_210_new_version_stage_replaces_same_course_and_number_on_publish(
    ac_tag: str, db: Session
) -> None:
    """[AC-210] [AC-216] 새 ID 스테이지 초안은 공개 전엔 회원 무변경(등록부 초안도 건드리지 않음),
    공개하면 공개 등록부의 같은 과정·순번 자리를 교체하고 이전 스테이지는 이력으로."""
    seed_published(db)
    author = make_user(db, name="Studio", role="member").id
    r = service.save_draft(db, SID, sample(), None, None, author)
    assert r["registryDraft"] is False
    assert (
        db.scalar(
            select(TutorialContent).where(
                TutorialContent.key == "registry", TutorialContent.state == "draft"
            )
        )
        is None
    )

    def published(key: str) -> TutorialContent | None:
        return db.scalar(
            select(TutorialContent).where(
                TutorialContent.key == key, TutorialContent.state == "published"
            )
        )

    reg = published("registry")
    assert reg is not None and "starter-1-v1" in [s["id"] for s in reg.body["stages"]]
    service.publish(db, [SID], {SID: r["hash"]}, author)
    reg = published("registry")
    assert reg is not None and reg.version == 2
    ids = [s["id"] for s in reg.body["stages"]]
    assert SID in ids and "starter-1-v1" not in ids
    assert published("starter-1-v1") is None  # 이력으로(행은 남음)


def ask(m: TestClient, run_id: str, no: int, **answer: Any) -> dict[str, Any]:
    r = m.post(f"{BASE}/runs/{run_id}/judge", json={"situation": no, "answer": answer})
    assert r.status_code == 200, r.text
    out: dict[str, Any] = r.json()
    return out


@ac("AC-200", "AC-203", "AC-205", "AC-212", "AC-092")
def test_lesson_run_flow_scores_first_verdicts_only(
    ac_tag: str, make_client: Factory, db: Session
) -> None:
    """[AC-200] [AC-203] [AC-205] [AC-212] [AC-092] 공개 조회 → 회차 → 유형별 판정 → 저장.
    복수 빠뜨림은 근접(0점, 재도전해도 0점), 서브는 점수 상태로 계산,
    순서는 지점 순서대로·전부 첫 정답만 1점."""
    publish_stage(db, sample())
    m = login(make_client, db, "9611")
    stage = m.get(f"{BASE}/stages/{SID}").json()
    assert stage["format"] == "scenario-v2" and len(stage["situations"]) == 11
    q_steps = [s for s in stage["lesson"]["steps"] if s["kind"] == "question"]
    assert all("answer" not in s["q"] for s in q_steps)
    run_id = m.post(f"{BASE}/stages/{SID}/runs").json()["runId"]
    j = ask(m, run_id, 1, choices=["smash"])
    assert (j["verdict"], j["points"]) == ("correct", 1)
    j = ask(m, run_id, 2, choices=["A"])
    assert (j["verdict"], j["points"]) == ("wrong", 0)
    assert j["lesson"]["techniques"]["C"] == "drop" and j["lesson"]["marks"]["C"] == "correct"
    j = ask(m, run_id, 3, choices=["clear", "drop"])
    assert (j["verdict"], j["points"]) == ("allow", 0) and j["lesson"]["correct"] == []
    j = ask(m, run_id, 3, choices=["clear", "drop", "smash"])  # 재도전 정답도 0점
    assert (j["verdict"], j["firstVerdict"], j["points"]) == ("correct", "allow", 0)
    ask(m, run_id, 4, choices=["in"])
    ask(m, run_id, 5, choices=["foul"])
    j = ask(m, run_id, 6, server="me", side="left")
    assert j["verdict"] == "correct" and j["lesson"]["serve"] == {"server": "me", "side": "left"}
    assert ask(m, run_id, 7, server="me", side="right")["verdict"] == "correct"
    assert ask(m, run_id, 8, player="partner")["verdict"] == "correct"
    bad_zone = m.post(f"{BASE}/runs/{run_id}/judge", json={"situation": 9, "answer": {"zone": 7}})
    assert bad_zone.status_code == 422
    assert ask(m, run_id, 9, zone=3)["verdict"] == "allow"
    assert ask(m, run_id, 10, choices=["defense"])["points"] == 1
    # 순서 문제: 지점 순서대로만, 지점 2 오답 → 문제 0점(지점 3 정답이어도)
    skip = m.post(
        f"{BASE}/runs/{run_id}/judge",
        json={"situation": 11, "answer": {"checkpoint": 1, "choices": ["attack"]}},
    )
    assert (skip.status_code, skip.json()["error"]["details"]) == (
        409,
        {"next": 11, "checkpoint": 0},
    )
    j = ask(m, run_id, 11, checkpoint=0, choices=["front"])
    assert (j["verdict"], j["firstVerdict"]) == ("correct", None)
    run = db.scalar(select(TutorialRun).where(TutorialRun.id == uuid.UUID(run_id)))
    assert run is not None and run.first_verdicts[10] == "1"
    early = m.put(f"{BASE}/stages/{SID}", json={"runId": run_id})
    assert early.status_code == 409  # 순서 문제가 끝나지 않음
    j = ask(m, run_id, 11, checkpoint=1, choices=["defense"])
    assert (j["verdict"], j["firstVerdict"], j["lesson"]["checkpoint"]["last"]) == (
        "wrong",
        "wrong",
        False,
    )
    j = ask(m, run_id, 11, checkpoint=2, choices=["net"])
    assert j["lesson"]["checkpoint"] == {
        "index": 2,
        "verdict": "correct",
        "feedback": "짧은 리턴을 마무리해요.",
        "last": True,
        "allFirst": False,
    }
    assert (j["verdict"], j["points"]) == ("correct", 0)
    done = m.put(f"{BASE}/stages/{SID}", json={"runId": run_id}).json()
    # 정답: 1·4·5·6·7·8·10 = 7점 / 11 (근접 2개는 0점)
    assert (done["run"]["score"], done["run"]["total"]) == (7, 11)
    review = m.get(f"{BASE}/runs/{run_id}").json()
    by_no = {x["no"]: x for x in review["lessonReview"]}
    assert set(by_no) == {2, 3, 9, 11}
    assert by_no[3]["kind"] == "allow" and by_no[3]["answer"] == ["하이클리어", "드롭", "스매시"]
    assert by_no[2]["reviewStepId"] == "s-explain"
    assert by_no[11]["answer"] == ["앞으로 → 앞뒤(공격) → 네트 앞 준비"]


@ac("AC-200")
def test_lesson_judge_requires_answer(ac_tag: str, make_client: Factory, db: Session) -> None:
    """[AC-200] 단계형 판정은 응답(answer)이 필요(칸 번호만 보내면 거부)."""
    publish_stage(db, sample())
    m = login(make_client, db, "9612")
    run_id = m.post(f"{BASE}/stages/{SID}/runs").json()["runId"]
    r = m.post(f"{BASE}/runs/{run_id}/judge", json={"situation": 1, "cell": 1})
    assert (r.status_code, r.json()["error"]["code"]) == (422, "invalid_answer")


@ac("AC-210")
def test_ac_210_hidden_courses_are_not_listed_after_registry_publish(
    ac_tag: str, make_client: Factory, db: Session
) -> None:
    """[AC-210] (C-43) 등록부 과정 숨김(hidden)·이름 변경은 공개 뒤에만 회원 목록에 반영.

    공개 전에는 그대로."""
    seed_published(db)
    author = make_user(db, name="Studio", role="member").id
    pub = db.scalar(
        select(TutorialContent).where(
            TutorialContent.key == "registry", TutorialContent.state == "published"
        )
    )
    assert pub is not None
    body = copy.deepcopy(pub.body)
    for c in body["courses"]:
        if c["id"] == "starter":
            c["name"] = "왕초보"
        if c["id"] in ("basic", "mid", "high"):
            c["hidden"] = True
    r = service.save_draft(db, "registry", body, pub.version, None, author)
    m = login(make_client, db, "9613")
    before = [c["id"] for c in m.get(f"{BASE}/courses").json()["courses"]]
    assert before == ["intro", "starter", "basic", "mid", "high"]  # 초안은 회원에게 안 보임
    service.publish(db, ["registry"], {"registry": r["hash"]}, author)
    source.reset()
    after = m.get(f"{BASE}/courses").json()["courses"]
    assert [(c["id"], c["name"]) for c in after] == [("intro", "입문자"), ("starter", "왕초보")]
