"""(CP-010, C-42) Studio 콘텐츠 작업: 초안 저장·삭제, 공개, 이력, 복원, 미리보기.

키 = 'registry'(과정·스테이지 목록) 또는 스테이지 ID. 키마다 초안 1개·공개 1개·지난 공개(archived)
이력.

- 검사: 저장·공개·복원 모두 '공개 버전 + 이번 변경'(저장은 다른 초안도 포함)을 기존 검사(AC-117
  validate_content)로 확인한 뒤에만 씁니다. 실패하면 아무것도 바꾸지 않습니다(공개 버전 보호,
  AC-192).
- 동시 수정: 초안 저장은 편집을 시작한 공개 버전(baseVersion)과 마지막으로 본 초안 지문(draftHash)이
  지금과 같아야 합니다(다르면 409). 같은 본문을 다시 보내면 그대로 성공(중복 요청 안전).
- 공개: 초안을 새 버전 번호로 공개하고 지금 공개 버전은 이력(archived)으로.
  등록부에서 빠진 스테이지의 공개 콘텐츠도 이력으로 돌립니다.
  이미 공개된 같은 요청을 다시 보내면 새 버전을 만들지 않습니다.
- 새 스테이지 초안을 저장하면 등록부 초안에 그 스테이지 항목(과정·순번·문제 수)을 자동으로 맞춥니다
  (로컬 편집기 저장과 같은 편의, 공개할 때 함께 공개).
"""

import json
import uuid
from typing import Any

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.modules.auth.deps import now_utc
from app.modules.tutorial.content import (
    CONTENT_DIR,
    AnyStage,
    content_hash,
    item_count,
    load_stage_files,
    parse_stage,
    validate_content,
)
from app.modules.tutorial.models import TutorialContent
from app.modules.tutorial.registry import REGISTRY_PATH, load_registry
from app.modules.tutorial.source import REGISTRY_KEY, registry_hash

MAX_KEY = 32


def _rows(db: Session, lock: bool = False) -> list[TutorialContent]:
    q = select(TutorialContent).where(TutorialContent.state.in_(("draft", "published")))
    if lock:
        q = q.with_for_update()
    return list(db.scalars(q).all())


def _published_or_seed(db: Session, rows: list[TutorialContent]) -> dict[str, dict[str, Any]]:
    """공개 본문(키 → 원본 JSON). DB에 공개 버전이 없으면(새 DB) 초기값 파일."""
    pub = {r.key: r.body for r in rows if r.state == "published"}
    if pub:
        return pub
    out: dict[str, dict[str, Any]] = {
        REGISTRY_KEY: json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    }
    for sid in load_stage_files(CONTENT_DIR):
        out[sid] = json.loads((CONTENT_DIR / f"{sid}.json").read_text(encoding="utf-8"))
    return out


def body_hash(key: str, body: dict[str, Any]) -> str:
    return registry_hash(body) if key == REGISTRY_KEY else content_hash(parse_stage(body))


def check(candidate: dict[str, dict[str, Any]]) -> list[str]:
    """후보 전체(등록부 + 스테이지들)를 기존 검사로 확인. 오류 문장 목록."""
    if REGISTRY_KEY not in candidate:
        return ["registry: 등록부가 없습니다"]
    try:
        registry = load_registry(candidate[REGISTRY_KEY])
    except (ValueError, KeyError, TypeError) as exc:
        return [f"registry: {exc}"]
    stages: dict[str, AnyStage] = {}
    errors: list[str] = []
    for key, body in candidate.items():
        if key == REGISTRY_KEY:
            continue
        try:
            stages[key] = parse_stage(body)
        except ValidationError as exc:
            errors += [
                f"{key}: {'.'.join(map(str, e['loc']))} {e['msg']}" for e in exc.errors()[:10]
            ]
    if errors:
        return errors
    # 등록부에 없는 스테이지 콘텐츠는 공개 대상이 아님(빼면 이력으로)
    stages = {k: v for k, v in stages.items() if k in registry.stages}
    return validate_content(registry, stages)


def _invalid(errors: list[str]) -> AppError:
    return AppError(
        "content_invalid",
        "서버 검사를 통과하지 못해 반영하지 않았습니다(공개 콘텐츠는 그대로)",
        422,
        {"errors": errors[:30]},
    )


