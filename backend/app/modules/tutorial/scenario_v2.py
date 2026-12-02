"""튜토리얼 단계형 교육 시나리오(scenario-v2, CP-011 — PRD r22 FR-028~032, C-43~46, ASM-040).

한 스테이지(챕터) = 단계 목록. 단계마다 들어가면 재생할 동작(배치·자동 이동·자동 타격·셔틀·
점수·서브권·서브 위치·대기)과 내용(설명·시연·비교·문제·학습 완료)을 자유롭게 조합합니다.
재생·화면은 프런트 공통 모듈(frontend/src/features/tutorial/lesson)이 하고, 서버는

- 형식·정합성 검사(validate_lesson, AC-117 확장 — 전술 정확성은 검사하지 않음)
- 공개 응답(public_lesson): 문제 단계의 정답·해설·보기별 해설·판정 뒤 재생·칸별 판정,
  문제 안 기술 이름 제거(AC-212)
- 판정(judge): 프런트 lesson/judge.ts와 같은 규칙(골든 JSON으로 일치 확인, C-45·AC-200·203·205)
- 복식 서브 규칙(serve_of·after_rally, ASM-040 — BWF 공식 규칙)

을 맡습니다. 좌표는 CP-009와 같은 정규화 좌표(x 0–1, y 0–1, 네트 y 0.5).
"""

import copy
import hashlib
import json
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

LESSON_FORMAT = "scenario-v2"
MAX_QUESTIONS = 16  # tutorial_runs.first_verdicts 길이(1–16)
PLAYERS = ("me", "partner", "oppA", "oppB")
OUR = ("me", "partner")
STEP_KINDS = ("explain", "demo", "compare", "question", "action", "summary")
VIEWS = ("stadium", "side", "both", "none")
QTYPES = (
    "position",
    "player",
    "single",
    "multi",
    "technique",
    "formation",
    "inout",
    "rule",
    "serve",
    "sequence",
)
ONE_ANSWER = ("single", "technique", "formation", "inout", "rule")
DISPLAYS = ("list", "grid", "cards", "big", "court")
MEDIA = ("text", "trajectory", "formation", "area")
TONES = ("mint", "blue", "warn", "danger")
TECHNIQUES = (
    "short_serve",
    "long_serve",
    "hairpin",
    "lift",
    "push",
    "drive",
    "clear",
    "drop",
    "smash",
    "cut_drop",
    "cut_smash",
)
ACTIONS = ("setup", "move", "shot", "shuttle", "score", "rally", "servePos", "wait")
SHUTTLE_STATUS = ("ready", "receivable", "down")
Verdict = Literal["correct", "near", "wrong"]


