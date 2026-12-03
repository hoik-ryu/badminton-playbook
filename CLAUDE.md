# CLAUDE.md

이 저장소는 여러 웹 제품의 **공통 실행 기반**이 되는 범용 풀스택 보일러플레이트입니다.
특정 제품·도메인에 종속된 코드는 기본 골격에 넣지 않습니다. 제품 기능은 승인된 PRD를 근거로
아래 "기능 확장 규칙"에 따라 모듈 단위로 추가합니다.

## 기술 스택

| 영역      | 사용 기술                                                                             |
| --------- | ------------------------------------------------------------------------------------- |
| Frontend  | React 19, Vite 7, TypeScript 5.9, React Router 7 (`react-router` 패키지, data router) |
| FE UI     | Tailwind CSS v4, Radix UI(`radix-ui`), lucide-react, `cva`·`cn` — SMAPSH 결정(`docs/design-profile/stack.md`) |
| Backend   | Python 3.12, FastAPI, Pydantic v2, pydantic-settings                                  |
| DB        | PostgreSQL 17, SQLAlchemy 2 (sync, psycopg3), Alembic                                 |
| 패키지    | pnpm (FE, `frontend/pnpm-lock.yaml`), uv (BE, `backend/uv.lock`)                      |
| 테스트    | Vitest + Testing Library (FE), pytest (BE)                                            |
| 품질      | ESLint 9 flat config, `tsc`, Ruff (lint+format), mypy strict                          |
| 로컬 환경 | Docker Compose (`db`, `backend`, `frontend`)                                          |

## 디렉터리 구조

