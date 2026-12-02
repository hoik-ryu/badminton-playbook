"""튜토리얼 콘텐츠 로컬 전용 관리 API(CP-009, PRD r20 AC-186·AC-188).

로컬 콘텐츠 편집기(`tools/scenario-editor`)가 제품과 같은 원본(등록부·content)을 쓰게 합니다.

- APP_ENV=local 에서만 존재합니다(그 밖에는 404 — 운영·e2e에서 쓰기 불가). 운영진 이상 로그인 필요.
- 쓰기 전에 서버 검사(validate_content, AC-117)를 전체 콘텐츠에 대해 다시 하고, 하나라도 어긋나면
  쓰지 않습니다(기존 파일 유지).
- 파일 지문(baseHash)이 다르면(그 사이 다른 곳에서 바뀜) 409로 거부합니다(동시 수정 보호).
- 쓰기 전에 바뀌는 파일을 `.tmp/tutorial-content-backups/<시각>/`(Git 제외)에
  백업하고, 같은 폴더의 임시 파일에 쓴 뒤 교체합니다(원자적 쓰기).
- 서버는 파일 변경을 감지해 다음 요청부터 반영합니다(재시작·빌드 불필요, content.get_content).
"""

import hashlib
import json
import os
import re
import shutil
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, ValidationError

from app.core.errors import AppError
from app.modules.auth.deps import AdminUser, AppSettings
from app.modules.tutorial import content as content_module
from app.modules.tutorial import registry as registry_module
from app.modules.tutorial.content import item_count, parse_stage, validate_content
from app.modules.tutorial.registry import load_registry

BACKUP_DIR = Path(__file__).resolve().parents[4] / ".tmp" / "tutorial-content-backups"
_WRITE_LOCK = threading.Lock()
_BACKUP_RE = re.compile(r"^\d{8}T\d{6}\d*Z$")


def local_only(settings: AppSettings) -> None:
    if settings.app_env != "local":
        raise AppError("not_found", "Not Found", 404)


LocalOnly = Annotated[None, Depends(local_only)]
router = APIRouter(prefix="/dev", tags=["tutorial-dev"])


def _hash_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()[:16]


def _file_hash(p: Path) -> str | None:
    return _hash_bytes(p.read_bytes()) if p.exists() else None


def _content_dir() -> Path:
    return content_module.CONTENT_DIR


def _registry_path() -> Path:
    return registry_module.REGISTRY_PATH


def _stage_path(stage_id: str) -> Path:
    if not re.fullmatch(r"[a-z]+-\d+-v\d+", stage_id):
        raise AppError("invalid_stage_id", "스테이지 ID는 <과정>-<순번>-v<버전> 형식입니다", 422)
    return _content_dir() / f"{stage_id}.json"


def _one_line(x: Any) -> str:
    """기존 등록부 표기 그대로: { "id": "...", ... } (중괄호 안쪽 공백)."""
    s = json.dumps(x, ensure_ascii=False)
    return f"{{ {s[1:-1]} }}" if isinstance(x, dict) and x else s


def _dump_registry(raw: dict[str, Any]) -> str:
    """기존 등록부 모양(과정·스테이지 한 줄씩)을 유지해 바뀐 줄만 보이게."""
    lines = ["{"]
    keys = list(raw)
    for i, k in enumerate(keys):
        end = "," if i < len(keys) - 1 else ""
        v = raw[k]
        if k in ("courses", "stages") and isinstance(v, list):
            items = [f"    {_one_line(x)}" for x in v]
            lines.append(f'  "{k}": [\n' + ",\n".join(items) + f"\n  ]{end}")
        else:
            lines.append(f"  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}{end}")
    return "\n".join(lines) + "\n}\n"


def _dump_stage(raw: dict[str, Any]) -> str:
    return json.dumps(raw, ensure_ascii=False, indent=2) + "\n"


