"""(CP-003) 마이페이지 활동 요약 — GET /api/me/record의 참여 횟수·최근 참여한 청백전(AC-167·AC-168).

- 참여 횟수(matchesPlayed): 종료된 청백전 중 본인이 회원 참가자인 수.
  준비 중·확정(진행 예정·진행 중)·게스트 참가는 세지 않음
- 최근 참여한 청백전(recent): 같은 기준, 날짜 최신순 최대 3개,
  그 청백전의 본인 승·패(결과 기록 경기만, 취소·미기록 제외)
- 랭크·승률·경기·승·패(rank·gamesToRank·games·wins·losses·rate)는
  기존 계산 그대로(C-07·C-17, 별도 산정 없음)
메모리 SQLite(단위) + 실제 PostgreSQL(@pytest.mark.db, 임시 테스트 DB만) 두 경로로 확인합니다.
"""

import uuid
from collections.abc import Callable, Iterator
from datetime import UTC, date, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.main import create_app
from app.modules.auth.kakao import get_kakao_client
from app.modules.clubmatch.models import (
    ClubMatch,
    ClubMatchGame,
    ClubMatchGamePlayer,
    ClubMatchParticipant,
)
from app.modules.clubmatch.record import club_record, rank_for
from app.modules.roster.models import Guest
from app.modules.user.models import User, UserIdentity
from tests.modules.authkit import (
    ORIGIN,
    FakeKakao,
    auth_settings,
    kakao_login,
    make_user,
    new_kakao_id,
)

Factory = Callable[[], TestClient]
RECORD = "/api/me/record"
BASE_KEYS = {"rank", "gamesToRank", "games", "wins", "losses", "rate"}
ACTIVITY_KEYS = {"matchesPlayed", "recent"}
RECENT_KEYS = {"id", "name", "date", "wins", "losses"}

# 경기 한 줄: (승자 1|2|None, 취소 여부, 1편 사람들, 2편 사람들). 사람 = 참가자 키(문자열)
Game = tuple[int | None, bool, list[str], list[str]]


def add_match(
    db: Session,
    *,
    name: str,
    day: date,
    status: str,
    people: dict[str, User | Guest],
    games: list[Game],
) -> ClubMatch:
    """ORM으로 청백전 한 개를 만듭니다(API 흐름과 무관하게 상태·결과를 정확히 지정)."""
    m = ClubMatch(name=name, match_date=day, method="individual", status=status, total_games=8)
    db.add(m)
    db.flush()
    parts: dict[str, ClubMatchParticipant] = {}
    for pos, (key, who) in enumerate(people.items()):
        p = ClubMatchParticipant(
            match_id=m.id,
            user_id=who.id if isinstance(who, User) else None,
            guest_id=who.id if isinstance(who, Guest) else None,
            position=pos,
        )
        db.add(p)
        parts[key] = p
    db.flush()
    for no, (winner, cancelled, side1, side2) in enumerate(games, start=1):
        g = ClubMatchGame(
            match_id=m.id,
            no=no,
            winner=winner,
            cancelled_at=datetime.now(UTC) if cancelled else None,
            cancel_reason="left" if cancelled else None,
        )
        db.add(g)
        db.flush()
        for side, keys in ((1, side1), (2, side2)):
            for slot, key in enumerate(keys, start=1):
                db.add(
                    ClubMatchGamePlayer(
                        game_id=g.id, side=side, slot=slot, participant_id=parts[key].id
                    )
                )
    db.commit()
    return m