```
backend/
  app/
    main.py            # create_app(): CORS, 에러 핸들러, 라우터 등록
    core/config.py     # Settings (환경변수)
    core/db.py         # Base, engine, get_db 의존성
    core/errors.py     # AppError + 공통 에러 응답 포맷
    api/router.py      # 모든 라우터를 모으는 곳
    api/routes/        # 공통(비도메인) 라우트: health
    modules/<domain>/  # 도메인 기능 모듈 (확장 지점)
    modules/user/      # users·user_identities 모델, 스키마, 본인 프로필 API(/api/me/profile), 운영 CLI(최초 슈퍼 관리자)
    modules/auth/      # 카카오 OAuth·세션(auth_sessions)·권한 의존성(deps.py)·개발용 로그인
    modules/approval/  # 회원 인증 API(CP-006: 인증 대기·거절 회원 대상, 거절 회원 재인증, 대상자 사진) / modules/role/: 역할 관리 API(슈퍼 관리자, 인증 회원만 운영진 지정)
    modules/roster/    # 명단(I1): member_ratings(운영진 평가 점수, 프로필과 분리)·guests(소프트 삭제 + 이름·급수·성별·점수 비식별화, U5·C안), 내용 기반 version으로 동시 수정 감지
    modules/clubmatch/ # 청백전(I3-a 확정 전·I3-b 대진 생성·I3-c 확정 이후 운영 API·I3-d 정책 P-1~P-10, I3-d4부터 api 모드 화면 연결): 4개 테이블, 모든 변경은 행 잠금 + version(U9). 계산 schedule.py는 FE schedule.ts와 골든 JSON(backend/tests/golden)으로 일치 확인
                       #   (B15–B18) 라운드·코트: courtCount 있으면 라운드 기반(0011: round_no·court_no·cancelled_at·current_round·이벤트). rounds/next·rounds/undo, games/{no}/move, leave의 cancel. 공통 라운드 검사(round_conflict·court_full), 진행 거부(round_not_started·round_locked·round_has_results·round_incomplete). 취소 경기는 복원 없음
                       #   단계형 생성(SCR-241–246, B10): PUT /{id}/basic·participants·teams(일괄), DELETE /{id}?version=(준비 중만), 대진이 있으면 409 confirm_required → discard:true로 재요청
                       #   (B13) 확정 전 공통 편집(C-35): POST /{id}/games/manual · DELETE /{id}/games/{no}?version= · POST /{id}/games/{no}/exchange(개인전) · DELETE /{id}/games?version=, 항상 막는 규칙 _check_lineup(확정 때도), 확정 전 같은 대진은 허용·표시(_mark_draft_repeats), 0경기면 total_games 기준값 유지
                       #   member.py·member_schemas.py: 회원 조회·/api/me/record(운영진 스키마와 분리된 허용 목록, 키는 청백전 범위 p:<참가자 id>; (CP-003) matchesPlayed·recent 활동 요약). record.py: 전적·랭크 계산 + club_activity(종료된 청백전 참가 수·최근 3개)
    modules/avatar/    # (CP-005) 프로필 사진: user_avatars(256px WebP bytea·무작위 키)·user_avatar_events(감사), service.py(Pillow 검증·변환·키 일괄 조회), GET /api/avatars/{key}(승인 세션·승인 소유자만, private no-cache+ETag). 저장은 PUT /api/me/profile의 avatar 지시(한 트랜잭션), 운영진 삭제는 DELETE /api/roster/members/{id}/avatar {reason}. 본문 상한 MAX_REQUEST_BODY_BYTES(main.py BodySizeLimit)
    modules/studio/    # (CP-010) 튜토리얼 콘텐츠 Studio API /api/studio/*: 소유자 전용(deps.py — SCENARIO_EDITOR_OWNER_USER_ID와 users.id가 같고 approved, 역할 무관, 그 밖·설정 없음 404), service.py(초안 저장 검사·기준 버전/초안 지문 409·공개·이력·복원·미리보기)
                       #   (CP-012, C-47) DB 단일 원본·공통 관리: 공개는 키 하나만(스테이지 = 본문 + 공개 등록부의 그 항목, 과정은 POST /courses/publish 따로), POST /content/{key}/withdraw(철회 — 공개 등록부 withdrawn 목록, 이력·기록 유지), DELETE /content/{key}(이력 있으면 철회+초안 정리, 없으면 완전 삭제), PUT·DELETE /courses/{id}(등록부 초안의 과정만, 스테이지 있는 과정은 409). 작성 중 초안 저장 허용(전체 검사는 공개 때). JSON 파일은 런타임 원본 아님(이관 재현·테스트 tutorialkit.seed_published용)
    modules/tutorial/  # 튜토리얼 진행(I2): tutorial_progress, 스테이지 레지스트리(stage_registry.json: 과정 intro·starter·basic·mid·high + 스테이지 `<과정>-<순번>-v<버전>`, ASM-033 — (CP-009) 프런트 Mock은 사본 없이 이 파일·content/*.json을 직접 읽음), 원자적 upsert, 서버 콘텐츠 content/<stage_id>.json + content.py(검사, AC-117 — 판정 데이터는 공개 API에 넣지 않음), GET /courses·/stages/{id}, 서버 판정 회차 tutorial_runs(첫 판정만 임시 보관, 0010 — 로컬 Compose DB만 적용)·POST /stages/{id}/runs·/runs/{id}/judge·PUT /stages/{id} {runId}·GET /runs/{id}(완료된 본인 회차). 계획은 docs/workflow-proposals/tutorial-mvp-implementation-plan.md
                       #   (CP-009) 시나리오 형식 스테이지(format 'scenario-v1', scenario.py — 문제 최대 16개, 공개 API는 정답·피드백·후속·최종 대형 없음, 판정 뒤 공개). (CP-010) 원본은 아래 DB 공개 버전
                       #   (CP-010) 콘텐츠 원본 = DB tutorial_contents(키 'registry'·스테이지 ID별 초안·공개·지난 공개 이력, 0013). source.py가 요청마다 공개 버전 도장을 확인해 바뀌었을 때만 다시 읽음(재시작·재배포 없이 반영). DB에 공개 버전이 없으면(새 DB·단위 테스트) stage_registry.json·content/*.json 초기값. 회차·진행 기록에 콘텐츠 버전(content_version·best_version·first_passed_version), 진행 중 새 버전은 409 content_changed
                       #   (CP-011) 단계형 교육 스테이지(format 'scenario-v2', scenario_v2.py): 설명·시연·비교·문제·동작·학습 완료 단계 + 단계 동작(배치·자동 이동·자동 타격·셔틀·점수·랠리 결과·서브 위치·대기), 문제 유형 10종 서버 판정(복수 빠뜨림=근접·순서 지점별, 복식 서브 규칙 계산), 공개 응답에 정답·해설·문제 안 기술 이름 없음. 프런트 judge.ts와 골든 JSON(tests/golden/lesson_*.json) 일치. 등록부 과정 hidden(목록에서 숨김), Studio 새 ID 초안은 같은 과정·순번 자리를 교체
    models.py          # Alembic autogenerate용 모델 import 모음
  alembic/versions/    # 마이그레이션 (0001 = 빈 baseline)
  tests/
frontend/
  src/
    lib/api/           # 공통 API 클라이언트(api.get/post/...), ApiError
    lib/data/source.ts # 데이터 출처 선택(VITE_DATA_SOURCE: api(기본) | mock). featureSource(): 백엔드 준비된 기능만 api
    components/        # 공통 UI 컴포넌트(04 CMP: Button, Badge, NoticeBox, StateView, ConfirmDialog, Toast, PageHeader, AppNav, RoundSection(CMP-059), RoundProgressCard(CMP-060) …)
    features/<domain>/ # 기능 단위: api.ts(mock/api 분기), 훅, 컴포넌트, 테스트
    features/auth/     # 계정·역할 타입, getMe, 개발용 역할 전환(devPersona)
    features/intro/    # 시네마틱 인트로(최초 방문 1회 정책)
    features/clubmatch/setup/ # 청백전 단계형 생성 페이지(SCR-241–246): 단계 규칙 steps.ts, 저장 훅 useSetup.ts, 단계 화면 *Step.tsx. 페이지 pages/ClubMatchSetupPage.tsx, 라우트 /club-matches/new·/club-matches/:id/setup/:step
                              #   (B14) 대진 설정 = 공통 편집기(GamesStep, 미완성 경기는 useSetup gamesUi), 후보 판정 pick.ts, 시트 ../ClubSwapSheet.tsx(PickSheet, 확정 후 교체와 공용). 공통 Avatar·PersonMeta는 components/
    features/tutorial/ # 게임형 튜토리얼: court/(경기장 StadiumCourt·원근 변환·칸), play/(SCR-102 부품·진행 규칙), progress.ts(저장 규칙), mock/(Mock 판정 서버 — 서버 콘텐츠 파일을 직접 읽음, mock 빌드 전용), api.ts
                       #   (CP-011) lesson/(단계형 엔진: types·shots(기술 궤적 프리셋, 같은 값으로 경기장·옆·위 시점)·serve(복식 서브 규칙)·areas(코트 강조·대형 프리셋)·scene(단계 장면·승계)·judge, LessonGame(SCR-102-ST16–ST28), ui/(CMP-061–066)). Studio 단계 편집기는 features/studio/lesson(미리보기 = LessonGame 그대로)
                       #   (CP-012) Studio 두 탭 공통 콘텐츠 계층 features/studio/content/(api·status 6종·recovery(브라우저 임시 복구 — 자동 적용 없음)·ContentPanel·CourseManager·RecoveryList). 시나리오 탭은 DB 개요로 편집 문서를 새로 만듦(product/sync.ts docFromOverview, 병합·삭제 기억 없음), 샘플·이전 작업은 「DB 과정으로 복사」로만
                       #   (CP-009) scenario/(Studio와 공유하는 시나리오 엔진·영역·타입), play/ScenarioGame.tsx(실제 경기장 재생, ?test=1&from=n = Studio 초안 미리보기 — 소유자만, 기록 저장 안 함)
    pages/             # 라우트에 연결되는 페이지 컴포넌트
    routes/router.tsx  # 라우트 정의 (확장 지점)
    routes/guards.ts   # 접근 규칙 loader(비로그인·계정 제한·역할)
    routes/layouts/    # 인증·회원·운영 셸
    styles/            # tokens.css(04 토큰), tailwind.css(토큰 → 유틸리티), base.css
    test/setup.ts
```

