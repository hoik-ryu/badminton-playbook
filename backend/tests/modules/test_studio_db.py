"""(CP-010) 튜토리얼 콘텐츠 DB 원본 — 실제 PostgreSQL(마이그레이션 0013 적용 DB).

- AC-194: 마이그레이션이 넣은 공개 버전 1이 저장소의 초기값 파일과 내용·지문이 같음
- AC-192: 키마다 공개 버전·초안은 1개뿐(부분 고유 인덱스), 같은 키·버전 중복 불가
테스트가 만든 행은 되돌립니다(공개 콘텐츠는 바꾸지 않음).
"""

import json
from collections.abc import Iterator

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.db import get_sessionmaker
from app.modules.studio import service
from app.modules.tutorial.content import CONTENT_DIR
from app.modules.tutorial.models import TutorialContent
from app.modules.tutorial.registry import REGISTRY_PATH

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