def scenario(db: Session, prefix: str, me: User) -> dict[str, Any]:
    """회원 R(me): 종료 4개 + 진행 중(확정) 1개 + 준비 중 1개.

    다른 회원끼리 종료 1개, 이름이 같은 게스트만 참가한 종료 1개.
    """
    others = [make_member(db, f"{prefix}다른{i}") for i in range(3)]
    a, b, c = others
    guest = Guest(name=me.name, gender="남", grade="C조", score=5)  # 이름이 같은 게스트
    db.add(guest)
    db.commit()
    ppl: dict[str, User | Guest] = {"me": me, "a": a, "b": b, "c": c}
    win, lose = (["me", "a"], ["b", "c"]), (["b", "c"], ["me", "a"])
    # 가장 최근 종료: R 3승 1패 + 취소 1 + 미기록 1
    # win = R이 1편, lose = R이 2편. 승자 1이면 1편 승
    latest = add_match(
        db,
        name=f"{prefix}11월",
        day=date(2026, 11, 21),
        status="finished",
        people=ppl,
        games=[
            (1, False, *win),  # R 승
            (1, False, *win),  # R 승
            (2, False, *lose),  # R(2편) 승
            (1, False, *lose),  # b·c(1편) 승 → R 패
            (None, True, *win),  # 취소
            (None, False, *win),  # 미기록
        ],
    )
    second = add_match(
        db,
        name=f"{prefix}10월",
        day=date(2026, 10, 24),
        status="finished",
        people=ppl,
        games=[(1, False, *win), (2, False, *win)],
    )
    third = add_match(
        db,
        name=f"{prefix}9월",
        day=date(2026, 9, 19),
        status="finished",
        people=ppl,
        games=[(1, False, *win)],
    )
    oldest = add_match(
        db,
        name=f"{prefix}8월",
        day=date(2026, 8, 22),
        status="finished",
        people=ppl,
        games=[(2, False, *win)],
    )
    live = add_match(  # 진행 중(확정): 결과는 랭크·승률에 들어가지만 참여 횟수에는 아님
        db,
        name=f"{prefix}진행",
        day=date(2026, 11, 28),
        status="confirmed",
        people=ppl,
        games=[(1, False, *win)],
    )
    draft = add_match(
        db,
        name=f"{prefix}준비",
        day=date(2026, 12, 5),
        status="draft",
        people=ppl,
        games=[(1, False, *win)],
    )
    not_mine = add_match(
        db,
        name=f"{prefix}남의",
        day=date(2026, 11, 29),
        status="finished",
        people={"a": a, "b": b, "c": c, "d": make_member(db, f"{prefix}다른3")},
        games=[(1, False, ["a", "b"], ["c", "d"])],
    )
    guest_only = add_match(
        db,
        name=f"{prefix}게스트",
        day=date(2026, 11, 30),
        status="finished",
        people={"g": guest, "a": a, "b": b, "c": c},
        games=[(1, False, ["g", "a"], ["b", "c"])],
    )
    return {
        "latest": latest,
        "second": second,
        "third": third,
        "oldest": oldest,
        "live": live,
        "draft": draft,
        "not_mine": not_mine,
        "guest_only": guest_only,
        "guest": guest,
    }


def make_member(db: Session, name: str) -> User:
    u = User(name=name, gender="남", grade="C조", status="approved")
    db.add(u)
    db.commit()
    return u


def check_activity(rec: dict[str, Any], s: dict[str, Any], db: Session, me: User) -> None:
    assert set(rec) == BASE_KEYS | ACTIVITY_KEYS
    # [AC-167] 종료된 청백전 중 회원 참가만: latest·second·third·oldest = 4
    # (진행 중·준비 중·남의 청백전·게스트 참가 제외)
    assert rec["matchesPlayed"] == 4
    # 랭크·승률·전적은 기존 계산 그대로(진행 중 결과 포함, 준비 중 제외)
    wins, losses = club_record(db, me.id)
    rank, to_rank, rate = rank_for(wins + losses, wins)
    assert (rec["games"], rec["wins"], rec["losses"]) == (wins + losses, wins, losses)
    assert (rec["rank"], rec["gamesToRank"], rec["rate"]) == (rank, to_rank, rate)
    # [AC-168] 최근 3개, 날짜 최신순, 본인 승·패(취소·미기록 제외)
    recent = rec["recent"]
    assert [r["id"] for r in recent] == [str(s[k].id) for k in ("latest", "second", "third")]
    assert all(set(r) == RECENT_KEYS for r in recent)
    assert recent[0]["name"] == s["latest"].name and recent[0]["date"] == "2026-11-21"
    assert [(r["wins"], r["losses"]) for r in recent] == [(3, 1), (1, 1), (1, 0)]


