from collections.abc import Iterator
from functools import lru_cache

from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import get_settings


class Base(DeclarativeBase):
    """Declarative base for all ORM models. Import models in app/models.py for Alembic."""


@lru_cache
def get_engine() -> Engine:
    settings = get_settings()
    if settings.vercel:
        # 서버리스: 인스턴스마다 작은 풀(Neon 권장 1–2), 오래 쉰 연결은 다시 열기
        return create_engine(
            settings.database_url, pool_pre_ping=True, pool_size=1, max_overflow=1, pool_recycle=300
        )
    return create_engine(settings.database_url, pool_pre_ping=True)


@lru_cache
def get_sessionmaker() -> sessionmaker[Session]:
    return sessionmaker(bind=get_engine(), autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    """FastAPI dependency that yields a DB session per request."""
    session = get_sessionmaker()()
    try:
        yield session
    finally:
        session.close()


def check_database(session: Session) -> bool:
    try:
        session.execute(text("SELECT 1"))
    except Exception:
        return False
    return True
