"""(CP-010, C-42 · CP-012, C-47) Studio 콘텐츠 작업 — DB(tutorial_contents)가 유일한 원본.

키 = 'registry'(과정 정보 + 공개 스테이지 목록) 또는 스테이지 ID. 키마다 초안 1개·공개 1개·지난 공개
(archived) 이력. 저장소 JSON 파일은 읽지 않습니다(빈 DB = 빈 상태, 자동 재생성 없음).

- 초안 저장(완화 검사): 형식(본문 모양)·참조(ID 규칙, 과정 존재)만 확인해 작성 중인 상태(문제 0개
  등)도 저장합니다. 전체 검사(AC-117 validate_content)는 공개·복원 때 합니다.
- 동시 수정: 초안 저장은 편집을 시작한 공개 버전(baseVersion)과 마지막으로 본 초안 지문(draftHash)이
  지금과 같아야 합니다(다르면 409). 같은 본문을 다시 보내면 그대로 성공(중복 요청 안전).
  초안 지문 = 본문 정렬 직렬화 지문(형식이 덜 된 초안에도 계산됨).
- 공개 범위(AC-216): 스테이지 공개는 그 스테이지 본문과 공개 등록부의 그 스테이지 항목만
  바꿉니다(같은 과정·순번 항목은 교체하고 그 스테이지는 이력으로). 과정 정보(이름·순서·숨김·출시·
  분할)는 등록부 초안을 '과정 공개'로 따로 반영합니다. 다른 초안은 함께 공개되지 않고, 한 번의
  공개는 한 트랜잭션입니다.
- 철회·삭제(AC-217): 철회 = 공개 등록부에서 빼고 공개 행은 이력으로(학습 기록·이력 유지, 철회
  목록에 남아 Studio에서 '공개 철회됨'). 공개 이력이 있는 콘텐츠의 삭제 = 철회 + 초안 정리(철회
  목록에서도 빼서 Studio 목록에서 사라짐, 이력 행은 지우지 않음). 공개 이력이 없는 초안은 행을
  완전히 지웁니다.
- 과정: 등록부 초안의 courses만 편집(추가·수정·순서·숨김), 스테이지가 없는(공개·초안·철회 모두)
  과정만 삭제. 과정 공개는 courses·통과 기준만 공개 등록부에 반영(스테이지 목록은 그대로).
"""

import copy
import re
import uuid
from typing import Any

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.modules.auth.deps import now_utc
from app.modules.tutorial.content import (
    AnyStage,
    content_hash,
    item_count,
    parse_stage,
    validate_content,
)
from app.modules.tutorial.models import TutorialContent
from app.modules.tutorial.registry import GRID_RE, STAGE_ID_RE, load_registry
from app.modules.tutorial.source import EMPTY_REGISTRY, REGISTRY_KEY, registry_hash

MAX_KEY = 32
COURSE_ID_RE = re.compile(r"^[a-z]{2,16}$")  # 스테이지 ID '<과정>-<순번>-v<버전>'의 과정 부분
COURSE_FIELDS = ("name", "order", "grid", "released", "guided", "description", "icon", "hidden")


# ── 공통 ──


def _rows(db: Session, lock: bool = False) -> list[TutorialContent]:
    q = select(TutorialContent).where(TutorialContent.state.in_(("draft", "published")))
    if lock:
        q = q.with_for_update()
    return list(db.scalars(q).all())


def _split(
    rows: list[TutorialContent],
) -> tuple[dict[str, TutorialContent], dict[str, TutorialContent]]:
    pub = {r.key: r for r in rows if r.state == "published"}
    drafts = {r.key: r for r in rows if r.state == "draft"}
    return pub, drafts


def draft_hash(body: dict[str, Any]) -> str:
    """초안 지문(본문 정렬 직렬화). 형식이 덜 된 초안에도 계산되고, 같은 본문이면 같은 값."""
    return registry_hash(body)


def body_hash(key: str, body: dict[str, Any]) -> str:
    """공개 지문(기존 규칙 그대로 — 0013 공개 버전 1과 같은 값, AC-194)."""
    return registry_hash(body) if key == REGISTRY_KEY else content_hash(parse_stage(body))