def _key_ok(key: str) -> None:
    if not key or len(key) > MAX_KEY:
        raise AppError("invalid_key", "콘텐츠 키가 올바르지 않습니다", 422)


def _registry_with_stage(reg: dict[str, Any], stage: dict[str, Any]) -> dict[str, Any]:
    """등록부에 스테이지 항목을 맞춤(과정·순번·문제 수). 새 스테이지면 같은 과정의 마지막 뒤에."""
    out: dict[str, Any] = json.loads(json.dumps(reg))
    entry = {
        "id": stage["id"],
        "course": stage.get("course"),
        "no": stage.get("no"),
        "situations": item_count(parse_stage(stage)),
    }
    stages: list[dict[str, Any]] = out.get("stages", [])
    idx = next((i for i, s in enumerate(stages) if s["id"] == entry["id"]), None)
    if idx is None:
        # (CP-011, C-44) 같은 과정·순번의 다른 ID(새 버전 스테이지)면 그 자리를 교체
        # — 공개 전까지는 초안에서만
        idx = next(
            (
                i
                for i, s in enumerate(stages)
                if s.get("course") == entry["course"] and s.get("no") == entry["no"]
            ),
            None,
        )
    if idx is not None:
        stages[idx] = entry
    else:
        last = max(
            (i for i, s in enumerate(stages) if s.get("course") == entry["course"]),
            default=len(stages) - 1,
        )
        stages.insert(last + 1, entry)
    out["stages"] = stages
    return out


def overview(db: Session) -> dict[str, Any]:
    """Studio 첫 화면: 키마다 공개 버전·초안(본문·지문·버전)."""
    rows = _rows(db)
    pub_bodies = _published_or_seed(db, rows)
    pub = {r.key: r for r in rows if r.state == "published"}
    drafts = {r.key: r for r in rows if r.state == "draft"}
    out: dict[str, Any] = {}
    for key in sorted(set(pub_bodies) | set(drafts)):
        p = pub.get(key)
        d = drafts.get(key)
        body = pub_bodies.get(key)
        out[key] = {
            "published": (
                {
                    "version": p.version if p else None,
                    "hash": p.content_hash if p else body_hash(key, body),
                    "body": body,
                    "publishedAt": p.published_at if p else None,
                }
                if body is not None
                else None
            ),
            "draft": (
                {
                    "hash": d.content_hash,
                    "baseVersion": d.base_version,
                    "body": d.body,
                    "updatedAt": d.updated_at,
                }
                if d
                else None
            ),
        }
    return {"source": "db" if pub else "seed", "contents": out}


