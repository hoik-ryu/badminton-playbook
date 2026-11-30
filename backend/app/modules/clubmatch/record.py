"""회원 누적 전적·랭크(C-07·C-17, AC-045·046). FE `features/me/rank.ts`와 같은 기준.

- 대상: 확정·종료 청백전(개인전·팀전 모두)의 결과가 기록된 경기. 대체 선수는 실제로 뛴 사람(AC-078)
- 게스트는 랭크 대상 아님(C-09). 저장하지 않고 조회 때 계산(결과가 바뀌면 자동 반영)
- 랭크: 10경기 이상, 승률 S ≥ 70% · A ≥ 55% · B ≥ 40% · C < 40%(정수 비교로 경계 오차 없음)
"""

import uuid
from dataclasses import dataclass
from datetime import date
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.clubmatch.models import (
    ClubMatch,
    ClubMatchGame,
    ClubMatchGamePlayer,
    ClubMatchParticipant,
)

Rank = Literal["S", "A", "B", "C"]
RANK_MIN_GAMES = 10


def club_record(db: Session, user_id: uuid.UUID) -> tuple[int, int]:
    """(승, 패)."""
    rows = db.execute(
        select(ClubMatchGamePlayer.side, ClubMatchGame.winner)
        .join(ClubMatchGame, ClubMatchGame.id == ClubMatchGamePlayer.game_id)
        .join(ClubMatchParticipant, ClubMatchParticipant.id == ClubMatchGamePlayer.participant_id)
        .join(ClubMatch, ClubMatch.id == ClubMatchGame.match_id)
        .where(
            ClubMatchParticipant.user_id == user_id,
            ClubMatchGame.winner.is_not(None),
            ClubMatch.status != "draft",
        )
    ).all()
    wins = sum(1 for side, winner in rows if side == winner)
    return wins, len(rows) - wins


@dataclass(frozen=True)
class RecentMatch:
    """(CP-003, AC-168) 최근 참여한 청백전 한 줄: 그 청백전에서의 본인 승·패."""

    id: uuid.UUID
    name: str
    date: date
    wins: int
    losses: int


def club_activity(db: Session, user_id: uuid.UUID, limit: int = 3) -> tuple[int, list[RecentMatch]]:
    """(CP-003, AC-167·168) (참여 횟수, 최근 참여한 청백전).

    - 참여 횟수: 종료(finished)된 청백전 중 본인이 회원 참가자인 수.
      준비 중·확정(진행 예정·진행 중)·
      게스트 참가는 세지 않음(삭제된 청백전은 행이 없음)
    - 최근: 같은 기준, 날짜 최신순 최대 limit개.
      승·패는 결과가 기록된 경기만(취소 경기는 winner가 없음)
    - 랭크·승률·전적(club_record·rank_for)은 이 함수와 무관하게 기존 기준 그대로
    """
    rows = db.execute(
        select(ClubMatch.id, ClubMatch.name, ClubMatch.match_date, ClubMatchParticipant.id)
        .join(ClubMatchParticipant, ClubMatchParticipant.match_id == ClubMatch.id)
        .where(ClubMatchParticipant.user_id == user_id, ClubMatch.status == "finished")
        .order_by(ClubMatch.match_date.desc(), ClubMatch.created_at.desc(), ClubMatch.id)
    ).all()
    recent: list[RecentMatch] = []
    for match_id, name, day, participant_id in rows[:limit]:
        results = db.execute(
            select(ClubMatchGamePlayer.side, ClubMatchGame.winner)
            .join(ClubMatchGame, ClubMatchGame.id == ClubMatchGamePlayer.game_id)
            .where(
                ClubMatchGamePlayer.participant_id == participant_id,
                ClubMatchGame.winner.is_not(None),
                ClubMatchGame.cancelled_at.is_(None),
            )
        ).all()
        wins = sum(1 for side, winner in results if side == winner)
        recent.append(RecentMatch(match_id, name, day, wins, len(results) - wins))
    return len(rows), recent


def rank_for(games: int, wins: int) -> tuple[Rank | None, int | None, float | None]:
    """(랭크, 랭크까지 남은 경기 수, 승률)."""
    rate = wins / games if games else None
    if games < RANK_MIN_GAMES:
        return None, RANK_MIN_GAMES - games, rate
    pct = wins * 100
    rank: Rank = (
        "S"
        if pct >= 70 * games
        else "A"
        if pct >= 55 * games
        else "B"
        if pct >= 40 * games
        else "C"
    )
    return rank, None, rate