def _pub_registry(pub: dict[str, TutorialContent]) -> dict[str, Any]:
    row = pub.get(REGISTRY_KEY)
    return copy.deepcopy(row.body if row is not None else EMPTY_REGISTRY)


def _withdrawn(reg: dict[str, Any]) -> list[str]:
    return [str(x) for x in reg.get("withdrawn", [])]


def _history_keys(db: Session) -> set[str]:
    return set(
        db.scalars(
            select(TutorialContent.key).where(TutorialContent.version.is_not(None)).distinct()
        ).all()
    )


def _latest_archived(db: Session, key: str) -> TutorialContent | None:
    return db.scalar(
        select(TutorialContent)
        .where(TutorialContent.key == key, TutorialContent.state == "archived")
        .order_by(TutorialContent.version.desc())
        .limit(1)
    )


def check(candidate: dict[str, dict[str, Any]]) -> list[str]:
    """전체 검사: 후보(등록부 + 스테이지들)를 기존 검사(AC-117)로 확인. 오류 문장 목록."""
    if REGISTRY_KEY not in candidate:
        return ["registry: 등록부가 없습니다"]
    try:
        registry = load_registry(candidate[REGISTRY_KEY])
    except (ValueError, KeyError, TypeError) as exc:
        return [f"registry: {exc}"]
    stages: dict[str, AnyStage] = {}
    errors: list[str] = []
    for key, body in candidate.items():
        if key == REGISTRY_KEY or key not in registry.stages:
            continue  # 등록부에 없는 스테이지는 회원에게 나가지 않음
        try:
            stages[key] = parse_stage(body)
        except ValidationError as exc:
            errors += [
                f"{key}: {'.'.join(map(str, e['loc']))} {e['msg']}" for e in exc.errors()[:10]
            ]
    if errors:
        return errors
    return validate_content(registry, stages)


def _invalid(errors: list[str], message: str | None = None) -> AppError:
    return AppError(
        "content_invalid",
        message or "서버 검사를 통과하지 못해 반영하지 않았습니다(공개 콘텐츠는 그대로)",
        422,
        {"errors": errors[:30]},
    )


def _key_ok(key: str) -> None:
    if not key or len(key) > MAX_KEY:
        raise AppError("invalid_key", "콘텐츠 키가 올바르지 않습니다", 422)


def _stale(message: str, current: int | None) -> AppError:
    return AppError("stale_base", message, 409, {"currentVersion": current})


def _next_version(db: Session, key: str) -> int:
    top = db.scalar(
        select(func.coalesce(func.max(TutorialContent.version), 0)).where(
            TutorialContent.key == key
        )
    )
    return int(top or 0) + 1


def _publish_row(
    db: Session,
    key: str,
    body: dict[str, Any],
    cur: TutorialContent | None,
    author: uuid.UUID,
    base: int | None = None,
    reuse: TutorialContent | None = None,
) -> int:
    """key의 새 공개 버전을 씀(지금 공개는 이력으로). reuse = 초안 행을 공개 행으로 바꿈."""
    if cur is not None:
        cur.state = "archived"
        db.flush()
    version = _next_version(db, key)
    now = now_utc()
    if reuse is not None:
        reuse.state = "published"
        reuse.version = version
        reuse.body = body
        reuse.content_hash = body_hash(key, body)
        reuse.published_at = now
        reuse.author_id = author
        reuse.updated_at = now
    else:
        db.add(
            TutorialContent(
                key=key,
                version=version,
                state="published",
                body=body,
                content_hash=body_hash(key, body),
                base_version=base,
                author_id=author,
                published_at=now,
            )
        )
    db.flush()
    return version


def _put_draft(
    db: Session,
    key: str,
    body: dict[str, Any],
    base: int | None,
    cur: TutorialContent | None,
    author: uuid.UUID,
) -> str:
    h = draft_hash(body)
    if cur is None:
        db.add(
            TutorialContent(
                key=key,
                version=None,
                state="draft",
                body=body,
                content_hash=h,
                base_version=base,
                author_id=author,
            )
        )
    else:
        cur.body = body
        cur.content_hash = h
        cur.base_version = base
        cur.author_id = author
        cur.updated_at = now_utc()
    db.flush()
    return h


# ── 조회 ──


