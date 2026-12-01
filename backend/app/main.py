import json
from typing import Any

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core.config import get_settings
from app.core.dbguard import check_test_database_url
from app.core.errors import register_error_handlers
from app.modules.auth.security import signing_key

_TOO_LARGE = json.dumps(
    {"error": {"code": "payload_too_large", "message": "요청 본문이 너무 큽니다", "details": None}}
).encode()


class BodySizeLimit:
    """(CP-005, AC-173) 요청 본문 크기 상한: 라우터·Pydantic이 본문을 읽기 전에 막음(413).

    Content-Length가 상한을 넘으면 본문을 읽지 않고 거절하고, 길이가 없거나 거짓이면
    받는 동안 누적 바이트로 다시 확인합니다. 본문 내용은 기록하지 않습니다.
    """

    def __init__(self, app: Any, limit: int) -> None:
        self.app, self.limit = app, limit

    async def _reject(self, send: Any) -> None:
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(_TOO_LARGE)).encode()),
                ],
            }
        )
        await send({"type": "http.response.body", "body": _TOO_LARGE})

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        length = dict(scope.get("headers") or []).get(b"content-length")
        if length is not None and length.isdigit() and int(length) > self.limit:
            await self._reject(send)
            return
        seen = 0

        async def limited_receive() -> Any:
            nonlocal seen
            message = await receive()
            if message["type"] == "http.request":
                seen += len(message.get("body", b""))
                if seen > self.limit:
                    raise _BodyTooLargeError
            return message

        try:
            await self.app(scope, limited_receive, send)
        except _BodyTooLargeError:
            await self._reject(send)


class _BodyTooLargeError(Exception):
    pass


def create_app() -> FastAPI:
    settings = get_settings()
    signing_key(settings)  # 로컬 밖에서 SESSION_SECRET이 없으면 시작하지 않음
    if settings.app_env == "e2e":
        # E2E 서버는 임시 테스트 DB에만 연결(원본 smapsh·Neon이면 시작하지 않음)
        check_test_database_url(settings.database_url, source="DATABASE_URL(APP_ENV=e2e)")
    app = FastAPI(title=settings.app_name, version=settings.app_version)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(BodySizeLimit, limit=settings.max_request_body_bytes)
    register_error_handlers(app)
    app.include_router(api_router)
    return app


app = create_app()