class LessonStage(BaseModel):
    """단계형 스테이지 파일. 단계 본문은 dict로 두고 validate_lesson이 검사."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str
    course: str
    no: int
    version: int
    title: str
    minutes: int
    thumbnail: str | None = None
    format: Literal["scenario-v2"]
    initial: dict[str, Any]
    steps: list[dict[str, Any]]


def lesson_hash(st: LessonStage) -> str:
    canonical = json.dumps(st.model_dump(mode="json"), sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def questions(st: LessonStage) -> list[int]:
    """채점 문제 단계의 위치(회차 상황 번호 순서)."""
    return [i for i, s in enumerate(st.steps) if s.get("kind") == "question"]


# ── 복식 서브 규칙(ASM-040) ──


def _side(n: int) -> str:
    return "right" if n % 2 == 0 else "left"


def _other(a: str, b: str, x: str) -> str:
    return b if x == a else a


def serve_of(s: dict[str, Any]) -> dict[str, str]:
    """지금 서버·서는 쪽·리시버(대각선)."""
    us_left = _other("me", "partner", s["usRight"])
    them_left = _other("oppA", "oppB", s["themRight"])
    if s["serving"] == "us":
        sd = _side(s["us"])
        server = s["usRight"] if sd == "right" else us_left
        receiver = s["themRight"] if sd == "right" else them_left
        return {"team": "us", "server": server, "side": sd, "receiver": receiver}
    sd = _side(s["them"])
    server = s["themRight"] if sd == "right" else them_left
    receiver = s["usRight"] if sd == "right" else us_left
    return {"team": "them", "server": server, "side": sd, "receiver": receiver}


def after_rally(s: dict[str, Any], winner: str) -> dict[str, Any]:
    out = dict(s)
    if winner == "us":
        out["us"] = s["us"] + 1
        if s["serving"] == "us":
            out["usRight"] = _other("me", "partner", s["usRight"])
        else:
            out["serving"] = "us"
    else:
        out["them"] = s["them"] + 1
        if s["serving"] == "them":
            out["themRight"] = _other("oppA", "oppB", s["themRight"])
        else:
            out["serving"] = "them"
    return out


def _apply_scores(score: dict[str, Any] | None, actions: list[Any]) -> dict[str, Any] | None:
    for a in actions:
        if not isinstance(a, dict):
            continue
        if a.get("t") == "score" and isinstance(a.get("score"), dict):
            score = dict(a["score"])
        elif a.get("t") == "rally" and score is not None and a.get("winner") in ("us", "them"):
            score = after_rally(score, a["winner"])
    return score


def score_at_question(st: LessonStage, step_index: int) -> dict[str, Any] | None:
    """문제 단계(step_index)의 질문 시점 점수 상태.

    처음 점수 → 앞 단계 동작(판정 뒤 재생·순서 지점 포함) → 이 단계 동작."""
    score = st.initial.get("score")
    for s in st.steps[:step_index]:
        score = _apply_scores(score, s.get("actions") or [])
        q = s.get("q") or {}
        for cp in q.get("checkpoints") or []:
            score = _apply_scores(score, cp.get("actions") or [])
        score = _apply_scores(score, q.get("after") or [])
    return _apply_scores(score, st.steps[step_index].get("actions") or [])


# ── 검사(AC-117 확장) ──


def _num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _pt(p: Any, lo: float = 0.0, hi: float = 1.0) -> tuple[float, float] | None:
    if isinstance(p, dict) and _num(p.get("x")) and _num(p.get("y")):
        x, y = float(p["x"]), float(p["y"])
        if lo <= x <= hi and lo <= y <= hi:
            return x, y
    return None


def _side_ok(player: str, p: tuple[float, float]) -> bool:
    return p[1] >= 0.5 if player in OUR else p[1] <= 0.5


def _check_score(s: Any, at: str, e: list[str]) -> None:
    if not isinstance(s, dict):
        e.append(f"{at}: score must be an object")
        return
    ok = (
        isinstance(s.get("us"), int)
        and isinstance(s.get("them"), int)
        and 0 <= s["us"] <= 30
        and 0 <= s["them"] <= 30
        and s.get("serving") in ("us", "them")
        and s.get("usRight") in OUR
        and s.get("themRight") in ("oppA", "oppB")
    )
    if not ok:
        e.append(f"{at}: score invalid (us·them 0–30, serving, usRight, themRight)")


def _check_shot(s: Any, at: str, e: list[str]) -> None:
    if not isinstance(s, dict):
        e.append(f"{at}: shot required")
        return
    if s.get("technique") is not None and s.get("technique") not in TECHNIQUES:
        e.append(f"{at}: unknown technique")
    # 떨어지는 곳은 코트 밖일 수 있음(OUT 문제) — 조금 넓게
    if _pt(s.get("from"), -0.2, 1.2) is None or _pt(s.get("to"), -0.2, 1.2) is None:
        e.append(f"{at}: shot from/to invalid")
    r = s.get("traj")
    if not isinstance(r, dict):
        e.append(f"{at}: traj required")
        return
    bounds = {"h0": (0, 4.5), "h1": (0, 4.5), "cf": (0.02, 0.98), "ch": (0, 16), "ms": (100, 6000)}
    for k, (lo, hi) in bounds.items():
        if not _num(r.get(k)) or not lo <= r[k] <= hi:
            e.append(f"{at}: traj.{k} must be {lo}..{hi}")
    if r.get("ease") not in ("out", "linear"):
        e.append(f"{at}: traj.ease must be out|linear")


def _check_highlight(h: Any, at: str, e: list[str]) -> None:
    if not isinstance(h, dict) or h.get("tone") not in TONES:
        e.append(f"{at}: highlight tone invalid")
        return
    if h.get("area") is None:
        r = h.get("rect")
        ok = isinstance(r, dict) and all(
            _num(r.get(k)) and -0.2 <= r[k] <= 1.2 for k in ("x0", "y0", "x1", "y1")
        )
        if not ok:
            e.append(f"{at}: highlight needs area or rect")
    elif not isinstance(h["area"], str) or not h["area"]:
        e.append(f"{at}: highlight area invalid")


def _check_actions(acts: Any, at: str, e: list[str]) -> None:
    if not isinstance(acts, list):
        e.append(f"{at}: actions must be a list")
        return
    for i, a in enumerate(acts, 1):
        w = f"{at} action {i}"
        if not isinstance(a, dict) or a.get("t") not in ACTIONS:
            e.append(f"{w}: unknown action")
            continue
        t = a["t"]
        if "delayMs" in a and (not _num(a["delayMs"]) or a["delayMs"] < 0):
            e.append(f"{w}: delayMs must be >= 0")
        if t in ("setup", "move", "shuttle", "servePos", "wait") and (
            not _num(a.get("ms")) or not 0 <= a["ms"] <= 20000
        ):
            e.append(f"{w}: ms must be 0..20000")
        if t == "setup":
            pl = a.get("players")
            if not isinstance(pl, dict) or not pl:
                e.append(f"{w}: setup players required")
            else:
                for k, v in pl.items():
                    p = _pt(v)
                    if k not in PLAYERS or p is None or not _side_ok(k, p):
                        e.append(f"{w}: setup {k} invalid")
        elif t == "move":
            p = _pt(a.get("to"))
            if a.get("player") not in PLAYERS or p is None or not _side_ok(a["player"], p):
                e.append(f"{w}: move target invalid")
        elif t == "shot":
            if a.get("hitter") is not None and a.get("hitter") not in PLAYERS:
                e.append(f"{w}: hitter invalid")
            if a.get("after") not in ("receivable", "grounded"):
                e.append(f"{w}: shot 'after' invalid")
            _check_shot(a.get("shot"), w, e)
        elif t == "shuttle":
            if (
                _pt(a.get("at"), -0.2, 1.2) is None
                or not _num(a.get("h"))
                or a.get("status") not in SHUTTLE_STATUS
            ):
                e.append(f"{w}: shuttle state invalid")
        elif t == "score":
            _check_score(a.get("score"), w, e)
        elif t == "rally" and a.get("winner") not in ("us", "them"):
            e.append(f"{w}: rally winner must be us|them")


def _check_choices(ch: Any, at: str, e: list[str]) -> list[str]:
    if not isinstance(ch, list) or not ch:
        e.append(f"{at}: choices required")
        return []
    ids = [c.get("id") if isinstance(c, dict) else None for c in ch]
    if any(not isinstance(i, str) or not i for i in ids) or len(set(ids)) != len(ids):
        e.append(f"{at}: choice ids must be unique non-empty strings")
    for c in ch:
        if not isinstance(c, dict):
            continue
        w = f"{at} choice {c.get('id')}"
        if not str(c.get("label") or "").strip() and c.get("media") == "text":
            e.append(f"{w}: label required")
        if c.get("media") not in MEDIA:
            e.append(f"{w}: media invalid")
        elif c["media"] == "trajectory":
            _check_shot(c.get("shot"), w, e)
        elif c["media"] == "formation":
            f = c.get("formation")
            if not isinstance(f, dict) or not f:
                e.append(f"{w}: formation required")
            else:
                for k, v in f.items():
                    p = _pt(v)
                    if k not in PLAYERS or p is None or not _side_ok(k, p):
                        e.append(f"{w}: formation {k} invalid")
        elif c["media"] == "area":
            _check_highlight(c.get("area"), w, e)
    return [i for i in ids if isinstance(i, str)]


def _check_question(
    st: LessonStage, idx: int, q: Any, at: str, ids: set[str], e: list[str]
) -> None:
    if not isinstance(q, dict):
        e.append(f"{at}: question body (q) required")
        return
    qt = q.get("qtype")
    if qt not in QTYPES:
        e.append(f"{at}: qtype invalid")
        return
    if not str(q.get("prompt") or "").strip():
        e.append(f"{at}: prompt (질문) required")
    if q.get("display") not in DISPLAYS:
        e.append(f"{at}: display invalid")
    fb = q.get("feedback")
    if (
        not isinstance(fb, dict)
        or not str(fb.get("correct") or "").strip()
        or not str(fb.get("wrong") or "").strip()
    ):
        e.append(f"{at}: feedback correct·wrong required")
    if qt == "multi" and not str((fb or {}).get("near") or "").strip():
        e.append(f"{at}: feedback near (빠진 정답) required for multi")
    rv = q.get("reviewStepId")
    if rv is not None and rv not in ids:
        e.append(f"{at}: reviewStepId not found")
    elif (
        rv is not None
        and next((s for s in st.steps if s.get("id") == rv), {}).get("kind") == "question"
    ):
        e.append(f"{at}: reviewStepId must point to a non-question step")
    _check_actions(q.get("after", []), f"{at} after", e)
    answer = q.get("answer")
    if not isinstance(answer, list) or any(not isinstance(a, str) for a in answer):
        e.append(f"{at}: answer must be a list of strings")
        return
    if qt in ONE_ANSWER or qt == "multi":
        cids = _check_choices(q.get("choices"), at, e)
        if any(a not in cids for a in answer):
            e.append(f"{at}: answer must be choice ids")
        if qt in ONE_ANSWER and len(answer) != 1:
            e.append(f"{at}: exactly one answer required")
        if qt == "multi" and len(answer) < 1:
            e.append(f"{at}: at least one answer required")
    elif qt == "position":
        g = q.get("grid")
        zones = q.get("zones") or {}
        if g not in (6, 9):
            e.append(f"{at}: grid must be 6 or 9")
        else:
            keys = [str(z) for z in range(1, g + 1)]
            if any(k not in keys for k in zones):
                e.append(f"{at}: zone out of 1..{g}")
            if any(
                (zones.get(k) or {}).get("verdict") not in ("correct", "near", "wrong")
                for k in keys
            ):
                e.append(f"{at}: verdict required for every zone")
            if not any((zones.get(k) or {}).get("verdict") == "correct" for k in keys):
                e.append(f"{at}: at least one correct zone required")
            for k, z in zones.items():
                t = (z or {}).get("target")
                if t is not None and (_pt(t) is None or _pt(t)[1] < 0.5):  # type: ignore[index]
                    e.append(f"{at}: zone {k} target must be on my half")
    elif qt == "player":
        pl = q.get("players") or []
        if not pl or any(p not in PLAYERS for p in pl):
            e.append(f"{at}: players (누를 수 있는 선수) required")
        if len(answer) != 1 or answer[0] not in pl:
            e.append(f"{at}: answer must be one of players")
    elif qt == "serve":
        if q.get("serveAsk") not in ("server", "side", "both"):
            e.append(f"{at}: serveAsk must be server|side|both")
        sc = score_at_question(st, idx)
        if sc is None:
            e.append(f"{at}: serve question needs a score state (점수판)")
        elif sc.get("serving") != "us":
            e.append(f"{at}: serve question needs our serve (서브권 우리)")
        if q.get("display") != "court":
            cids = _check_choices(q.get("choices"), at, e)
            for c in cids:
                sv, _, sd = c.partition(":")
                if (sv and sv not in OUR) or (sd and sd not in ("left", "right")):
                    e.append(f"{at}: serve choice id must be '<me|partner>:<left|right>'")
    elif qt == "sequence":
        cps = q.get("checkpoints")
        if not isinstance(cps, list) or len(cps) < 2:
            e.append(f"{at}: sequence needs at least 2 checkpoints")
            return
        for k, cp in enumerate(cps, 1):
            w = f"{at} checkpoint {k}"
            if not isinstance(cp, dict) or not str(cp.get("prompt") or "").strip():
                e.append(f"{w}: prompt required")
                continue
            _check_actions(cp.get("actions", []), w, e)
            cids = _check_choices(cp.get("choices"), w, e)
            a = cp.get("answer") or []
            if len(a) != 1 or a[0] not in cids:
                e.append(f"{w}: exactly one answer (choice id) required")
            f = cp.get("feedback") or {}
            if not str(f.get("correct") or "").strip() or not str(f.get("wrong") or "").strip():
                e.append(f"{w}: feedback correct·wrong required")


def validate_lesson(st: LessonStage, situations: int | None) -> list[str]:
    """AC-117 (r22) 단계형 검사. 문제 목록(비어 있으면 통과).

    전술·규칙 정확성은 사용자 검토(C-44)."""
    errors: list[str] = []
    e = errors.append
    sid = st.id
    if st.minutes <= 0:
        e(f"{sid}: minutes (예상 학습 시간) required")
    if not st.title.strip():
        e(f"{sid}: title required")
    init = st.initial
    pl = init.get("players") if isinstance(init, dict) else None
    if not isinstance(pl, dict):
        e(f"{sid}: initial players required")
    else:
        for p in PLAYERS:
            pt = _pt(pl.get(p))
            if pt is None or not _side_ok(p, pt):
                e(f"{sid}: initial {p} position invalid")
    sh = init.get("shuttle") if isinstance(init, dict) else None
    if (
        not isinstance(sh, dict)
        or _pt(sh, -0.2, 1.2) is None
        or not _num(sh.get("h"))
        or sh.get("status") not in SHUTTLE_STATUS
    ):
        e(f"{sid}: initial shuttle invalid")
    if isinstance(init, dict) and init.get("score") is not None:
        _check_score(init["score"], f"{sid} initial", errors)
    if not st.steps:
        e(f"{sid}: steps required")
    ids = [s.get("id") for s in st.steps]
    if any(not isinstance(i, str) or not i for i in ids) or len(set(ids)) != len(ids):
        e(f"{sid}: step ids must be unique non-empty strings")
    idset = {i for i in ids if isinstance(i, str)}
    n = len(questions(st))
    if not 1 <= n <= MAX_QUESTIONS:
        e(f"{sid}: questions must be 1..{MAX_QUESTIONS} (got {n})")
    if situations is not None and n != situations:
        e(f"{sid}: {n} questions, registry says {situations}")
    for idx, s in enumerate(st.steps):
        at = f"{sid} step {idx + 1}"
        if s.get("kind") not in STEP_KINDS:
            e(f"{at}: kind invalid")
            continue
        if s.get("view") not in VIEWS or any(v not in VIEWS for v in s.get("views") or []):
            e(f"{at}: view invalid")
        if not str(s.get("title") or "").strip():
            e(f"{at}: title required")
        _check_actions(s.get("actions", []), at, errors)
        for h in s.get("highlights") or []:
            _check_highlight(h, at, errors)
        if s.get("figure") is not None:
            _check_shot(s["figure"], f"{at} figure", errors)
        for item in (s.get("compare") or {}).get("items") or []:
            if isinstance(item, dict) and item.get("shot") is not None:
                _check_shot(item["shot"], f"{at} compare", errors)
        if s["kind"] == "compare" and len((s.get("compare") or {}).get("items") or []) < 2:
            e(f"{at}: compare needs at least 2 items")
        if s["kind"] == "question":
            _check_question(st, idx, s.get("q"), at, idset, errors)
    return errors


# ── 공개 응답(AC-212): 문제 단계의 정답·해설·판정 뒤 재생·기술 이름 제거 ──


def _anon_shot(s: Any) -> Any:
    if isinstance(s, dict) and "technique" in s:
        return {**s, "technique": None}
    return s


def _anon_actions(acts: list[Any]) -> list[Any]:
    return [
        {**a, "shot": _anon_shot(a.get("shot"))}
        if isinstance(a, dict) and a.get("t") == "shot"
        else a
        for a in acts
    ]


def _public_choice(c: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in c.items() if k != "feedback"}
    if "shot" in out:
        out["shot"] = _anon_shot(out["shot"])
    return out


def public_step(s: dict[str, Any]) -> dict[str, Any]:
    if s.get("kind") != "question":
        return s
    out = copy.deepcopy(s)
    out["actions"] = _anon_actions(out.get("actions") or [])
    q = out.get("q") or {}
    pub: dict[str, Any] = {
        k: q[k]
        for k in (
            "qtype",
            "prompt",
            "hint",
            "display",
            "retry",
            "reviewStepId",
            "grid",
            "players",
            "serveAsk",
        )
        if k in q
    }
    pub["choices"] = [_public_choice(c) for c in q.get("choices") or [] if isinstance(c, dict)]
    if q.get("checkpoints"):
        pub["checkpoints"] = [
            {
                "id": cp.get("id"),
                "prompt": cp.get("prompt"),
                "actions": _anon_actions(cp.get("actions") or []),
                "choices": [
                    _public_choice(c) for c in cp.get("choices") or [] if isinstance(c, dict)
                ],
            }
            for cp in q["checkpoints"]
        ]
    out["q"] = pub
    return out


def public_lesson(st: LessonStage) -> dict[str, Any]:
    return {"initial": st.initial, "steps": [public_step(s) for s in st.steps]}


# ── 판정(lesson/judge.ts와 같은 규칙) ──


def _fb(q: dict[str, Any], cid: str) -> str:
    for c in q.get("choices") or []:
        if isinstance(c, dict) and c.get("id") == cid:
            return str(c.get("feedback") or "")
    return ""


def judge(
    st: LessonStage,
    step_index: int,
    ans: dict[str, Any],
    first_checkpoints: list[bool] | None = None,
) -> dict[str, Any]:
    """판정 결과(판정 뒤 공개). first_checkpoints = 순서 문제의 지금까지 지점별 첫 판정."""
    q: dict[str, Any] = st.steps[step_index].get("q") or {}
    fbk = q.get("feedback") or {}
    # 판정 뒤에는 궤적 카드의 기술 이름을 함께 공개(AC-201 — 판정 전 응답에는 없음)
    techs = {
        c["id"]: c["shot"]["technique"]
        for c in q.get("choices") or []
        if isinstance(c, dict) and isinstance(c.get("shot"), dict) and c["shot"].get("technique")
    }
    base: dict[str, Any] = {
        "after": q.get("after") or [],
        "serve": None,
        "checkpoint": None,
        "target": None,
        "techniques": techs,
    }
    qt = q.get("qtype")
    answer = list(q.get("answer") or [])
    if qt == "multi":
        valid = {c.get("id") for c in q.get("choices") or [] if isinstance(c, dict)}
        chosen: list[str] = []
        for c in ans.get("choices") or []:
            if c in valid and c not in chosen:
                chosen.append(c)
        ok = set(answer)
        wrong_picked = [c for c in chosen if c not in ok]
        missing = [a for a in answer if a not in chosen]
        if wrong_picked:
            marks = {c: ("correct" if c in ok else "wrong") for c in chosen}
            marks.update({m: "missed" for m in missing})
            extra = " ".join(f for f in (_fb(q, c) for c in wrong_picked) if f)
            text = " ".join(x for x in (str(fbk.get("wrong") or ""), extra) if x)
            return {**base, "verdict": "wrong", "feedback": text, "marks": marks, "correct": answer}
        if missing:
            return {
                **base,
                "after": [],
                "verdict": "near",
                "feedback": str(fbk.get("near") or ""),
                "marks": {c: "correct" for c in chosen},
                "correct": [],
            }
        return {
            **base,
            "verdict": "correct",
            "feedback": str(fbk.get("correct") or ""),
            "marks": {c: "correct" for c in chosen},
            "correct": answer,
        }
    if qt == "position":
        z = str(ans.get("zone") or "")
        zone = (q.get("zones") or {}).get(z) or {}
        v = zone.get("verdict") if zone.get("verdict") in ("correct", "near") else "wrong"
        correct = sorted(
            (k for k, a in (q.get("zones") or {}).items() if (a or {}).get("verdict") == "correct"),
            key=int,
        )
        text = zone.get("feedback") or str(fbk.get(v if v != "near" else "near") or "")
        return {
            **base,
            "verdict": v,
            "feedback": text,
            "marks": {z: "correct" if v == "correct" else "wrong"},
            "correct": correct,
            "target": zone.get("target"),
        }
    if qt == "player":
        p = str(ans.get("player") or "")
        ok_p = p in answer
        marks = {p: "correct" if ok_p else "wrong"}
        if not ok_p:
            marks.update({a: "correct" for a in answer})
        return {
            **base,
            "verdict": "correct" if ok_p else "wrong",
            "feedback": str(fbk.get("correct" if ok_p else "wrong") or ""),
            "marks": marks,
            "correct": answer,
        }
    if qt == "serve":
        sc = score_at_question(st, step_index)
        exp = None
        if sc is not None and sc.get("serving") == "us":
            sv = serve_of(sc)
            exp = {"server": sv["server"], "side": sv["side"]}
        ask = q.get("serveAsk") or "both"
        ok_server = ask == "side" or (exp is not None and ans.get("server") == exp["server"])
        ok_side = ask == "server" or (exp is not None and ans.get("side") == exp["side"])
        ok_s = exp is not None and ok_server and ok_side
        k_server = "" if ask == "side" else ans.get("server") or ""
        k_side = "" if ask == "server" else ans.get("side") or ""
        key = f"{k_server}:{k_side}"
        right = (
            f"{'' if ask == 'side' else exp['server']}:{'' if ask == 'server' else exp['side']}"
            if exp
            else ""
        )
        marks = {key: "correct" if ok_s else "wrong"}
        if not ok_s and right:
            marks[right] = "correct"
        return {
            **base,
            "verdict": "correct" if ok_s else "wrong",
            "feedback": str(fbk.get("correct" if ok_s else "wrong") or ""),
            "marks": marks,
            "correct": [right] if right else [],
            "serve": exp,
        }
    if qt == "sequence":
        cps = q.get("checkpoints") or []
        k = ans.get("checkpoint")
        k = k if isinstance(k, int) else 0
        if not 0 <= k < len(cps):
            return {**base, "verdict": "wrong", "feedback": "", "marks": {}, "correct": []}
        cp = cps[k]
        pick = str((ans.get("choices") or [""])[0])
        ok_c = pick in (cp.get("answer") or [])
        last = k == len(cps) - 1
        firsts = list((first_checkpoints or [])[:k]) + [ok_c]
        all_first = (len(firsts) == len(cps) and all(firsts)) if last else None
        verdict: str = (
            ("correct" if all_first else "wrong") if last else ("correct" if ok_c else "wrong")
        )
        cfb = cp.get("feedback") or {}
        text = str(cfb.get("correct" if ok_c else "wrong") or "")
        marks = {pick: "correct" if ok_c else "wrong"}
        if not ok_c:
            marks.update({a: "correct" for a in cp.get("answer") or []})
        return {
            **base,
            "after": (q.get("after") or []) if last else [],
            "verdict": verdict,
            "feedback": text,
            "marks": marks,
            "correct": list(cp.get("answer") or []),
            "checkpoint": {
                "index": k,
                "verdict": "correct" if ok_c else "wrong",
                "feedback": text,
                "last": last,
                "allFirst": all_first,
            },
        }
    pick = str((ans.get("choices") or [""])[0])
    ok_1 = pick in answer
    marks = {pick: "correct" if ok_1 else "wrong"}
    if not ok_1:
        marks.update({a: "correct" for a in answer})
    text = _fb(q, pick) or str(fbk.get("correct" if ok_1 else "wrong") or "")
    return {
        **base,
        "verdict": "correct" if ok_1 else "wrong",
        "feedback": text,
        "marks": marks,
        "correct": answer,
    }


def answer_labels(st: LessonStage, step_index: int) -> list[str]:
    """결과 화면 복습용 정답 글자(보기 이름·칸 번호·선수·서브)."""
    q = st.steps[step_index].get("q") or {}
    qt = q.get("qtype")
    names = {
        "me": "나",
        "partner": "파트너",
        "oppA": "상대 A",
        "oppB": "상대 B",
        "left": "왼쪽",
        "right": "오른쪽",
    }
    if qt == "position":
        return [
            f"{k}번"
            for k, a in sorted((q.get("zones") or {}).items(), key=lambda kv: int(kv[0]))
            if (a or {}).get("verdict") == "correct"
        ]
    if qt == "player":
        return [names.get(a, a) for a in q.get("answer") or []]
    if qt == "serve":
        sc = score_at_question(st, step_index)
        if sc is None or sc.get("serving") != "us":
            return []
        sv = serve_of(sc)
        ask = q.get("serveAsk") or "both"
        parts = ([names[sv["server"]]] if ask != "side" else []) + (
            [names[sv["side"]]] if ask != "server" else []
        )
        return [" · ".join(parts)]
    if qt == "sequence":
        out = []
        for cp in q.get("checkpoints") or []:
            lab = {c.get("id"): c.get("label") for c in cp.get("choices") or []}
            out.append(" / ".join(str(lab.get(a, a)) for a in cp.get("answer") or []))
        return [" → ".join(out)]
    lab = {c.get("id"): c.get("label") for c in q.get("choices") or [] if isinstance(c, dict)}
    return [str(lab.get(a) or a) for a in q.get("answer") or []]