def overview(db: Session) -> dict[str, Any]:
    """Studio 첫 화면: 키마다 공개 버전·초안·철회 여부·이력 유무. 공개본이 없으면 빈 목록."""
    rows = _rows(db)
    pub, drafts = _split(rows)
    reg = _pub_registry(pub)
    withdrawn = set(_withdrawn(reg))
    history = _history_keys(db)
    out: dict[str, Any] = {}
    for key in sorted(set(pub) | set(drafts) | withdrawn):
        p = pub.get(key)
        d = drafts.get(key)
        last = _latest_archived(db, key) if p is None and key in withdrawn else None
        out[key] = {
            "published": (
                {
                    "version": p.version,
                    "hash": p.content_hash,
                    "body": p.body,
                    "publishedAt": p.published_at,
                }
                if p
                else None
            ),
            "draft": (
                {
                    "hash": draft_hash(d.body),
                    "baseVersion": d.base_version,
                    "body": d.body,
                    "updatedAt": d.updated_at,
                }
                if d
                else None
            ),
            "withdrawn": (
                {"version": last.version, "body": last.body} if last is not None else None
            ),
            "hasHistory": key in history,
        }
    return {"source": "db" if pub else "empty", "contents": out}


def versions(db: Session, key: str) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(TutorialContent)
        .where(TutorialContent.key == key, TutorialContent.version.is_not(None))
        .order_by(TutorialContent.version.desc())
    ).all()
    return [
        {
            "version": r.version,
            "state": r.state,
            "hash": r.content_hash,
            "publishedAt": r.published_at,
            "authorId": str(r.author_id) if r.author_id else None,
        }
        for r in rows
    ]


def preview(db: Session, stage_id: str) -> dict[str, Any]:
    """소유자 미리보기: 초안(없으면 공개) 스테이지 본문과 과정 정보. 회차·기록 없음(AC-187)."""
    pub, drafts = _split(_rows(db))
    row = drafts.get(stage_id) or pub.get(stage_id)
    if row is None or stage_id == REGISTRY_KEY:
        raise AppError("stage_not_found", "스테이지를 찾을 수 없습니다", 404)
    reg_row = drafts.get(REGISTRY_KEY) or pub.get(REGISTRY_KEY)
    reg = reg_row.body if reg_row is not None else EMPTY_REGISTRY
    course = next(
        (c for c in reg.get("courses", []) if c.get("id") == row.body.get("course")), None
    )
    if course is None:  # 초안에서 지운 과정이면 공개 등록부에서
        course = next(
            (
                c
                for c in _pub_registry(pub).get("courses", [])
                if c.get("id") == row.body.get("course")
            ),
            None,
        )
    return {"stage": row.body, "course": course, "source": row.state}


# ── 초안 ──


def _courses_known(pub: dict[str, TutorialContent], drafts: dict[str, TutorialContent]) -> set[str]:
    ids = {c.get("id") for c in _pub_registry(pub).get("courses", [])}
    rd = drafts.get(REGISTRY_KEY)
    if rd is not None:
        ids |= {c.get("id") for c in rd.body.get("courses", [])}
    return {str(x) for x in ids if x}


def _draft_errors(
    key: str, body: dict[str, Any], courses: set[str], pub_reg: dict[str, Any]
) -> list[str]:
    """완화 검사(C-42 r23): 형식(본문 모양)·참조만. 문제 0개 등 작성 중인 상태는 통과."""
    if key == REGISTRY_KEY:
        try:
            load_registry(_registry_draft_normalized(body, pub_reg))
        except (ValueError, KeyError, TypeError) as exc:
            return [f"registry: {exc}"]
        return []
    errors: list[str] = []
    if body.get("id") != key:
        return ["본문의 스테이지 ID가 주소와 다릅니다"]
    m = STAGE_ID_RE.fullmatch(key)
    if m is None:
        return [f"{key}: 스테이지 ID는 <과정>-<순번>-v<버전> 형식이어야 합니다"]
    try:
        stage = parse_stage(body)
    except ValidationError as exc:
        return [f"{key}: {'.'.join(map(str, e['loc']))} {e['msg']}" for e in exc.errors()[:10]]
    if (stage.course, stage.no, stage.version) != (m.group(1), int(m.group(2)), int(m.group(3))):
        errors.append(f"{key}: ID와 과정·순번·버전(course·no·version)이 다릅니다")
    if stage.course not in courses:
        errors.append(f"{key}: 없는 과정입니다({stage.course}) — 과정을 먼저 만드세요")
    return errors


