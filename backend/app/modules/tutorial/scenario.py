"""튜토리얼 시나리오 형식(scenario-v1, CP-009 — PRD r20 ASM-034·035·036, AC-117 보강·AC-185).

기존 '상황(situations)' 형식과 함께 쓰는 두 번째 콘텐츠 형식입니다. 콘텐츠 편집기
(CP-010부터 소유자 전용 Studio, frontend/src/features/studio)가 만든 스테이지를 그대로 저장합니다.

- 좌표는 코트 전체 정규화 좌표(x 0–1, y 0–1, 네트 y 0.5). 실제 게임은 코트 단위(61×134)로 바꾼 뒤
  기존 원근 변환으로 그립니다(ASM-035).
- 문제(problem)마다 초기 배치·타구/이동 이벤트·질문 시점·칸별 판정·피드백·이동 목표점·대응 대형·
  대표 최종 대형·연속 문제 연결을 둡니다. 재생은 프런트 공통 재생 엔진
  (`frontend/src/features/tutorial/scenario/engine.ts`)이 합니다.
- 판정 데이터(칸별 판정·피드백·목표점·대형·후속 이벤트·최종 대형)는 서버 전용입니다. 공개 조회는
  `public_problem`, 판정 응답은 `reveal`만 내보냅니다(AC-117 원칙).
"""

import hashlib
import json
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

SCENARIO_FORMAT = "scenario-v1"
MAX_PROBLEMS = 16  # tutorial_runs.first_verdicts 길이(1–16) — 마이그레이션 없이 검사로 막음
PLAYERS = ("me", "partner", "oppA", "oppB")
OUR = ("me", "partner")
VERDICTS = ("correct", "near", "wrong")
SHOT_TYPES = ("clear", "drop", "smash", "drive", "hairpin", "lift", "push", "serve", "none")
SHUTTLE_STATUS = ("ready", "receivable", "down")
# 공개 조회에 넣는 문제 필드(판정 데이터 제외)
PUBLIC_KEYS = (
    "id",
    "title",
    "situation",
    "prompt",
    "goal",
    "hint",
    "link",
    "grids",
    "initial",
    "events",
    "askAt",
    "choiceMoveMs",
    "finalMoveMs",
)