# ── 메모리 SQLite(단위) ──


@pytest.fixture
def me_client(make_client: Factory, db: Session) -> tuple[TestClient, User]:
    me = make_user(db, name="활동회원", kakao_id="9701")
    c = make_client()
    kakao_login(c, "9701")
    return c, me


def test_ac_167_168_activity_summary_and_recent(
    me_client: tuple[TestClient, User], db: Session
) -> None:
    """[AC-167] [AC-168] 참여 횟수는 종료된 청백전의 회원 참가만, 최근 3개와 본인 승패."""
    c, me = me_client
    s = scenario(db, "u", me)
    rec = c.get(RECORD).json()
    check_activity(rec, s, db, me)


def test_ac_167_168_no_records_empty(me_client: tuple[TestClient, User]) -> None:
    """[AC-167] [AC-168] 참여한 종료 청백전이 없으면 0회·빈 목록."""
    c, _ = me_client
    rec = c.get(RECORD).json()
    assert rec["matchesPlayed"] == 0 and rec["recent"] == []
    assert rec["games"] == 0 and rec["rank"] is None and rec["gamesToRank"] == 10


def test_ac_168_only_mine_and_no_forbidden_values(
    me_client: tuple[TestClient, User], db: Session, make_client: Factory
) -> None:
    """[AC-168] 다른 회원 응답에 R의 청백전·승패가 없고, 내부 UUID·점수도 없음."""
    c, me = me_client
    s = scenario(db, "o", me)
    other = make_user(db, name="다른로그인", kakao_id="9702")
    oc = make_client()
    kakao_login(oc, "9702")
    orec = oc.get(RECORD).json()
    assert orec["matchesPlayed"] == 0 and orec["recent"] == []
    text = str(c.get(RECORD).json())
    for pid in (me.id, other.id, s["guest"].id):
        assert str(pid) not in text
    assert "score" not in text and "grade" not in text


# ── 실제 PostgreSQL(임시 테스트 DB, @pytest.mark.db) ──

TAG = f"mp-{uuid.uuid4().hex[:6]}"


@pytest.fixture
def pg() -> Iterator[Session]:
    with get_sessionmaker()() as session:
        yield session
        session.rollback()
        session.execute(delete(ClubMatch).where(ClubMatch.name.startswith(TAG)))
        session.execute(delete(Guest).where(Guest.name.startswith(TAG)))
        session.execute(delete(User).where(User.name.startswith(TAG)))
        session.commit()


@pytest.mark.db
def test_ac_167_168_activity_on_postgres(pg: Session) -> None:
    """[AC-167] [AC-168] 실제 PostgreSQL: 같은 규칙(종료만·회원만·최근 3개·취소 제외)."""
    app = create_app()
    settings = get_settings()
    app.dependency_overrides[get_settings] = lambda: auth_settings(settings.database_url)
    app.dependency_overrides[get_kakao_client] = lambda: FakeKakao()
    kid = new_kakao_id()
    me = User(name=f"{TAG}회원", gender="남", grade="C조", status="approved")
    me.identities.append(UserIdentity(provider="kakao", provider_user_id=kid))
    pg.add(me)
    pg.commit()
    s = scenario(pg, TAG, me)
    with TestClient(app, base_url=ORIGIN, follow_redirects=False, headers={"Origin": ORIGIN}) as c:
        kakao_login(c, kid)
        rec = c.get(RECORD).json()
    check_activity(rec, s, pg, me)