def _registry_draft_normalized(body: dict[str, Any], pub_reg: dict[str, Any]) -> dict[str, Any]:
    """등록부 초안은 과정 정보만 의미가 있음: 스테이지 목록·철회 목록은 지금 공개본 것을 씀
    (스테이지는 스테이지 공개·철회로만 바뀜, AC-216)."""
    out = copy.deepcopy(body)
    out["stages"] = copy.deepcopy(pub_reg.get("stages", []))
    if pub_reg.get("withdrawn"):
        out["withdrawn"] = list(pub_reg["withdrawn"])
    else:
        out.pop("withdrawn", None)
    return out


def save_draft(
    db: Session,
    key: str,
    body: dict[str, Any],
    base_version: int | None,
    draft_hash_in: str | None,
    author: uuid.UUID,
) -> dict[str, Any]:
    _key_ok(key)
    if key != REGISTRY_KEY and body.get("id") != key:
        raise AppError("invalid_stage", "본문의 스테이지 ID가 주소와 다릅니다", 422)
    rows = _rows(db, lock=True)
    pub, drafts = _split(rows)
    pub_reg = _pub_registry(pub)
    if key == REGISTRY_KEY:
        body = _registry_draft_normalized(body, pub_reg)
    cur_pub = pub.get(key)
    cur_version = cur_pub.version if cur_pub else None
    cur_draft = drafts.get(key)
    new_hash = draft_hash(body)
    if cur_draft is not None and draft_hash(cur_draft.body) == new_hash:
        return {"key": key, "hash": new_hash, "baseVersion": cur_draft.base_version}  # 같은 요청
    if key == REGISTRY_KEY:
        _check_registry_base(db, base_version, pub.get(REGISTRY_KEY))
        base_to_store = cur_version
    elif base_version != cur_version:
        raise _stale("그 사이 공개 버전이 바뀌었습니다. 다시 불러온 뒤 저장해 주세요", cur_version)
    else:
        base_to_store = cur_version
    if (draft_hash(cur_draft.body) if cur_draft else None) != draft_hash_in:
        raise AppError(
            "draft_conflict",
            "다른 곳에서 이 초안을 먼저 저장했습니다. 다시 불러온 뒤 저장해 주세요",
            409,
            {"currentDraftHash": draft_hash(cur_draft.body) if cur_draft else None},
        )
    errors = _draft_errors(key, body, _courses_known(pub, drafts), pub_reg)
    if errors:
        raise _invalid(errors, "초안 형식·참조 검사를 통과하지 못해 저장하지 않았습니다")
    h = _put_draft(db, key, body, base_to_store, cur_draft, author)
    db.commit()
    return {"key": key, "hash": h, "baseVersion": base_to_store, "registryDraft": False}


def _courses_at(db: Session, version: int | None) -> Any:
    if version is None:
        return EMPTY_REGISTRY["courses"]
    row = db.scalar(
        select(TutorialContent).where(
            TutorialContent.key == REGISTRY_KEY, TutorialContent.version == version
        )
    )
    return row.body.get("courses") if row is not None else None


def _check_registry_base(db: Session, base: int | None, cur: TutorialContent | None) -> None:
    """등록부(과정 정보) 기준 확인: 공개 등록부는 스테이지 공개·철회로도 버전이 오르므로, 버전이
    달라도 그 사이 과정 정보가 같으면 통과(과정 정보가 바뀌었을 때만 409)."""
    cur_version = cur.version if cur else None
    if base == cur_version:
        return
    now_courses = cur.body.get("courses") if cur else EMPTY_REGISTRY["courses"]
    if _courses_at(db, base) != now_courses:
        raise _stale("그 사이 공개된 과정 정보가 바뀌었습니다. 다시 불러와 주세요", cur_version)


def delete_draft(db: Session, key: str, draft_hash_in: str) -> None:
    _, drafts = _split(_rows(db, lock=True))
    d = drafts.get(key)
    if d is None:
        raise AppError("draft_not_found", "초안이 없습니다", 404)
    if draft_hash(d.body) != draft_hash_in:
        raise AppError(
            "draft_conflict", "다른 곳에서 이 초안을 먼저 저장했습니다. 다시 불러와 주세요", 409
        )
    db.delete(d)
    db.commit()


