"""(CP-010, FR-027·C-41·C-42) Studio API — 소유자 전용(그 밖의 모든 계정·비로그인·설정 없음 = 404).

GET  /api/studio/access                                 소유자 확인(화면 진입 판단)
GET  /api/studio/content                                키별 공개 버전·초안
PUT  /api/studio/content/{key}/draft                    초안 저장 {body, baseVersion, draftHash}
DELETE /api/studio/content/{key}/draft?draftHash=        초안 버리기
POST /api/studio/content/{key}/publish                  공개 {hashes: {키: 초안 지문}}
                                                        (함께 공개할 키 포함)
GET  /api/studio/content/{key}/versions                 공개 이력
POST /api/studio/content/{key}/versions/{v}/restore     지난 버전으로 새 버전 공개 {baseVersion}
GET  /api/studio/preview/{stage_id}                     초안(없으면 공개) 미리보기 본문 — 회차·기록
없음
"""

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field

from app.modules.auth.deps import DbSession, verify_origin
from app.modules.studio import service
from app.modules.studio.deps import StudioOwner, studio_owner

router = APIRouter(
    prefix="/api/studio",
    tags=["studio"],
    # 소유자 검사를 먼저(그 밖에는 404), 상태 변경은 출처 검사(CSRF)
    dependencies=[Depends(studio_owner), Depends(verify_origin)],
)


class DraftBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    body: dict[str, Any]
    baseVersion: int | None = None  # noqa: N815 — 편집을 시작한 공개 버전
    draftHash: str | None = None  # noqa: N815 — 마지막으로 본 초안 지문(없으면 새 초안)


class PublishBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    hashes: dict[str, str] = Field(min_length=1)  # 키 → 공개할 초안 지문(이 키 포함)


class RestoreBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    baseVersion: int | None = None  # noqa: N815


@router.get("/access")
def access(user: StudioOwner) -> dict[str, Any]:
    return {"owner": True, "name": user.name}


@router.get("/content")
def content(db: DbSession) -> dict[str, Any]:
    return service.overview(db)


@router.put("/content/{key}/draft")
def save_draft(key: str, body: DraftBody, user: StudioOwner, db: DbSession) -> dict[str, Any]:
    return service.save_draft(db, key, body.body, body.baseVersion, body.draftHash, user.id)


@router.delete("/content/{key}/draft", status_code=204)
def delete_draft(key: str, draftHash: str, db: DbSession) -> None:  # noqa: N803
    service.delete_draft(db, key, draftHash)


@router.post("/content/{key}/publish")
def publish(key: str, body: PublishBody, user: StudioOwner, db: DbSession) -> dict[str, Any]:
    keys = [key, *[k for k in body.hashes if k != key]]
    return service.publish(db, keys, body.hashes, user.id)


@router.get("/content/{key}/versions")
def versions(key: str, db: DbSession) -> list[dict[str, Any]]:
    return service.versions(db, key)


@router.post("/content/{key}/versions/{version}/restore")
def restore(
    key: str, version: int, body: RestoreBody, user: StudioOwner, db: DbSession
) -> dict[str, Any]:
    return service.restore(db, key, version, body.baseVersion, user.id)


@router.get("/preview/{stage_id}")
def preview(stage_id: str, db: DbSession) -> dict[str, Any]:
    return service.preview(db, stage_id)