def save_draft(
    db: Session,
    key: str,
    body: dict[str, Any],
    base_version: int | None,
    draft_hash: str | None,
    author: uuid.UUID,
) -> dict[str, Any]:
    _key_ok(key)
    if key != REGISTRY_KEY and body.get("id") != key:
        raise AppError("invalid_stage", "본문의 스테이지 ID가 주소와 다릅니다", 422)
    before = _rows(db, lock=True)
    seeded_now = not any(r.state == "published" for r in before)
    rows = _ensure_seeded(db, before)  # 초안의 기준 버전이 늘 실제 공개 버전이 되도록
    pub = {r.key: r for r in rows if r.state == "published"}
    drafts = {r.key: r for r in rows if r.state == "draft"}
    cur_pub = pub.get(key)
    cur_version = cur_pub.version if cur_pub else None
    try:
        new_hash = body_hash(key, body)
    except (ValidationError, ValueError, KeyError, TypeError) as exc:
        raise _invalid([f"{key}: {exc}"]) from exc
    cur_draft = drafts.get(key)
    if cur_draft and cur_draft.content_hash == new_hash and cur_draft.body == body:
        return {
            "key": key,
            "hash": new_hash,
            "baseVersion": cur_draft.base_version,
        }  # 같은 요청 다시
    if seeded_now and base_version is None:
        base_version = cur_version  # 화면은 초기값(버전 없음)을 보고 있었음 = 방금 넣은 공개 버전 1
    if base_version != cur_version:
        raise AppError(
            "stale_base",
            "그 사이 공개 버전이 바뀌었습니다. 다시 불러온 뒤 저장해 주세요",
            409,
            {"currentVersion": cur_version},
        )
    if (cur_draft.content_hash if cur_draft else None) != draft_hash:
        raise AppError(
            "draft_conflict",
            "다른 곳에서 이 초안을 먼저 저장했습니다. 다시 불러온 뒤 저장해 주세요",
            409,
            {"currentDraftHash": cur_draft.content_hash if cur_draft else None},
        )
    # 후보 = 공개 + 모든 초안 + 이번 본문(스테이지면 등록부 초안에 항목을 맞춤)
    candidate = _published_or_seed(db, rows)
    candidate.update({k: d.body for k, d in drafts.items()})
    candidate[key] = body
    reg_changed: dict[str, Any] | None = None
    if key != REGISTRY_KEY:
        reg = _registry_with_stage(candidate[REGISTRY_KEY], body)
        if reg != candidate[REGISTRY_KEY]:
            reg_changed = reg
            candidate[REGISTRY_KEY] = reg
    errors = check(candidate)
    if errors:
        raise _invalid(errors)
    _put_draft(db, key, body, new_hash, cur_version, cur_draft, author)
    if reg_changed is not None:
        rd = drafts.get(REGISTRY_KEY)
        rp = pub.get(REGISTRY_KEY)
        _put_draft(
            db,
            REGISTRY_KEY,
            reg_changed,
            registry_hash(reg_changed),
            rp.version if rp else None,
            rd,
            author,
        )
    db.commit()
    return {
        "key": key,
        "hash": new_hash,
        "baseVersion": cur_version,
        "registryDraft": reg_changed is not None,
    }


def _put_draft(
    db: Session,
    key: str,
    body: dict[str, Any],
    h: str,
    base: int | None,
    cur: TutorialContent | None,
    author: uuid.UUID,
) -> None:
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


def delete_draft(db: Session, key: str, draft_hash: str) -> None:
    rows = _rows(db, lock=True)
    d = next((r for r in rows if r.key == key and r.state == "draft"), None)
    if d is None:
        raise AppError("draft_not_found", "초안이 없습니다", 404)
    if d.content_hash != draft_hash:
        raise AppError(
            "draft_conflict", "다른 곳에서 이 초안을 먼저 저장했습니다. 다시 불러와 주세요", 409
        )
    db.delete(d)
    db.commit()


def _next_version(db: Session, key: str) -> int:
    return (
        int(
            db.scalar(
                select(func.coalesce(func.max(TutorialContent.version), 0)).where(
                    TutorialContent.key == key
                )
            )
            or 0
        )
        + 1
    )


def _ensure_seeded(db: Session, rows: list[TutorialContent]) -> list[TutorialContent]:
    """DB에 공개 버전이 없으면(마이그레이션 데이터 이전 전의 새 DB) 초기값 파일을 공개 버전 1로 먼저
    넣음."""
    if any(r.state == "published" for r in rows):
        return rows
    now = now_utc()
    for key, body in _published_or_seed(db, rows).items():
        db.add(
            TutorialContent(
                key=key,
                version=1,
                state="published",
                body=body,
                content_hash=body_hash(key, body),
                published_at=now,
            )
        )
    db.flush()
    return _rows(db, lock=True)