# ── 공개 ──


def _stage_entry(body: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": body["id"],
        "course": body.get("course"),
        "no": body.get("no"),
        "situations": item_count(parse_stage(body)),
    }


def _registry_with_stage(
    reg: dict[str, Any], body: dict[str, Any]
) -> tuple[dict[str, Any], list[str]]:
    """공개 등록부에 스테이지 항목을 맞춤(과정·순번·문제 수). 같은 과정·순번의 다른 ID가 있으면 그
    자리를 교체(C-44) — 교체된 ID 목록을 함께 돌려줌. 철회 목록에서는 뺌."""
    out = copy.deepcopy(reg)
    entry = _stage_entry(body)
    stages: list[dict[str, Any]] = list(out.get("stages", []))
    replaced = [
        s["id"]
        for s in stages
        if s["id"] != entry["id"]
        and s.get("course") == entry["course"]
        and s.get("no") == entry["no"]
    ]
    idx = next(
        (
            i
            for i, s in enumerate(stages)
            if s["id"] == entry["id"]
            or (s.get("course") == entry["course"] and s.get("no") == entry["no"])
        ),
        None,
    )
    stages = [s for s in stages if s["id"] != entry["id"] and s["id"] not in replaced]
    if idx is not None:
        stages.insert(min(idx, len(stages)), entry)
    else:
        last = max(
            (i for i, s in enumerate(stages) if s.get("course") == entry["course"]),
            default=len(stages) - 1,
        )
        stages.insert(last + 1, entry)
    out["stages"] = stages
    _set_withdrawn(out, [x for x in _withdrawn(out) if x != entry["id"]])
    return out, replaced


def _set_withdrawn(reg: dict[str, Any], ids: list[str]) -> None:
    if ids:
        reg["withdrawn"] = sorted(set(ids))
    else:
        reg.pop("withdrawn", None)


def _listed_bodies(pub: dict[str, TutorialContent], reg: dict[str, Any]) -> dict[str, Any]:
    listed = {s["id"] for s in reg.get("stages", [])}
    return {k: r.body for k, r in pub.items() if k != REGISTRY_KEY and k in listed}


def _write_registry(
    db: Session, pub: dict[str, TutorialContent], new_reg: dict[str, Any], author: uuid.UUID
) -> int | None:
    old = pub.get(REGISTRY_KEY)
    if old is not None and old.body == new_reg:
        return old.version
    return _publish_row(db, REGISTRY_KEY, new_reg, old, author)


def publish(
    db: Session, keys: list[str], expected: dict[str, str], author: uuid.UUID
) -> dict[str, Any]:
    """공개는 한 번에 콘텐츠 하나(AC-216): 스테이지면 그 스테이지만, 'registry'면 과정 정보만."""
    keys = list(dict.fromkeys(keys))
    if not keys:
        raise AppError("nothing_to_publish", "공개할 초안이 없습니다", 422)
    if len(keys) > 1:
        raise AppError(
            "single_publish_only",
            "한 번에 콘텐츠 하나만 공개합니다(다른 초안은 함께 공개하지 않음)",
            422,
            {"keys": keys},
        )
    key = keys[0]
    if key == REGISTRY_KEY:
        return publish_courses(db, expected.get(key), author)
    return publish_stage(db, key, expected.get(key), author)


