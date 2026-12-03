"""외부 DB 없이 실행: python -m unittest tests.test_seed_test_members."""

import io
import os
import unittest
import uuid
from contextlib import redirect_stdout
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import Session

from app.core.db import Base
from app.modules.auth.models import AuthSession
from app.modules.roster.models import MemberRating
from app.modules.user.models import User, UserIdentity
from app.modules.user.seed_test_members import MEMBERS, NAMES, SeedError, check_target, main, seed


class SeedTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite://")
        event.listen(self.engine, "connect", lambda conn, _: conn.execute("PRAGMA foreign_keys=ON"))
        Base.metadata.create_all(
            self.engine,
            tables=[
                Base.metadata.tables["users"],
                Base.metadata.tables["user_identities"],
                Base.metadata.tables["auth_sessions"],
                Base.metadata.tables["member_ratings"],
            ],
        )
        self.actor = uuid.uuid4()
        with Session(self.engine) as db, db.begin():
            db.add(
                User(
                    id=self.actor,
                    name="실제관리자",
                    gender="여",
                    grade="A조",
                    role="super_admin",
                    status="approved",
                    referrer="실제지인",
                )
            )
            db.flush()
            db.add(UserIdentity(user_id=self.actor, provider="kakao", provider_user_id="real"))
            db.add(
                AuthSession(
                    user_id=self.actor,
                    token_hash="existing-session",
                    expires_at=datetime.now(UTC) + timedelta(days=1),
                )
            )
            db.add(MemberRating(user_id=self.actor, score=8, updated_by_id=self.actor))

    def tearDown(self) -> None:
        self.engine.dispose()

    def run_seed(self, dry_run: bool = False) -> tuple[int, int]:
        with Session(self.engine) as db, db.begin():
            return seed(db, self.actor, dry_run=dry_run)

    def test_names(self) -> None:
        expected = [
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
        self.assertEqual(NAMES, expected)
        self.assertEqual(len(set(uid for uid, _ in MEMBERS)), 30)

    def test_dry_run_only_selects(self) -> None:
        statements: list[str] = []
        event.listen(
            self.engine,
            "before_cursor_execute",
            lambda conn, cursor, stmt, params, ctx, many: statements.append(stmt),
        )
        self.assertEqual(self.run_seed(True), (30, 0))
        self.assertTrue(all(s.lstrip().upper().startswith("SELECT") for s in statements))

    def test_repeat_preserves_all_existing_rows(self) -> None:
        with self.engine.connect() as conn:
            before = {
                t.name: conn.execute(select(t)).all()
                for t in Base.metadata.sorted_tables
                if t.name in {"users", "user_identities", "auth_sessions", "member_ratings"}
            }
        statements: list[str] = []
        event.listen(
            self.engine,
            "before_cursor_execute",
            lambda conn, cursor, stmt, params, ctx, many: statements.append(stmt),
        )
        self.assertEqual(self.run_seed(), (30, 0))
        self.assertEqual(self.run_seed(), (0, 30))
        self.assertFalse(
            any(s.lstrip().upper().startswith(("UPDATE", "DELETE")) for s in statements)
        )
        with self.engine.connect() as conn:
            for table in (
                Base.metadata.tables["user_identities"],
                Base.metadata.tables["auth_sessions"],
                Base.metadata.tables["member_ratings"],
            ):
                self.assertEqual(conn.execute(select(table)).all(), before[table.name])
            self.assertEqual(
                conn.execute(
                    select(Base.metadata.tables["users"]).where(User.id == self.actor)
                ).all(),
                before["users"],
            )
        with Session(self.engine) as db:
            self.assertEqual(db.scalar(select(func.count()).select_from(User)), 31)
            for uid, _ in MEMBERS:
                u = db.get(User, uid)
                assert u is not None
                self.assertEqual(
                    (u.gender, u.grade, u.role, u.status, u.referrer),
                    ("남", "C조", "member", "approved", None),
                )
                self.assertEqual(u.decided_by_id, self.actor)

    def test_same_name_super_admin_and_pending_member_skipped(self) -> None:
        with Session(self.engine) as db, db.begin():
            actor = db.get(User, self.actor)
            assert actor is not None
            actor.name = NAMES[0]
            db.add(User(name=NAMES[1], gender="여", grade="B조", role="member", status="pending"))
        self.assertEqual(self.run_seed(), (28, 2))
        self.assertEqual(self.run_seed(), (0, 30))
        with Session(self.engine) as db:
            actor = db.get(User, self.actor)
            assert actor is not None
            self.assertEqual(actor.role, "super_admin")
            member = db.scalar(select(User).where(User.name == NAMES[1]))
            assert member is not None
            self.assertEqual(member.status, "pending")

    def test_rollback_after_successful_flush(self) -> None:
        with self.assertRaises(RuntimeError), Session(self.engine) as db, db.begin():
            seed(db, self.actor, dry_run=False)
            raise RuntimeError("injected after INSERT")
        with Session(self.engine) as db:
            self.assertEqual(db.scalar(select(func.count()).select_from(User)), 1)

    def test_fixed_id_rename_conflict(self) -> None:
        self.run_seed()
        with Session(self.engine) as db, db.begin():
            member = db.get(User, MEMBERS[0][0])
            assert member is not None
            member.name = "변경된이름"
        with self.assertRaises(SeedError):
            self.run_seed()

    def test_actor_must_be_approved(self) -> None:
        with Session(self.engine) as db, db.begin():
            actor = db.get(User, self.actor)
            assert actor is not None
            actor.status = "pending"
        with self.assertRaises(SeedError):
            self.run_seed()

    def test_cli_defaults_to_dry_run_and_apply_is_explicit(self) -> None:
        for args, expected_dry in (([], True), (["--apply"], False)):
            with (
                patch.dict(os.environ, {"DATABASE_URL": "postgresql+psycopg://u@localhost/test"}),
                patch("app.modules.user.seed_test_members.create_engine", return_value=self.engine),
                patch("app.modules.user.seed_test_members.seed", return_value=(30, 0)) as run,
                redirect_stdout(io.StringIO()),
            ):
                self.assertEqual(main(["--actor-id", str(self.actor), *args]), 0)
                self.assertEqual(run.call_args.kwargs["dry_run"], expected_dry)

    def test_missing_url_never_connects(self) -> None:
        with (
            patch.dict(os.environ, {}, clear=True),
            patch("app.modules.user.seed_test_members.create_engine") as connect,
            redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(main(["--actor-id", str(self.actor)]), 1)
            connect.assert_not_called()

    def test_target_guard(self) -> None:
        host = "ep-dev-pooler.region.neon.tech"
        raw = f"postgresql+psycopg://u:secret@{host}/neondb?sslmode=require"
        with self.assertRaises(SeedError):
            check_target(raw, "local", None, None)
        with patch.dict(os.environ, {"DATABASE_URL": raw}):
            self.assertEqual(check_target(raw, "neon-development", host, "neondb").host, host)
            for bad, expected in (
                (raw, "ep-prod-pooler.region.neon.tech"),
                (raw + "&host=elsewhere", host),
            ):
                with self.assertRaises(SeedError):
                    check_target(bad, "neon-development", expected, "neondb")


if __name__ == "__main__":
    unittest.main()