## 명령어 (항상 루트에서 Makefile 사용)

| 명령                           | 내용                                                       |
| ------------------------------ | ---------------------------------------------------------- |
| `make setup`                   | `.env` 생성 + uv/pnpm 의존성 설치                          |
| `make dev`                     | DB 기동 → `alembic upgrade head` → 전체 서비스 실행        |
| `make migrate`                 | 마이그레이션 적용                                          |
| `make migration m="..."`       | 모델 변경 기반 autogenerate 리비전 생성                    |
| `make users` / `make super-admin id=<UUID>` | 사용자 목록 / 최초 슈퍼 관리자 지정(CLI, 서버 접근자만). (CP-010) Studio 소유자는 `SCENARIO_EDITOR_OWNER_USER_ID`(backend/.env)에 `make users` 첫 열 ID |
| `make test`                    | BE/FE 단위 테스트 (DB 불필요)                              |
| `make test-db`                 | 실제 PostgreSQL 연동 테스트 (`pytest -m db`, Docker). 호스트 실행은 `TEST_DATABASE_URL` 필수(원본 DB 차단) |
| `sh scripts/test-db-temp.sh`   | Docker 없이 임시 PostgreSQL 테스트 DB(기본 55433 `smapsh_test`)를 새로 만들어 마이그레이션 + `pytest -m db` (product-build `test-db` 단계) |
| `make lint` / `make typecheck` | Ruff·ESLint / mypy·tsc                                     |
| `make check`                   | lint + typecheck + test + build (작업 완료 전 반드시 통과) |