def publish_stage(db: Session, key: str, expected: str | None, author: uuid.UUID) -> dict[str, Any]:
    pub, drafts = _split(_rows(db, lock=True))
    d = drafts.get(key)
    cur = pub.get(key)
    if d is None:
        if cur is not None and expected is not None and draft_hash(cur.body) == expected:
            return {"published": {key: cur.version}, "repeated": True}  # 이미 공개된 같은 요청
        raise AppError("draft_not_found", f"{key}: 공개할 초안이 없습니다", 404)
    if draft_hash(d.body) != expected:
        raise AppError(
            "draft_conflict", f"{key}: 화면의 초안과 서버 초안이 다릅니다. 다시 불러와 주세요", 409
        )
    pub_reg = _pub_registry(pub)
    # 기준 확인: 공개 중이면 그 버전, 철회된 스테이지면 마지막 공개 버전(또는 기준 없음)도 허용
    ok_bases: set[int | None] = {cur.version} if cur else {None}
    if cur is None and key in _withdrawn(pub_reg):
        ok_bases.add(_next_version(db, key) - 1)
    if d.base_version not in ok_bases:
        raise _stale(
            f"{key}: 초안을 만든 뒤 공개 버전이 바뀌었습니다. 다시 불러와 주세요",
            cur.version if cur else None,
        )
    course = d.body.get("course")
    if REGISTRY_KEY not in pub or course not in {c.get("id") for c in pub_reg["courses"]}:
        raise _invalid(
            [f"{key}: 공개된 과정이 아닙니다({course}) — 과정을 먼저 공개하세요"],
            "과정이 공개되지 않아 스테이지를 공개하지 않았습니다",
        )
    try:
        new_reg, replaced = _registry_with_stage(pub_reg, d.body)
    except (ValidationError, ValueError, KeyError, TypeError) as exc:
        raise _invalid([f"{key}: {exc}"]) from exc
    candidate = {**_listed_bodies(pub, new_reg), key: d.body, REGISTRY_KEY: new_reg}
    errors = check(candidate)
    if errors:
        raise _invalid(errors)
    version = _publish_row(db, key, d.body, cur, author, reuse=d)
    for rid in replaced:  # 같은 과정·순번의 이전 스테이지는 회원 목록에서 빠지고 이력으로
        if rid in pub:
            pub[rid].state = "archived"
    reg_version = _write_registry(db, pub, new_reg, author)
    db.commit()
    return {
        "published": {key: version},
        "registryVersion": reg_version,
        "replaced": replaced,
        "repeated": False,
    }


def publish_courses(db: Session, expected: str | None, author: uuid.UUID) -> dict[str, Any]:
    """과정 정보(courses·통과 기준)만 공개 등록부에 반영. 스테이지 목록은 그대로."""
    pub, drafts = _split(_rows(db, lock=True))
    d = drafts.get(REGISTRY_KEY)
    cur = pub.get(REGISTRY_KEY)
    if d is None:
        if cur is not None and expected is not None and draft_hash(cur.body) == expected:
            return {"published": {REGISTRY_KEY: cur.version}, "repeated": True}
        raise AppError("draft_not_found", "공개할 과정 초안이 없습니다", 404)
    if draft_hash(d.body) != expected:
        raise AppError(
            "draft_conflict", "화면의 과정 초안과 서버 초안이 다릅니다. 다시 불러와 주세요", 409
        )
    _check_registry_base(db, d.base_version, cur)
    pub_reg = _pub_registry(pub)
    new_reg = copy.deepcopy(pub_reg)
    for k, v in d.body.items():
        if k not in ("stages", "withdrawn"):
            new_reg[k] = copy.deepcopy(v)
    candidate = {**_listed_bodies(pub, new_reg), REGISTRY_KEY: new_reg}
    errors = check(candidate)
    if errors:
        raise _invalid(errors)
    db.delete(d)
    db.flush()
    version = _write_registry(db, pub, new_reg, author)
    db.commit()
    return {"published": {REGISTRY_KEY: version}, "repeated": False}


# ── 철회·삭제 ──


def _unlist(
    db: Session,
    key: str,
    pub: dict[str, TutorialContent],
    author: uuid.UUID,
    keep_withdrawn: bool,
) -> int | None:
    """공개 등록부에서 스테이지를 빼고 공개 행은 이력으로.
    keep_withdrawn = Studio에 '공개 철회됨'으로 남김."""
    reg = _pub_registry(pub)
    reg["stages"] = [s for s in reg.get("stages", []) if s["id"] != key]
    ids = [x for x in _withdrawn(reg) if x != key]
    if keep_withdrawn:
        ids.append(key)
    _set_withdrawn(reg, ids)
    candidate = {**_listed_bodies(pub, reg), REGISTRY_KEY: reg}
    errors = check(candidate)
    if errors:
        raise _invalid(errors)
    cur = pub.get(key)
    if cur is not None:
        cur.state = "archived"
        db.flush()
    return _write_registry(db, pub, reg, author)