def publish(
    db: Session, keys: list[str], expected: dict[str, str], author: uuid.UUID
) -> dict[str, Any]:
    """초안들을 한 번에 공개(같은 트랜잭션). expected = 키 → 공개할 초안 지문(화면에서 본 것)."""
    rows = _ensure_seeded(db, _rows(db, lock=True))
    pub = {r.key: r for r in rows if r.state == "published"}
    drafts = {r.key: r for r in rows if r.state == "draft"}
    keys = list(dict.fromkeys(keys))
    if not keys:
        raise AppError("nothing_to_publish", "공개할 초안이 없습니다", 422)
    # 이미 공개된 같은 요청(재전송): 초안이 없고 공개 지문이 기대값과 같으면 그대로 성공
    if all(k not in drafts and k in pub and pub[k].content_hash == expected.get(k) for k in keys):
        return {"published": {k: pub[k].version for k in keys}, "repeated": True}
    for k in keys:
        d = drafts.get(k)
        if d is None:
            raise AppError("draft_not_found", f"{k}: 공개할 초안이 없습니다", 404)
        if d.content_hash != expected.get(k):
            raise AppError(
                "draft_conflict",
                f"{k}: 화면의 초안과 서버 초안이 다릅니다. 다시 불러와 주세요",
                409,
            )
        cur = pub.get(k)
        if d.base_version != (cur.version if cur else None):
            raise AppError(
                "stale_base",
                f"{k}: 초안을 만든 뒤 공개 버전이 바뀌었습니다. 다시 불러와 주세요",
                409,
            )
    candidate = {k: r.body for k, r in pub.items()}
    candidate.update({k: drafts[k].body for k in keys})
    errors = check(candidate)
    try:
        reg_ids = set(load_registry(candidate[REGISTRY_KEY]).stages)
    except (ValueError, KeyError, TypeError):
        reg_ids = set()
    errors += [
        f"{k}: 등록부에 없는 스테이지입니다. 등록부 초안과 함께 공개해 주세요"
        for k in keys
        if k != REGISTRY_KEY and k not in reg_ids
    ]
    if errors:
        raise _invalid(errors)
    now = now_utc()
    versions: dict[str, int] = {}
    for k in keys:
        if k in pub:
            pub[k].state = "archived"
        db.flush()
        d = drafts[k]
        d.state = "published"
        d.version = _next_version(db, k)
        d.published_at = now
        d.author_id = author
        versions[k] = d.version
        db.flush()
    # 등록부에서 빠진 스테이지의 공개 콘텐츠는 이력으로(회원에게 나가지 않음)
    for k, r in pub.items():
        if k != REGISTRY_KEY and k not in reg_ids and r.state == "published":
            r.state = "archived"
    db.commit()
    return {"published": versions, "repeated": False}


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


def restore(
    db: Session, key: str, version: int, base_version: int | None, author: uuid.UUID
) -> dict[str, Any]:
    """지난 버전 본문으로 새 버전을 공개(이력 유지). base_version = 화면에서 본 지금 공개 버전."""
    rows = _ensure_seeded(db, _rows(db, lock=True))
    pub = {r.key: r for r in rows if r.state == "published"}
    old = db.scalar(
        select(TutorialContent).where(
            TutorialContent.key == key, TutorialContent.version == version
        )
    )
    if old is None:
        raise AppError("version_not_found", "그 버전을 찾을 수 없습니다", 404)
    cur = pub.get(key)
    if (cur.version if cur else None) != base_version:
        raise AppError("stale_base", "그 사이 공개 버전이 바뀌었습니다. 다시 불러와 주세요", 409)
    candidate = {k: r.body for k, r in pub.items()}
    candidate[key] = old.body
    if key != REGISTRY_KEY and key not in load_registry(candidate[REGISTRY_KEY]).stages:
        raise _invalid(
            [f"{key}: 등록부에 없는 스테이지라 되돌릴 수 없습니다(등록부를 먼저 되돌리세요)"]
        )
    errors = check(candidate)
    if errors:
        raise _invalid(errors)
    if cur is not None:
        cur.state = "archived"
        db.flush()
    row = TutorialContent(
        key=key,
        version=_next_version(db, key),
        state="published",
        body=old.body,
        content_hash=old.content_hash,
        base_version=version,
        author_id=author,
        published_at=now_utc(),
    )
    db.add(row)
    db.commit()
    return {"key": key, "version": row.version, "restoredFrom": version}


def preview(db: Session, stage_id: str) -> dict[str, Any]:
    """소유자 미리보기: 초안(없으면 공개) 스테이지 본문과 과정 정보. 회차·기록 없음(AC-187)."""
    rows = _rows(db)
    candidate = _published_or_seed(db, rows)
    drafts = {r.key: r for r in rows if r.state == "draft"}
    source = "draft" if stage_id in drafts else "published"
    candidate.update({k: d.body for k, d in drafts.items()})
    body = candidate.get(stage_id)
    if body is None:
        raise AppError("stage_not_found", "스테이지를 찾을 수 없습니다", 404)
    reg = candidate[REGISTRY_KEY]
    course = next((c for c in reg.get("courses", []) if c.get("id") == body.get("course")), None)
    return {"stage": body, "course": course, "source": source}