class ScenarioStage(BaseModel):
    """시나리오 형식 스테이지 파일. 문제 본문은 dict로 두고 validate_scenario가 검사."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str
    course: str
    no: int
    version: int
    title: str
    minutes: int
    thumbnail: str | None = None
    format: Literal["scenario-v1"]
    rallies: list[dict[str, Any]] = []
    problems: list[dict[str, Any]]


def scenario_hash(st: ScenarioStage) -> str:
    canonical = json.dumps(st.model_dump(mode="json"), sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def _pt(p: Any) -> tuple[float, float] | None:
    if (
        isinstance(p, dict)
        and isinstance(p.get("x"), (int, float))
        and isinstance(p.get("y"), (int, float))
    ):
        return float(p["x"]), float(p["y"])
    return None


def _in_court(p: tuple[float, float]) -> bool:
    return 0 <= p[0] <= 1 and 0 <= p[1] <= 1


def _side_ok(player: str, p: tuple[float, float]) -> bool:
    return p[1] >= 0.5 if player in OUR else p[1] <= 0.5


def _check_state(s: Any, at: str, e: list[str]) -> None:
    if not isinstance(s, dict):
        e.append(f"{at}: state missing")
        return
    for pl in PLAYERS:
        p = _pt(s.get(pl))
        if p is None or not _in_court(p):
            e.append(f"{at}: {pl} position out of court")
        elif not _side_ok(pl, p):
            e.append(f"{at}: {pl} must stay on {'my' if pl in OUR else 'far'} half")
    sh = s.get("shuttle")
    p = _pt(sh)
    if p is None or not isinstance(sh, dict) or not (-0.2 <= p[0] <= 1.2 and -0.1 <= p[1] <= 1.1):
        e.append(f"{at}: shuttle position invalid")
    elif (
        not isinstance(sh.get("h"), (int, float))
        or sh["h"] < 0
        or sh.get("status") not in SHUTTLE_STATUS
    ):
        e.append(f"{at}: shuttle height/status invalid")


def _check_formation(f: Any, at: str, e: list[str]) -> None:
    if f is None:
        return
    if not isinstance(f, dict):
        e.append(f"{at}: formation must be an object")
        return
    for pl, v in f.items():
        p = _pt(v)
        if pl not in PLAYERS or p is None or not _in_court(p) or not _side_ok(pl, p):
            e.append(f"{at}: formation {pl} invalid")


def _check_events(evs: Any, at: str, e: list[str]) -> set[str]:
    ids: set[str] = set()
    if not isinstance(evs, list):
        e.append(f"{at}: events must be a list")
        return ids
    for i, ev in enumerate(evs, 1):
        w = f"{at} event {i}"
        if not isinstance(ev, dict) or not isinstance(ev.get("id"), str):
            e.append(f"{w}: id required")
            continue
        ids.add(ev["id"])
        dur, delay = ev.get("durationMs"), ev.get("delayMs")
        if not isinstance(dur, (int, float)) or not 0 < dur <= 20000:
            e.append(f"{w}: durationMs must be 1..20000")
        if not isinstance(delay, (int, float)) or delay < 0:
            e.append(f"{w}: delayMs must be >= 0")
        kind = ev.get("kind")
        to = _pt(ev.get("to"))
        if kind == "move":
            if ev.get("player") not in PLAYERS:
                e.append(f"{w}: move player invalid")
            elif to is None or not _in_court(to) or not _side_ok(ev["player"], to):
                e.append(f"{w}: move target invalid")
        elif kind == "shot":
            if ev.get("hitter") not in PLAYERS:
                e.append(f"{w}: shot hitter required")
            if ev.get("shotType") not in SHOT_TYPES:
                e.append(f"{w}: shot type required")
            if to is None:
                e.append(f"{w}: shot destination required")
            if ev.get("after") not in ("receivable", "grounded"):
                e.append(f"{w}: shot 'after' invalid")
        elif kind == "shuttle":
            if ev.get("status") not in SHUTTLE_STATUS or not isinstance(ev.get("h"), (int, float)):
                e.append(f"{w}: shuttle state invalid")
        else:
            e.append(f"{w}: unknown event kind {kind}")
    return ids


def validate_scenario(st: ScenarioStage, situations: int | None) -> list[str]:
    """AC-117 (r20) 시나리오 형식 검사. 문제 목록(비어 있으면 통과). 전술 정확성은 검사하지 않음."""
    errors: list[str] = []
    e = errors.append
    sid = st.id
    n = len(st.problems)
    if not 1 <= n <= MAX_PROBLEMS:
        e(f"{sid}: problems must be 1..{MAX_PROBLEMS} (got {n})")
    if situations is not None and n != situations:
        e(f"{sid}: {n} problems, registry says {situations}")
    if st.minutes <= 0:
        e(f"{sid}: minutes (예상 학습 시간) required")
    if not st.title.strip():
        e(f"{sid}: title required")
    ids = [p.get("id") for p in st.problems]
    if any(not isinstance(i, str) or not i for i in ids) or len(set(ids)) != len(ids):
        e(f"{sid}: problem ids must be unique non-empty strings")
    finals_needed = {
        p["link"]["prevId"]
        for p in st.problems
        if isinstance(p.get("link"), dict) and p["link"].get("mode") == "continued"
    }
    for idx, p in enumerate(st.problems):
        at = f"{sid}#{idx + 1}"
        if not str(p.get("prompt") or "").strip():
            e(f"{at}: prompt (질문) required")
        grids = p.get("grids") or {}
        if any(grids.get(k) not in (6, 9) for k in ("our", "opp", "answer")):
            e(f"{at}: grids must be 6 or 9")
            continue
        g = grids["answer"]
        link = p.get("link") or {}
        if link.get("mode") == "continued":
            prev = link.get("prevId")
            if prev not in ids[:idx]:
                e(f"{at}: continued problem must follow an earlier problem in the same stage")
        elif link.get("mode") == "independent":
            _check_state(p.get("initial"), f"{at} initial", errors)
        else:
            e(f"{at}: link mode invalid")
        ev_ids = _check_events(p.get("events"), at, errors)
        _check_events(p.get("afterEvents", []), f"{at} after", errors)
        ask = p.get("askAt")
        if not isinstance(ask, dict):
            e(f"{at}: askAt (질문 시점) required")
        elif ask.get("eventId") is not None and ask["eventId"] not in ev_ids:
            e(f"{at}: askAt event not found")
        elif not isinstance(ask.get("progress"), (int, float)) or not 0 <= ask["progress"] <= 1:
            e(f"{at}: askAt progress must be 0..1")
        answers = (p.get("answers") or {}).get(str(g)) or {}
        zones = [str(z) for z in range(1, g + 1)]
        if any(k not in zones for k in answers):
            e(f"{at}: answer zone out of 1..{g}")
        missing = [z for z in zones if (answers.get(z) or {}).get("verdict") not in VERDICTS]
        if missing:
            e(f"{at}: verdict missing for zones {','.join(missing)}")
        if not any((answers.get(z) or {}).get("verdict") == "correct" for z in zones):
            e(f"{at}: at least one correct zone required")
        for z, a in answers.items():
            t = (
                _pt(a.get("target"))
                if isinstance(a, dict) and a.get("target") is not None
                else None
            )
            if (
                isinstance(a, dict)
                and a.get("target") is not None
                and (t is None or not _in_court(t) or t[1] < 0.5)
            ):
                e(f"{at}: zone {z} target must be on my half")
            if isinstance(a, dict):
                _check_formation(a.get("formation"), f"{at} zone {z}", errors)
        _check_formation(p.get("recommended"), f"{at} recommended", errors)
        if p.get("final") is not None:
            _check_state(p["final"], f"{at} final", errors)
        elif p.get("id") in finals_needed:
            e(f"{at}: final formation required (a continued problem follows)")
        for k in ("choiceMoveMs", "finalMoveMs"):
            if not isinstance(p.get(k), (int, float)) or p[k] <= 0:
                e(f"{at}: {k} must be > 0")
    return errors


def public_problem(p: dict[str, Any]) -> dict[str, Any]:
    """공개 조회용(판정 전): 판정 데이터 없이 재생에 필요한 것만."""
    out = {k: p[k] for k in PUBLIC_KEYS if k in p}
    if (p.get("link") or {}).get("mode") == "continued":
        out["initial"] = None  # 이전 문제의 최종 대형은 그 문제 판정 뒤에 공개
    return out


def verdict_of(p: dict[str, Any], zone: int) -> Literal["correct", "near", "wrong"]:
    g = str(p["grids"]["answer"])
    v = ((p.get("answers") or {}).get(g) or {}).get(str(zone), {}).get("verdict")
    return v if v in ("correct", "near") else "wrong"


def zones_of(p: dict[str, Any], verdict: str) -> list[int]:
    g = str(p["grids"]["answer"])
    ans = (p.get("answers") or {}).get(g) or {}
    return sorted(int(z) for z, a in ans.items() if (a or {}).get("verdict") == verdict)


def reveal(p: dict[str, Any], zone: int) -> dict[str, Any]:
    """판정 뒤 공개: 고른 칸의 판정·피드백·이동 목표점·대응 대형(없으면 공통 권장), 정답·근접 칸,
    후속 이벤트, 대표 최종 대형(다음 연속 문제의 시작 상태)."""
    g = str(p["grids"]["answer"])
    a = ((p.get("answers") or {}).get(g) or {}).get(str(zone)) or {}
    formation = a.get("formation") or p.get("recommended") or {}
    return {
        "zone": zone,
        "verdict": verdict_of(p, zone),
        "feedback": a.get("feedback") or "",
        "target": a.get("target"),
        "formation": formation,
        "correct": zones_of(p, "correct"),
        "near": zones_of(p, "near"),
        "afterEvents": p.get("afterEvents") or [],
        "final": p.get("final"),
    }


COURT_W, COURT_L = 61.0, 134.0  # 기존 코트 단위(ASM-035) — 기존 응답 필드(이동 목표점)용


def to_court(p: dict[str, Any] | None) -> list[float]:
    """정규화 좌표 → 기존 코트 단위."""
    if not p:
        return [0.0, 0.0]
    return [round(float(p["x"]) * COURT_W, 2), round(float(p["y"]) * COURT_L, 2)]


def zone_center(zone: int, grid: int) -> dict[str, float]:
    """우리 코트 영역 중앙(정규화). 6분할 2열·9분할 3열 × 3행, 네트 쪽부터."""
    cols = 2 if grid == 6 else 3
    r, c = divmod(zone - 1, cols)
    return {"x": (c + 0.5) / cols, "y": 0.5 + (r + 0.5) * (0.5 / 3)}


def target_of(p: dict[str, Any], zone: int) -> dict[str, float]:
    g = p["grids"]["answer"]
    a = ((p.get("answers") or {}).get(str(g)) or {}).get(str(zone)) or {}
    t = a.get("target")
    return t if isinstance(t, dict) else zone_center(zone, g)