def _atomic_write(p: Path, text: str) -> None:
    tmp = p.with_name(f".{p.name}.tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, p)


def _backup(files: list[Path]) -> str:
    name = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
    d = BACKUP_DIR / name
    d.mkdir(parents=True, exist_ok=True)
    for f in files:
        if f.exists():
            shutil.copy2(f, d / f.name)
    return name


def _load_all() -> dict[str, Any]:
    stages = {}
    for f in sorted(_content_dir().glob("*.json")):
        stages[f.stem] = json.loads(f.read_text(encoding="utf-8"))
    return stages


def _check(reg_raw: dict[str, Any], stages_raw: dict[str, Any]) -> list[str]:
    """등록부 + 전체 콘텐츠를 서버 검사로 다시 확인(쓰기 전)."""
    try:
        reg = load_registry(reg_raw)
    except (ValueError, KeyError) as exc:
        return [f"registry: {exc}"]
    parsed = {}
    errors: list[str] = []
    for sid, raw in stages_raw.items():
        try:
            parsed[sid] = parse_stage(raw)
        except ValidationError as exc:
            errors.append(f"{sid}: {exc.errors()[0].get('loc')} {exc.errors()[0].get('msg')}")
    if errors:
        return errors
    return validate_content(reg, parsed)


@router.get("/status")
def status(_: LocalOnly, __: AdminUser) -> dict[str, Any]:
    return {
        "enabled": True,
        "contentDir": "backend/app/modules/tutorial/content",
        "backupDir": ".tmp/tutorial-content-backups",
    }


@router.get("/content")
def read_all(_: LocalOnly, __: AdminUser) -> dict[str, Any]:
    """편집기 초기화·다시 가져오기: 원본 파일 그대로(판정 데이터 포함, 로컬 전용) + 파일 지문."""
    rp = _registry_path()
    stages = _load_all()
    return {
        "readAt": datetime.now(UTC).isoformat(),
        "registry": json.loads(rp.read_text(encoding="utf-8")),
        "registryHash": _file_hash(rp),
        "stages": stages,
        "hashes": {sid: _file_hash(_stage_path(sid)) for sid in stages},
    }


class SaveBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stage: dict[str, Any]
    baseHash: str | None = None  # noqa: N815 — 편집기가 마지막으로 읽은 파일 지문(새 스테이지면 None)


def _registry_with(
    reg_raw: dict[str, Any], raw: dict[str, Any] | None, stage_id: str
) -> dict[str, Any]:
    out: dict[str, Any] = json.loads(json.dumps(reg_raw))
    stages = [s for s in out["stages"] if s["id"] != stage_id]
    if raw is not None:
        entry = {
            "id": stage_id,
            "course": raw.get("course"),
            "no": raw.get("no"),
            "situations": item_count(parse_stage(raw)),
        }
        old = next((i for i, s in enumerate(out["stages"]) if s["id"] == stage_id), None)
        if old is None:
            # 같은 과정의 마지막 스테이지 뒤(과정 순서 유지)
            idx = (
                max(
                    (i for i, s in enumerate(stages) if s["course"] == entry["course"]),
                    default=len(stages) - 1,
                )
                + 1
            )
            stages.insert(idx, entry)
        else:
            stages.insert(old, entry)
    out["stages"] = stages
    return out


def _save(
    stage_id: str, raw: dict[str, Any] | None, base: str | None, force: bool = False
) -> dict[str, Any]:
    p = _stage_path(stage_id)
    rp = _registry_path()
    with _WRITE_LOCK:
        cur = _file_hash(p)
        if not force and cur != base:
            raise AppError(
                "content_conflict",
                "그 사이 제품 콘텐츠가 바뀌었습니다. 다시 가져온 뒤 저장해 주세요"
                if cur
                else "이미 지워진 스테이지입니다",
                409,
                {"currentHash": cur},
            )
        if raw is not None:
            if raw.get("id") != stage_id:
                raise AppError("invalid_stage", "본문의 스테이지 ID가 주소와 다릅니다", 422)
            try:
                parse_stage(raw)
            except ValidationError as exc:
                raise AppError(
                    "content_invalid",
                    "콘텐츠 형식이 올바르지 않습니다",
                    422,
                    {"errors": [str(e["loc"]) + " " + e["msg"] for e in exc.errors()[:20]]},
                ) from exc
        reg_raw = json.loads(rp.read_text(encoding="utf-8"))
        new_reg = _registry_with(reg_raw, raw, stage_id)
        stages = _load_all()
        if raw is None:
            stages.pop(stage_id, None)
        else:
            stages[stage_id] = raw
        errors = _check(new_reg, stages)
        if errors:
            raise AppError(
                "content_invalid",
                "서버 검사를 통과하지 못해 반영하지 않았습니다(기존 콘텐츠 유지)",
                422,
                {"errors": errors[:30]},
            )
        backup = _backup([p, rp])
        if raw is None:
            p.unlink(missing_ok=True)
        else:
            _atomic_write(p, _dump_stage(raw))
        _atomic_write(rp, _dump_registry(new_reg))
        return {
            "stageId": stage_id,
            "hash": _file_hash(p),
            "registryHash": _file_hash(rp),
            "backup": backup,
        }


@router.put("/content/{stage_id}")
def save_stage(stage_id: str, body: SaveBody, _: LocalOnly, __: AdminUser) -> dict[str, Any]:
    """스테이지 저장(수정·새 스테이지). 검사 통과 시 백업 → 원자적 쓰기 → 등록부 맞춤."""
    return _save(stage_id, body.stage, body.baseHash)


@router.delete("/content/{stage_id}")
def delete_stage(stage_id: str, baseHash: str, _: LocalOnly, __: AdminUser) -> dict[str, Any]:  # noqa: N803
    """스테이지 삭제(백업 후). 진행 기록은 지우지 않습니다(C-28)."""
    return _save(stage_id, None, baseHash)


@router.get("/backups")
def backups(_: LocalOnly, __: AdminUser) -> list[dict[str, Any]]:
    if not BACKUP_DIR.exists():
        return []
    out = []
    for d in sorted(BACKUP_DIR.iterdir(), reverse=True):
        if d.is_dir() and _BACKUP_RE.fullmatch(d.name):
            out.append(
                {
                    "name": d.name,
                    "files": sorted(f.name for f in d.iterdir() if f.suffix == ".json"),
                }
            )
    return out[:50]


class RestoreBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stageId: str  # noqa: N815


@router.post("/backups/{name}/restore")
def restore(name: str, body: RestoreBody, _: LocalOnly, __: AdminUser) -> dict[str, Any]:
    """백업의 스테이지 파일을 되살림(지금 파일은 다시 백업). 서버 검사를 통과해야 반영."""
    if not _BACKUP_RE.fullmatch(name):
        raise AppError("backup_not_found", "백업을 찾을 수 없습니다", 404)
    f = BACKUP_DIR / name / f"{body.stageId}.json"
    if not f.exists():
        raise AppError("backup_not_found", "그 백업에 이 스테이지 파일이 없습니다", 404)
    raw = json.loads(f.read_text(encoding="utf-8"))
    return _save(body.stageId, raw, None, force=True)