## 개발 규칙

- 작업 완료로 보고하기 전 `make check`를 실행하고, DB/마이그레이션을 건드렸다면 `make migrate`와 `make test-db`도 실행합니다.
- 실패한 테스트를 skip/삭제하거나 lint·타입 규칙을 완화하지 않습니다. 불가피하면 이유를 명시하고 사용자에게 보고합니다.
- 실행하지 못한 검증은 성공으로 보고하지 않습니다.
- 의존성 추가 시 lockfile(`uv.lock`, `pnpm-lock.yaml`)을 함께 갱신합니다. 이유 없는 의존성 추가를 피합니다.
- 비밀값은 `.env`에만 둡니다. 새 환경변수는 `Settings`(BE) 또는 `vite-env.d.ts`(FE)와 해당 `.env.example`에 함께 추가합니다.
- 불필요한 추상화(Repository/Service 계층 강제, DI 컨테이너, 전역 상태 라이브러리 등)를 도입하지 않습니다. 필요해지면 그때 추가합니다.
- UI: SMAPSH는 Tailwind v4 + Radix + Lucide를 씁니다(`docs/design-profile/stack.md`). 색·크기·반경은 `tokens.css`(04 승인 토큰)만 쓰고 Tailwind 기본 팔레트는 비워 둡니다. 서비스 UI는 04 컴포넌트 규칙(둥글고 친근한 스타일), 브랜드 로고·인트로는 Brand Experience 영역(실험 범위, `docs/workflow-proposals/brand-experience-deviations.md`).
- 인증·권한: 카카오 로그인(OAuth)과 역할 기반 접근 제어는 범위에 포함합니다(사용자 결정 2026-11-11, FR-001–003). 비밀값(카카오 키·시크릿·세션 비밀값·개발용 비밀번호)은 `backend/.env`에만 두고 코드·채팅·로그에 넣지 않습니다.
  - 구현: `backend/app/modules/auth`(카카오 Authorization Code·state 서명 쿠키·서버 토큰 교환, 카카오 토큰 저장 안 함, httpOnly 세션 쿠키 + DB 해시). 권한은 `deps.py`의 `current_user`/`member_user`/`approved_user`/`admin_user`/`super_admin_user`로 서버가 판단. (CP-006) 상태: pending=인증 대기, approved=인증, rejected=인증 거절, inactive=이용 정지 — 회원용 조회·본인 프로필은 `MemberUser`(이용 정지만 거부), 운영·역할·경기 참여 대상은 인증(approved) 필요. 상태 변경 요청은 `verify_origin`(CSRF).
  - FE `VITE_DATA_SOURCE=api`면 인증·승인·역할·본인 프로필·명단·튜토리얼 진행·청백전(운영진·회원 조회·마이페이지 전적, I3-d4)은 실제 API, 오늘 운동(session)은 I4 전까지 Mock.
  - 1–10 점수는 `member_ratings`(운영진 전용)에만 저장하고 회원 권한 응답(`/api/auth/me`, `/api/me/*`)에는 넣지 않습니다(AC-017·066). `?as=` 역할 전환은 Mock 모드 전용.
  - 개발용 운영진 ID/PW 로그인(`DEV_LOGIN_*`)은 `APP_ENV=local`·`e2e` 전용, 기본 꺼짐(사용자 결정 2026-11-12: e2e는 임시 테스트 DB 검사 통과 시에만 서버 시작).
- 임시 산출물(테스트·디버깅 캡처, E2E 로그, 디자인 비교 이미지, 일회성 측정)은 저장소 밖 `~/smapsh-work/<날짜>-<작업>/`(불가피하면 `.tmp/`)에 만들고 Git에 넣지 않습니다. 승인 근거로 인용할 자료만 골라 저장소에 둡니다. 정리 전 참조·해시 확인, 승인 자료 자동 삭제 금지(`docs/workflow-proposals/temp-artifacts-policy.md`).
- 테스트 격리: DB 테스트는 `TEST_DATABASE_URL`(임시 테스트 DB)만, 원본 `smapsh`·Neon은 `app/core/dbguard.py`가 차단. FE 테스트는 실제 네트워크 차단(`src/test/setup.ts`). API 모드 E2E는 `e2e-guard.mjs`로 `APP_ENV=e2e` 서버만.
- 범위 외(현재 미포함): Redis, Celery, WebSocket, Storybook.

### 에러 처리 규약

