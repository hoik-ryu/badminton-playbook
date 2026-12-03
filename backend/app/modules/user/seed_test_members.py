"""청백전 테스트 회원 추가 전용. 사용법: python -m app.modules.user.seed_test_members --help.

2026-12-01 reset_users.py의 30명 명단. 기본 읽기 전용 Dry-run, --apply만 INSERT.
고정 namespace/이름은 변경하지 않는다. 기존 행은 절대 갱신하지 않는다.
DATABASE_URL은 실행 환경에서만 읽으며 .env로 대체하지 않는다.
Neon 브랜치는 SQL URL로 판별할 수 없어 콘솔에서 Development endpoint를 별도로 확인해야 한다.
"""

import argparse
import logging
import os
import uuid
from datetime import UTC, datetime

from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from app.modules.roster.schemas import MemberCreate
from app.modules.user.models import User

# 원본: ~/smapsh-work/2026-12-01-user-reset/reset_users.py (실행/import하지 않음)
# 원본의 성별·급수는 전원 남/C조인 임시값이며 점수는 미설정이다.
NAMES = [
    "성채원",
    "문현욱",
    "채지예",
    "이창만",
    "정다운",
    "이상준",
    "류호익",
    "오태경",
    "장성택",
    "김학민",
    "노승욱",
    "김건희",
    "민경",
    "박경현",
    "박성원",
    "박찬혁",
    "박찬희",
    "배영진",
    "안명호",
    "이윤재",
    "이창우",
    "성진우",
    "이태호",
    "이현주",
    "임세정",
    "임서정",
    "임한울",
    "하채희",
    "전재균",
    "전혜원",
]
NAMESPACE = uuid.uuid5(uuid.NAMESPACE_URL, "smapsh:test-members:2026-12-01-user-reset:v1")
MEMBERS = tuple((uuid.uuid5(NAMESPACE, name), name) for name in NAMES)


class SeedError(Exception):
    pass


def check_target(raw: str, target: str, host: str | None, database: str | None) -> URL:
    try:
        url = make_url(raw)
    except Exception:
        raise SeedError("DATABASE_URL 형식이 올바르지 않습니다.") from None
    if url.drivername != "postgresql+psycopg" or not url.database:
        raise SeedError("postgresql+psycopg URL과 DB 이름이 필요합니다.")
    # URL query가 검증한 호스트/DB/연결 설정을 덮어쓰지 못하게 한다.
    if set(url.query) - {"sslmode", "channel_binding", "connect_timeout"}:
        raise SeedError("지원하지 않는 DB 연결 옵션입니다.")
    if target == "local":
        if url.host not in {"localhost", "127.0.0.1", "::1", "db"}:
            raise SeedError("기본 모드에서는 로컬 DB만 허용합니다.")
    else:
        if not os.environ.get("DATABASE_URL"):
            raise SeedError("Neon은 실행 시 DATABASE_URL을 명시해야 합니다.")
        if (
            not host
            or not database
            or url.host != host
            or url.database != database
            or not host.endswith(".neon.tech")
            or "-pooler." not in host
            or url.query.get("sslmode") not in {"require", "verify-ca", "verify-full"}
        ):
            raise SeedError("콘솔에서 확인한 Development pooled 호스트·DB 및 SSL이 필요합니다.")
    return url


def seed(db: Session, actor_id: uuid.UUID, *, dry_run: bool) -> tuple[int, int]:
    """호출자가 트랜잭션을 소유한다. 사전 검증 완료 후 신규 행만 추가한다."""
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        if dry_run:
            db.execute(text("SET TRANSACTION READ ONLY"))
        # 동일 스크립트의 동시 실행을 직렬화한다(트랜잭션 종료 때 해제).
        db.execute(text("SELECT pg_advisory_xact_lock(731302630)"))
    actor = db.get(User, actor_id)
    if actor is None or actor.status != "approved" or actor.role not in {"admin", "super_admin"}:
        raise SeedError("생성자 UUID는 대상 DB의 승인된 운영진 또는 슈퍼 관리자여야 합니다.")
    pending = []
    for uid, name in MEMBERS:
        # roster의 입력 검증을 재사용. referrer는 '누구의 지인'이므로 Seed 표식을 넣지 않는다.
        body = MemberCreate(name=name, gender="남", grade="C조", score=None, referrer=None)
        existing = db.get(User, uid)
        if existing is not None:
            if existing.name != name:
                raise SeedError("고정 Seed ID의 이름이 변경되었습니다. 수정 없이 중단합니다.")
            continue
        if db.scalar(select(User.id).where(User.name == name).limit(1)) is not None:
            continue  # 실제 가입자·슈퍼 관리자·미승인 회원도 그대로 보존
        pending.append((uid, body))
    if not dry_run:
        now = datetime.now(UTC)
        for uid, body in pending:
            db.add(
                User(
                    id=uid,
                    name=body.name,
                    gender=body.gender,
                    grade=body.grade,
                    referrer=None,
                    role="member",
                    status="approved",
                    decided_at=now,
                    decided_by_id=actor_id,
                )
            )
        db.flush()

    return len(pending), len(MEMBERS) - len(pending)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--actor-id", required=True, type=uuid.UUID)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true", help="신규 회원만 실제 추가")
    mode.add_argument("--dry-run", action="store_true", help="조회·검증만 수행(기본값)")
    parser.add_argument("--target", choices=("local", "neon-development"), default="local")
    parser.add_argument(
        "--expected-host", help="Neon 콘솔 Development에서 별도로 확인한 pooled 호스트"
    )
    parser.add_argument("--expected-database", help="Neon 콘솔 Development에서 확인한 DB 이름")
    parser.add_argument(
        "--confirm-development", action="store_true", help="Production이 아님을 확인"
    )
    args = parser.parse_args(argv)
    engine = None
    # SQL 및 드라이버 예외에 연결 문자열/파라미터가 출력되지 않게 한다.
    logging.getLogger("sqlalchemy").disabled = True
    try:
        if args.target == "neon-development" and not args.confirm_development:
            raise SeedError("Neon 콘솔에서 Development 브랜치를 확인한 뒤 확인 옵션을 지정하세요.")
        raw = os.environ.get("DATABASE_URL")
        if not raw:
            raise SeedError("실행 시 DATABASE_URL을 지정해야 합니다(.env는 사용하지 않음).")
        url = check_target(raw, args.target, args.expected_host, args.expected_database)
        engine = create_engine(
            url,
            poolclass=NullPool,
            hide_parameters=True,
            connect_args={"connect_timeout": 10},
        )
        with Session(engine) as db, db.begin():
            created, skipped = seed(db, args.actor_id, dry_run=not args.apply)
        label = "추가 예정" if not args.apply else "추가 완료"
        print(f"{label}: {created}명, 기존 동명 회원 유지: {skipped}명")
        return 0
    except SeedError as exc:
        print(f"중단: {exc}")
        return 1
    except Exception:
        print("중단: DB 작업 실패. 트랜잭션을 롤백했습니다. 연결 정보는 출력하지 않습니다.")
        return 1
    finally:
        if engine is not None:
            engine.dispose()


if __name__ == "__main__":
    raise SystemExit(main())
