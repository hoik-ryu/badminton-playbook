"""튜토리얼 서버 판정 회차를 API로 진행하는 테스트 도우미(3단계).

계획 문자: c = 첫 시도 정답, a = 허용 칸, w = 오답,
wc = 오답 뒤 재도전 정답(점수 0), ac = 허용 뒤 재도전 정답.
"""

import json
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.modules.tutorial import source
from app.modules.tutorial.content import CONTENT_DIR, content_hash, get_content, parse_stage
from app.modules.tutorial.models import TutorialContent
from app.modules.tutorial.registry import REGISTRY_PATH, get_registry

BASE = "/api/me/tutorial"


def seed_rows() -> dict[str, dict[str, Any]]:
    """저장소 초기값 파일(마이그레이션 0013 재현용) → 키별 본문. 테스트에서만 씀(C-47)."""
    out: dict[str, dict[str, Any]] = {
        source.REGISTRY_KEY: json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    }
    for f in sorted(CONTENT_DIR.glob("*.json")):
        raw = json.loads(f.read_text(encoding="utf-8"))
        out[raw["id"]] = raw
    return out


def seed_published(db: Session) -> None:
    """(CP-012) 테스트 DB에 초기값 파일을 공개 버전 1로 명시적으로 넣음(0013과 같은 값).
    서버는 실행 중 파일을 읽지 않으므로(빈 DB = 빈 상태) 콘텐츠가 필요한 테스트는 이것으로 준비."""
    now = datetime.now(UTC)
    for key, body in seed_rows().items():
        h = (
            source.registry_hash(body)
            if key == source.REGISTRY_KEY
            else content_hash(parse_stage(body))
        )
        db.add(
            TutorialContent(
                key=key, version=1, state="published", body=body, content_hash=h, published_at=now
            )
        )
    db.commit()
    source.reset()
    source.sync(db)


@pytest.fixture
def seeded(db_factory: sessionmaker[Session]) -> Iterator[None]:
    """모듈에서 `pytestmark = pytest.mark.usefixtures("seeded")`로 씀: 공개 콘텐츠 = 초기값 파일."""
    source.reset()
    with db_factory() as s:
        seed_published(s)
    yield
    source.reset()


def cell_for(stage_id: str, situation: int, kind: str) -> int:
    """그 상황에서 정답(c)·허용(a)·오답(w) 칸 하나."""
    s = get_content()[stage_id].situations[situation - 1]
    if kind == "c":
        return s.answer
    if kind == "a":
        assert s.allow, f"{stage_id}#{situation}: no allow cell"
        return s.allow[0]
    cells = get_registry().course(get_content()[stage_id].course).cells
    return next(n for n in range(1, cells + 1) if n != s.answer and n not in s.allow)


def start(c: TestClient, stage_id: str) -> str:
    res = c.post(f"{BASE}/stages/{stage_id}/runs")
    assert res.status_code == 200, res.text
    return str(res.json()["runId"])


def judge(c: TestClient, run_id: str, situation: int, cell: int) -> Any:
    return c.post(f"{BASE}/runs/{run_id}/judge", json={"situation": situation, "cell": cell})


def complete(c: TestClient, stage_id: str, run_id: str) -> Any:
    return c.put(f"{BASE}/stages/{stage_id}", json={"runId": run_id})


def play_run(c: TestClient, stage_id: str, plan: list[str]) -> tuple[str, dict[str, Any]]:
    """계획대로 판정하고 완료. (회차 ID, 완료 응답 전체)."""
    run_id = start(c, stage_id)
    for i, step in enumerate(plan, 1):
        for kind in step:  # 'wc'면 오답 → 정답 재도전
            res = judge(c, run_id, i, cell_for(stage_id, i, kind))
            assert res.status_code == 200, res.text
    res = complete(c, stage_id, run_id)
    assert res.status_code == 200, res.text
    return run_id, res.json()


def save(c: TestClient, stage_id: str, score: int) -> dict[str, Any]:
    """첫 시도 정답 score개 + 나머지 오답 회차를 완료하고 저장 후 진행 기록을 돌려줌."""
    n = len(get_content()[stage_id].situations)
    _, body = play_run(c, stage_id, ["c"] * score + ["w"] * (n - score))
    assert body["run"]["score"] == score
    return {k: body[k] for k in ("passed", "best", "firstPassedAt")}