- BE: 도메인 오류는 `raise AppError(code="snake_case_code", message="...", status_code=4xx)`.
  모든 에러 응답은 `{"error": {"code", "message", "details"}}` 형태입니다 (HTTPException → `http_<status>`, 검증 실패 → `validation_error`, 처리되지 않은 예외 → 500 `internal_error`).
- FE: `api.*` 호출은 2xx가 아니면 `ApiError`(`status`, `code`, `message`, `details`)를 throw 합니다.
  네트워크 실패는 `status = 0`, `code = "network_error"`입니다. UI 분기는 `code` 기준으로 합니다.

## 기능 확장 규칙 (ai-product-workflow `/product-build` 대상)

PRD·AC의 작성, 승인, 해석 절차는 ai-product-workflow가 담당합니다. 이 문서는 승인된 AC를
**이 저장소의 코드로 옮기는 방법**(파일 위치, 규약, 검증 명령)만 정의합니다.
AC에 없는 기능이나 범위 외 기술(위 목록)은 임의로 추가하지 않고 질문합니다.

1. **AC 확인**: 구현 대상 AC ID 목록을 확인합니다 (테스트 이름에 사용).
2. **도메인 이름 결정**: 단수 snake_case (예: `project`). BE/FE에서 같은 이름을 사용합니다.
3. **Backend 모듈** — `backend/app/modules/<domain>/`
   - `models.py`: SQLAlchemy 2 스타일(`Mapped`, `mapped_column`), `Base` 상속, 테이블명은 복수 snake_case
   - `schemas.py`: Pydantic v2 요청/응답 모델 (`<Domain>Create`, `<Domain>Read` 등, ORM 모델 직접 반환 금지)
   - `router.py`: `APIRouter(prefix="/api/<domains>", tags=["<domain>"])`, DB는 `Depends(get_db)`
   - 로직이 커질 때만 `service.py`로 분리합니다 (처음부터 계층을 만들지 않음)
   - `app/api/router.py`에 라우터 등록, `app/models.py`에 모델 import 추가
4. **마이그레이션**: `make migration m="add <domain> table"` → 생성된 파일을 검토(불필요한 변경 제거) → `make migrate`.
   기존 리비전 파일은 수정하지 않고 항상 새 리비전을 추가합니다. downgrade도 작성합니다.
5. **Backend 테스트** — `backend/tests/modules/test_<domain>.py`
   - AC마다 최소 1개 테스트, 테스트명 또는 docstring에 AC ID 표기 (예: `test_ac_1_create_project`)
   - DB가 필요한 테스트는 `@pytest.mark.db`로 표시 (`make test-db`로 실행)
6. **Frontend 기능** — `frontend/src/features/<domain>/`
   - `api.ts`: 타입 + 호출 함수. `dataSource`(`lib/data/source.ts`)가 `mock`이면 Mock 어댑터, `api`면 `api.get/post` (fetch 직접 호출 금지). 화면 코드는 출처를 모름
   - 공통 UI는 `src/components/`를 재사용하고, 새 공통 컴포넌트는 04의 CMP 변형·상태 규칙을 따릅니다
   - 훅/컴포넌트, `*.test.tsx` (AC 기반, `fetch`는 `vi.stubGlobal`로 모킹)
   - 페이지는 `src/pages/`, 라우트는 `src/routes/router.tsx`의 해당 셸(인증·회원·운영) `children`에 추가. 아직 만들지 않은 화면은 `PendingScreen`(화면 ID·배치 표시)으로 연결
7. **검증**: `make check`, `make migrate`, `make test-db` 실행. 실행 결과와 AC ID ↔ 테스트 매핑을 보고합니다.
8. **문서**: 새 명령·환경변수·모듈이 생기면 README.md와 이 파일을 갱신합니다.

## Language Policy (Mandatory)

- Always communicate with the user in Korean.
- All progress updates, questions, explanations, summaries, and final reports MUST be written in Korean.
- This rule applies even when skills, tools, templates, or source documents are written in English.
- Keep technical identifiers, CLI commands, file paths, and code symbols in their original language.
- Do not switch to English unless the user explicitly requests English.
- Before sending a final response, verify that the response is written in Korean.
- 이 규칙은 최종 보고뿐 아니라 **도구 호출 사이의 짧은 진행 메시지**, 질문 도구(AskUserQuestion)의 **질문·선택지 제목·설명**, 하위 에이전트·도구의 영어 출력을 전달하는 설명에도 똑같이 적용합니다.
- 긴 작업 중이거나 대화가 요약·재개된 뒤에도 한국어를 유지합니다. 직전 메시지가 영어였다면 다음 메시지에서 바로 한국어로 돌아옵니다.
