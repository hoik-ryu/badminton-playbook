"""(CP-005, AC-173) 검증 오류 응답에 요청 입력값을 되돌려 주지 않음 — 전체 API 공통.

Pydantic v2의 오류 항목에는 원래 값(input)·내부 정보(ctx·url)가 들어 있어, 사진 Base64나 개인정보가
오류 응답·기록에 실릴 수 있습니다. 오류 위치(loc)·종류(type)·안내(msg)는 그대로 둡니다.
"""

from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.modules.authkit import kakao_login, make_user


def ac(*ids: str) -> pytest.MarkDecorator:
    """테스트 이름에 [AC-xxx] 태그(엔진 tag_style=bracket)."""
    tag = ", ".join(ids)
    return pytest.mark.parametrize("ac_tag", [tag], ids=[tag])


@ac("AC-173")
def test_ac_173_validation_details_have_no_input(
    ac_tag: str, make_client: Callable[[], TestClient], db: Session
) -> None:
    """[AC-173] 422 validation_error의 details에는 loc·msg·type만, 보낸 값은 없음."""
    make_user(db, name="검증회원", kakao_id="9811")
    c = make_client()
    kakao_login(c, "9811")
    secret = "개인정보-비밀값-1234567890"
    res = c.put("/api/me/profile", json={"name": secret, "gender": "X", "grade": "C조"})
    assert res.status_code == 422 and res.json()["error"]["code"] == "validation_error"
    details = res.json()["error"]["details"]
    assert details and all(set(e) <= {"loc", "msg", "type"} for e in details)
    assert secret not in res.text
