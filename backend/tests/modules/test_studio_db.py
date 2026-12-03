"""(CP-010) 튜토리얼 콘텐츠 DB 원본 — 실제 PostgreSQL(마이그레이션 0013 적용 DB).

- AC-194: 마이그레이션이 넣은 공개 버전 1이 저장소의 초기값 파일과 내용·지문이 같음
- AC-192: 키마다 공개 버전·초안은 1개뿐(부분 고유 인덱스), 같은 키·버전 중복 불가
- (CP-012) AC-216·AC-217: 스테이지 단위 공개·공개 철회·삭제·과정 공개가 실제 PostgreSQL의 부분 고유
  인덱스와 행 잠금에서 한 트랜잭션으로 동작
테스트가 만든 행은 되돌립니다(바깥 트랜잭션 롤백 — 공개 콘텐츠는 바꾸지 않음).
"""

import json
from collections.abc import Iterator

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.db import get_engine, get_sessionmaker
from app.modules.studio import service
from app.modules.tutorial.content import CONTENT_DIR
from app.modules.tutorial.models import TutorialContent
from app.modules.tutorial.registry import REGISTRY_PATH
from tests.modules.authkit import make_user

pytestmark = pytest.mark.db


def ac(*ids: str) -> pytest.MarkDecorator:
    tag = ", ".join(ids)
    return pytest.mark.parametrize("ac_tag", [tag], ids=[tag])


@pytest.fixture
def pg() -> Iterator[Session]:
    with get_sessionmaker()() as session:
        yield session
        session.rollback()


@ac("AC-194")
def test_db_migration_seeded_published_v1_equals_files(ac_tag: str, pg: Session) -> None:
    rows = {
        r.key: r
        for r in pg.scalars(
            select(TutorialContent).where(TutorialContent.state == "published")
        ).all()
    }
    assert rows["registry"].body == json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    files = sorted(CONTENT_DIR.glob("*.json"))
    assert set(rows) == {"registry", *(f.stem for f in files)}
    for f in files:
        body = json.loads(f.read_text(encoding="utf-8"))
        r = rows[body["id"]]
        assert r.body == body and r.version == 1
        assert r.content_hash == service.body_hash(body["id"], body)


@ac("AC-192")
def test_db_one_published_and_one_draft_per_key(ac_tag: str, pg: Session) -> None:
    body = json.loads((CONTENT_DIR / "intro-1-v1.json").read_text(encoding="utf-8"))
    pg.add(
        TutorialContent(
            key="intro-1-v1", version=99, state="published", body=body, content_hash="x"
        )
    )
    with pytest.raises(IntegrityError):
        pg.flush()
    pg.rollback()
    pg.add(TutorialContent(key="intro-1-v1", state="draft", body=body, content_hash="a"))
    pg.add(TutorialContent(key="intro-1-v1", state="draft", body=body, content_hash="b"))
    with pytest.raises(IntegrityError):
        pg.flush()
    pg.rollback()
    pg.add(
        TutorialContent(key="intro-1-v1", version=1, state="archived", body=body, content_hash="c")
    )
    with pytest.raises(IntegrityError):
        pg.flush()
    pg.rollback()


@pytest.fixture
def pg_tx() -> Iterator[Session]:
    """서비스가 commit해도 바깥 트랜잭션은 롤백(세이브포인트) — 테스트 DB 공개 콘텐츠 보존."""
    conn = get_engine().connect()
    outer = conn.begin()
    session = Session(bind=conn, join_transaction_mode="create_savepoint", expire_on_commit=False)
    try:
        yield session
    finally:
        session.close()
        outer.rollback()
        conn.close()


@ac("AC-216", "AC-217")
def test_db_scoped_publish_withdraw_delete_and_course_publish(ac_tag: str, pg_tx: Session) -> None:
    db = pg_tx
    author = make_user(db, name="Studio").id

    def state(key: str) -> list[tuple[int | None, str]]:
        return [
            (r.version, r.state)
            for r in db.scalars(
                select(TutorialContent)
                .where(TutorialContent.key == key)
                .order_by(TutorialContent.id)
                .execution_options(populate_existing=True)
            ).all()
        ]

    base = json.loads((CONTENT_DIR / "starter-3-v1.json").read_text(encoding="utf-8"))
    new = {**base, "id": "starter-4-v1", "no": 4}
    other = {**base, "title": "다른 초안"}
    r_other = service.save_draft(db, "starter-3-v1", other, 1, None, author)
    r = service.save_draft(db, "starter-4-v1", new, None, None, author)
    out = service.publish(db, ["starter-4-v1"], {"starter-4-v1": r["hash"]}, author)
    assert out["published"] == {"starter-4-v1": 1} and out["registryVersion"] == 2
    assert state("registry") == [(1, "archived"), (2, "published")]
    assert state("starter-3-v1") == [(1, "published"), (None, "draft")]  # 다른 초안은 그대로
    service.withdraw(db, "starter-4-v1", 1, author)
    assert state("starter-4-v1") == [(1, "archived")]
    reg = service.overview(db)["contents"]
    assert reg["starter-4-v1"]["withdrawn"]["version"] == 1
    service.delete_content(db, "starter-4-v1", None, author)
    assert "starter-4-v1" not in service.overview(db)["contents"]
    assert state("starter-4-v1") == [(1, "archived")]  # 이력 행은 남음
    c = service.save_course(db, "starter", {"name": "왕초보"}, None, author)
    out = service.publish_courses(db, c["hash"], author)
    assert out["published"] == {"registry": 5}
    pub = db.scalar(
        select(TutorialContent).where(
            TutorialContent.key == "registry", TutorialContent.state == "published"
        )
    )
    assert pub is not None
    assert next(x for x in pub.body["courses"] if x["id"] == "starter")["name"] == "왕초보"
    assert "starter-4-v1" not in [s["id"] for s in pub.body["stages"]]
    service.delete_content(db, "starter-3-v1", r_other["hash"], author)  # 공개 중 + 초안 → 철회
    assert state("starter-3-v1") == [(1, "archived")]
