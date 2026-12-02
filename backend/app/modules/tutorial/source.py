"""(CP-010, C-42·ASM-034 r21) 튜토리얼 콘텐츠 원본 = DB 공개 버전(tutorial_contents).

- 회원 응답·판정은 공개 버전만 씁니다. 요청마다 '공개 버전 도장'
  (공개 행 수·최대 id·최근 공개 시각)을 가볍게 확인해 바뀌었을 때만 다시 읽습니다
  → 공개하면 재시작·재배포 없이 다음 요청부터 반영(AC-190).
  서버가 여러 개(서버리스)여도 각자 도장을 확인하므로 같은 결과입니다.
- DB에 공개 버전이 하나도 없을 때(새 DB·단위 테스트)만 저장소의 초기값 파일
  (stage_registry.json·content/*.json)을 씁니다. 마이그레이션 0013이 같은 파일을
  공개 버전 1로 넣으므로, 적용된 DB에서는 파일을 읽지 않습니다.
- 공개는 Studio가 서버 검사(AC-117)를 통과한 내용만 하지만, 정합성 오류면 ValueError.
"""

import hashlib
import json
import threading
from typing import Annotated, Any

from fastapi import Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.db import get_db

REGISTRY_KEY = "registry"

_STATE: dict[str, Any] = {}
_LOCK = threading.Lock()


def registry_hash(raw: dict[str, Any]) -> str:
    """등록부 지문(같은 내용이면 같은 값)."""
    canonical = json.dumps(raw, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def _stamp(db: Session) -> tuple[Any, ...]:
    from app.modules.tutorial.models import TutorialContent

    row = db.execute(
        select(
            func.count(TutorialContent.id),
            func.max(TutorialContent.id),
            func.max(TutorialContent.published_at),
        ).where(TutorialContent.state == "published")
    ).one()
    return (id(db.get_bind()), row[0], row[1], str(row[2]))


def _load(db: Session) -> dict[str, Any]:
    from app.modules.tutorial import content as content_module
    from app.modules.tutorial import registry as registry_module
    from app.modules.tutorial.models import TutorialContent

    rows = db.scalars(select(TutorialContent).where(TutorialContent.state == "published")).all()
    if not rows:
        reg_raw = json.loads(registry_module.REGISTRY_PATH.read_text(encoding="utf-8"))
        stages = content_module.load_stage_files(content_module.CONTENT_DIR)
        versions: dict[str, int | None] = {k: None for k in stages}
        source = "seed"
    else:
        by_key = {r.key: r for r in rows}
        if REGISTRY_KEY not in by_key:
            raise ValueError("tutorial content invalid: published registry missing")
        reg_raw = by_key.pop(REGISTRY_KEY).body
        listed = set(registry_module.load_registry(reg_raw).stages)
        # 등록부에 있는 스테이지만 회원에게(공개 작업이 지키지만 한 번 더 걸러 둠)
        stages = {k: content_module.parse_stage(r.body) for k, r in by_key.items() if k in listed}
        versions = {k: r.version for k, r in by_key.items() if k in listed}
        source = "db"
    registry = registry_module.load_registry(reg_raw)
    errors = content_module.validate_content(registry, stages)
    if errors:
        raise ValueError("tutorial content invalid:\n" + "\n".join(errors))
    return {"registry": registry, "stages": stages, "versions": versions, "source": source}


def sync(db: Session) -> None:
    """공개 버전이 바뀌었으면 다시 읽음(요청마다 호출 — 도장 비교 한 번)."""
    stamp = _stamp(db)
    with _LOCK:
        if _STATE.get("stamp") == stamp:
            return
        loaded = _load(db)
        _STATE.clear()
        _STATE.update(stamp=stamp, **loaded)


def sync_dep(db: Annotated[Session, Depends(get_db)]) -> None:
    sync(db)


def loaded() -> dict[str, Any] | None:
    """마지막으로 읽은 공개 콘텐츠(아직 없으면 None → 초기값 파일)."""
    return _STATE or None


def published_version(stage_id: str) -> int | None:
    """회원에게 나가는 스테이지의 공개 버전(초기값 파일이면 None)."""
    st = _STATE.get("versions") or {}
    return st.get(stage_id)


def reset() -> None:
    """테스트용: 읽어 둔 공개 콘텐츠를 비움(다음 sync에서 다시 읽음)."""
    with _LOCK:
        _STATE.clear()