def withdraw(db: Session, key: str, base_version: int | None, author: uuid.UUID) -> dict[str, Any]:
    """공개 철회: 다음 요청부터 회원 목록에서 빠짐. 공개 이력·학습 기록·초안은 그대로."""
    _key_ok(key)
    if key == REGISTRY_KEY:
        raise AppError("invalid_key", "등록부는 철회할 수 없습니다(과정은 숨김으로 관리)", 422)
    pub, _ = _split(_rows(db, lock=True))
    cur = pub.get(key)
    if cur is None:
        if key in _withdrawn(_pub_registry(pub)):
            return {"key": key, "withdrawn": True, "repeated": True}
        raise AppError("not_published", "공개 중인 콘텐츠가 아닙니다", 404)
    if base_version != cur.version:
        raise _stale("그 사이 공개 버전이 바뀌었습니다. 다시 불러와 주세요", cur.version)
    reg_version = _unlist(db, key, pub, author, keep_withdrawn=True)
    db.commit()
    return {"key": key, "withdrawn": True, "registryVersion": reg_version, "repeated": False}


def delete_content(
    db: Session, key: str, draft_hash_in: str | None, author: uuid.UUID
) -> dict[str, Any]:
    """삭제: 공개 이력이 있으면 철회 + 초안 정리(이력 유지, Studio 목록에서 사라짐),
    공개 이력이 없는 초안은 행을 완전히 지움."""
    _key_ok(key)
    if key == REGISTRY_KEY:
        raise AppError("invalid_key", "등록부는 지울 수 없습니다", 422)
    pub, drafts = _split(_rows(db, lock=True))
    d = drafts.get(key)
    if d is not None and draft_hash(d.body) != draft_hash_in:
        raise AppError(
            "draft_conflict", "다른 곳에서 이 초안을 먼저 저장했습니다. 다시 불러와 주세요", 409
        )
    has_history = key in _history_keys(db)
    pub_reg = _pub_registry(pub)
    if not has_history:
        if d is None:
            raise AppError("content_not_found", "지울 콘텐츠가 없습니다", 404)
        db.delete(d)
        db.commit()
        return {"key": key, "deleted": "draft"}
    if d is not None:
        db.delete(d)
        db.flush()
    if key in pub or key in _withdrawn(pub_reg):
        _unlist(db, key, pub, author, keep_withdrawn=False)
    db.commit()
    return {"key": key, "deleted": "unlisted"}


# ── 복원 ──


def restore(
    db: Session, key: str, version: int, base_version: int | None, author: uuid.UUID
) -> dict[str, Any]:
    """지난 버전 본문으로 새 버전을 공개(이력 유지). base_version = 화면에서 본 지금 공개 버전.
    스테이지는 공개 등록부에 다시 올리고(철회됐어도), 등록부는 과정 정보만 되돌림."""
    pub, _ = _split(_rows(db, lock=True))
    old = db.scalar(
        select(TutorialContent).where(
            TutorialContent.key == key, TutorialContent.version == version
        )
    )
    if old is None:
        raise AppError("version_not_found", "그 버전을 찾을 수 없습니다", 404)
    cur = pub.get(key)
    if (cur.version if cur else None) != base_version:
        raise _stale(
            "그 사이 공개 버전이 바뀌었습니다. 다시 불러와 주세요", cur.version if cur else None
        )
    pub_reg = _pub_registry(pub)
    if key == REGISTRY_KEY:
        new_reg = copy.deepcopy(pub_reg)
        for k, v in old.body.items():
            if k not in ("stages", "withdrawn"):
                new_reg[k] = copy.deepcopy(v)
        errors = check({**_listed_bodies(pub, new_reg), REGISTRY_KEY: new_reg})
        if errors:
            raise _invalid(errors)
        new_version = _publish_row(db, key, new_reg, cur, author, base=version)
        db.commit()
        return {"key": key, "version": new_version, "restoredFrom": version}
    if old.body.get("course") not in {c.get("id") for c in pub_reg.get("courses", [])}:
        raise _invalid([f"{key}: 공개된 과정이 아닙니다 — 과정을 먼저 공개하세요"])
    new_reg, replaced = _registry_with_stage(pub_reg, old.body)
    candidate = {**_listed_bodies(pub, new_reg), key: old.body, REGISTRY_KEY: new_reg}
    errors = check(candidate)
    if errors:
        raise _invalid(errors)
    new_version = _publish_row(db, key, copy.deepcopy(old.body), cur, author, base=version)
    for rid in replaced:
        if rid in pub:
            pub[rid].state = "archived"
    _write_registry(db, pub, new_reg, author)
    db.commit()
    return {"key": key, "version": new_version, "restoredFrom": version}


# ── 과정(등록부 초안의 courses) ──


def _registry_draft_base(
    pub: dict[str, TutorialContent], drafts: dict[str, TutorialContent]
) -> dict[str, Any]:
    d = drafts.get(REGISTRY_KEY)
    return copy.deepcopy(d.body if d is not None else _pub_registry(pub))


def _course_in_use(db: Session, course_id: str) -> list[str]:
    """그 과정을 쓰는 스테이지(공개 등록부·초안·철회). 하나라도 있으면 과정을 지우지 않음."""
    pub, drafts = _split(_rows(db))
    reg = _pub_registry(pub)
    used = {s["id"] for s in reg.get("stages", []) if s.get("course") == course_id}
    used |= {
        k for k, d in drafts.items() if k != REGISTRY_KEY and d.body.get("course") == course_id
    }
    for sid in _withdrawn(reg):
        m = STAGE_ID_RE.fullmatch(sid)
        if m and m.group(1) == course_id:
            used.add(sid)
    return sorted(used)


def save_course(
    db: Session,
    course_id: str,
    fields: dict[str, Any],
    draft_hash_in: str | None,
    author: uuid.UUID,
) -> dict[str, Any]:
    """과정 추가·수정(등록부 초안). order가 없으면 새 과정은 맨 뒤."""
    if not COURSE_ID_RE.fullmatch(course_id):
        raise AppError("invalid_course", "과정 ID는 영문 소문자 2–16자입니다", 422)
    pub, drafts = _split(_rows(db, lock=True))
    base = _registry_draft_base(pub, drafts)
    courses: list[dict[str, Any]] = list(base.get("courses", []))
    cur = next((c for c in courses if c.get("id") == course_id), None)
    patch = {k: v for k, v in fields.items() if k in COURSE_FIELDS and v is not None}
    for k in ("description", "icon"):
        if k in fields and fields[k] is None:
            patch[k] = None
    if cur is None:
        if not patch.get("name"):
            raise AppError("invalid_course", "새 과정은 이름이 필요합니다", 422)
        cur = {
            "id": course_id,
            "name": patch["name"],
            "order": max((int(c.get("order", 0)) for c in courses), default=0) + 1,
            "grid": "grid-3x3",
            "released": False,
            "guided": False,
            "description": None,
            "icon": None,
        }
        courses.append(cur)
    cur.update(patch)
    if not GRID_RE.fullmatch(str(cur.get("grid", ""))):
        raise AppError("invalid_course", "코트 분할은 grid-<열>x<행> 형식입니다", 422)
    base["courses"] = sorted(courses, key=lambda c: int(c.get("order", 0)))
    d = drafts.get(REGISTRY_KEY)
    rp = pub.get(REGISTRY_KEY)
    return save_draft(
        db,
        REGISTRY_KEY,
        base,
        d.base_version if d is not None else (rp.version if rp else None),
        draft_hash_in,
        author,
    )


def delete_course(
    db: Session, course_id: str, draft_hash_in: str | None, author: uuid.UUID
) -> dict[str, Any]:
    """과정 삭제(등록부 초안에서). 스테이지가 하나라도 있으면 거부."""
    used = _course_in_use(db, course_id)
    if used:
        raise AppError(
            "course_not_empty",
            "스테이지가 있는 과정은 지울 수 없습니다(스테이지를 먼저 지우세요)",
            409,
            {"stages": used},
        )
    pub, drafts = _split(_rows(db, lock=True))
    base = _registry_draft_base(pub, drafts)
    courses = [c for c in base.get("courses", []) if c.get("id") != course_id]
    if len(courses) == len(base.get("courses", [])):
        raise AppError("course_not_found", "과정을 찾을 수 없습니다", 404)
    base["courses"] = courses
    d = drafts.get(REGISTRY_KEY)
    rp = pub.get(REGISTRY_KEY)
    return save_draft(
        db,
        REGISTRY_KEY,
        base,
        d.base_version if d is not None else (rp.version if rp else None),
        draft_hash_in,
        author,
    )
