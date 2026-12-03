# fullstack-boilerplate

여러 웹 제품 개발에 공통으로 사용하는 범용 풀스택 보일러플레이트입니다.
React + Vite 프론트엔드, FastAPI 백엔드, PostgreSQL을 Docker Compose로 함께 실행합니다.

> AI 에이전트(Claude Code 등)와 함께 작업할 때의 규칙·확장 절차는 [CLAUDE.md](CLAUDE.md)를 참고하세요.

## 구성

- **Frontend**: React 19, Vite 7, TypeScript, React Router 7, Vitest, ESLint
- **Backend**: Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2, Alembic, pytest, Ruff, mypy
- **Database**: PostgreSQL 17
- **도구**: pnpm, uv, Docker Compose, Make, GitHub Actions

## 사전 요구사항

- Docker (Docker Compose v2)
- Node.js 20.19 이상 + pnpm 10 (`corepack enable`)
- uv (Python 3.12는 uv가 자동 설치)
- GNU Make

## 빠른 시작

```bash
make setup   # .env 생성 + 로컬 의존성 설치
make dev     # DB 기동 → 마이그레이션 → backend/frontend 실행
```

- Frontend: http://localhost:5173 (Backend 상태 확인 화면)
- Backend: http://localhost:8000/health , API 문서 http://localhost:8000/docs

`make dev`, `make migrate`, `make test-db`는 Docker만 있으면 됩니다. `make setup`, `make check`는 호스트에 uv와 pnpm이 필요합니다.

### 포트가 이미 사용 중인 경우

`make dev` 실행 시 `port is already allocated` / `address already in use` 오류가 나면 `.env`에서 포트를 바꿉니다.

| 충돌 포트 | `.env`에서 바꿀 값 | 함께 바꿀 값 |
| --- | --- | --- |
| 5432 (로컬 PostgreSQL 등) | `POSTGRES_PORT=5433` | Docker 없이 backend 실행 시 `backend/.env`의 `DATABASE_URL` 포트 |
| 8000 | `BACKEND_PORT` | `API_PROXY_TARGET`(호스트 실행 시 `frontend/.env`) |
| 5173 | `FRONTEND_PORT` | `CORS_ORIGINS` |

컨테이너 내부 통신(backend → `db:5432`)은 호스트 포트와 무관하므로 영향이 없습니다.

## 새 프로젝트 시작하기

이 저장소의 Git 히스토리를 가져오지 않도록 **GitHub Template**으로 사용하는 것을 권장합니다.

1. (최초 1회) 이 저장소의 GitHub Settings → General → **Template repository** 체크
2. **Use this template → Create a new repository**로 새 저장소 생성 (히스토리 없이 단일 초기 커밋으로 시작)
3. 새 저장소를 clone 한 뒤 이름 관련 값을 바꿉니다.
   - `.env.example`의 `APP_NAME` (및 필요 시 `COMPOSE_PROJECT_NAME`, DB 계정)
   - `backend/app/core/config.py`의 `app_name` 기본값
   - `frontend/index.html`의 `<title>`, `frontend/src/pages/HomePage.tsx`의 제목
   - README.md 상단 소개
4. `make setup && make dev`로 실행 확인 후 `make check`

Template 기능을 쓸 수 없다면 `git clone --depth 1 <url> my-product && cd my-product && rm -rf .git && git init`으로 히스토리 없이 시작할 수 있습니다.

## 명령어

`make help`로 전체 목록을 볼 수 있습니다.

| 명령 | 설명 |
| --- | --- |
| `make setup` | `.env` 파일 생성 및 FE/BE 의존성 설치 |
| `make dev` | 전체 스택 실행 (foreground) |
| `make up` / `make down` | 백그라운드 실행 / 중지 |
| `make logs` / `make ps` | 로그 / 상태 확인 |
| `make migrate` | Alembic `upgrade head` |
| `make migration m="메시지"` | 새 마이그레이션 생성 (autogenerate) |
| `make migrate-down` | 마이그레이션 1단계 롤백 |
| `make users status=pending` | 사용자 목록(가입 신청자 UUID 확인) |
| `make super-admin id=<UUID>` | 최초 슈퍼 관리자 지정(아래 '인증' 참고) |
| `make test` | FE/BE 단위 테스트 |
| `make test-db` | 실제 PostgreSQL 연동 테스트 |
| `make lint` | Ruff + ESLint |
| `make typecheck` | mypy + tsc |
| `make format` | Ruff 포맷/자동 수정 |
| `make build` | Frontend 프로덕션 빌드 |
| `make check` | lint + typecheck + test + build (CI와 동일) |

## 환경변수

| 파일 | 용도 |
| --- | --- |
| `.env.example` | Docker Compose (DB 계정, 포트, CORS, `VITE_DATA_SOURCE`) |
| `backend/.env.example` | backend 설정. 카카오 키·`SESSION_SECRET`·개발용 로그인(`DEV_LOGIN_*`)은 **항상 `backend/.env`**에서 읽습니다(Compose도 마운트된 파일 사용) |
| `frontend/.env.example` | Docker 없이 frontend 실행 시 (`VITE_DATA_SOURCE`, `VITE_API_BASE_URL`, `API_PROXY_TARGET`) |

`VITE_DATA_SOURCE`: `api`(기본, 실제 백엔드) 또는 `mock`(화면 개발용 가짜 데이터, 백엔드 없이 실행·`?as=역할` 전환). 현재 백엔드가 있는 기능은 **인증·가입 승인·역할·본인 프로필·명단(회원·게스트·점수)·튜토리얼 진행 기록·청백전(운영진·회원 조회·마이페이지 전적, I3-d4)**이고, `api`여도 오늘 운동은 Mock으로 동작합니다(I4 전, 그 화면의 사람·점수 입력도 Mock 샘플)(`lib/data/source.ts`의 `featureSource`). `frontend/.env`의 `VITE_API_BASE_URL`을 비우면 Vite 프록시(`API_PROXY_TARGET`, 기본 `http://localhost:8000`)를 거쳐 같은 출처로 호출합니다.

`VITE_API_BASE_URL`은 비워 두는 것을 권장합니다. 그러면 브라우저가 같은 출처의 `/api`를 호출하고, Vite 개발 서버가 `API_PROXY_TARGET`(기본 `http://localhost:8000`, Compose는 `http://backend:8000`)으로 넘깁니다. 세션 쿠키와 카카오 Redirect URI(`http://localhost:5173/api/auth/kakao/callback`)가 이 방식을 전제로 합니다.

`.env` 파일은 Git에 포함되지 않습니다. 실제 비밀번호·키는 `.env`에만 저장하세요.

## 인증(카카오 로그인·세션·회원 인증)

- (CP-006) 가입하면 바로 '인증 대기' 회원으로 회원 화면(튜토리얼·청백전 조회·마이페이지)과 본인 프로필을 씁니다. 운영진이 회원 인증(거절된 회원도 다시 인증 가능)을 하면 경기 참여 대상이 됩니다. 이용 정지(비활성) 계정만 계정 상태 안내로 막힙니다. 상태 값(`pending`·`approved`·`rejected`·`inactive`)은 그대로이고 DB 변경은 없습니다.

- 흐름: '카카오로 시작하기' → `/api/auth/kakao/login`(state 서명 쿠키) → 카카오 → `/api/auth/kakao/callback`(state 검증, 서버에서 토큰 교환·회원번호 조회, **카카오 토큰은 저장하지 않음**) → 미가입이면 가입 티켓 쿠키 + `/signup`, 가입자면 httpOnly 세션 쿠키 + 상태별 화면.
- DB: `users`(회원 기본 프로필), `user_identities`(외부 인증 계정 — 카카오 없는 직접 추가 회원도 있으므로 선택), `auth_sessions`(세션 토큰 SHA-256 해시), `member_ratings`(운영진 평가 1–10 점수, 프로필과 분리), `guests`(게스트, 소프트 삭제), `tutorial_progress`(회원×스테이지 통과·최고 점수·최초 통과 시각). 마이그레이션 `0002`–`0005`.
- API: `GET·PUT /api/me/profile`(본인 이름·성별·급수, 승인된 본인), 명단(I1, 운영진): `GET /api/roster`, `GET /api/roster/members/{id}/status`, `PUT /api/roster/{members|guests}/{id}`(+ `/score`), `POST /api/roster/{guests|members}`, `GET /api/roster/guests/{id}/delete-info`, `DELETE /api/roster/guests/{id}`(소프트 삭제), 튜토리얼 진행(I2, 승인된 본인): `GET /api/me/tutorial/progress`, `PUT /api/me/tutorial/stages/{id}`(`{score, total}` — 통과는 서버가 다시 계산, 멱등), `GET /api/auth/me`, `POST /api/auth/signup`, `GET·DELETE /api/auth/signup/ticket`, `POST /api/auth/logout`, `GET /api/approvals`(`/count`), `POST /api/approvals/{id}/approve|reject`, `POST /api/approvals/approve`, `GET /api/roles`, `PUT /api/roles/{id}`. 상태 변경 요청은 허용된 Origin만(CSRF).
- **최초 슈퍼 관리자**: 지정할 사람이 실제 카카오로 가입 신청 → `make users status=pending`으로 UUID 확인 → `make super-admin id=<UUID>`(승인 + 슈퍼 관리자). 이메일·닉네임으로 자동 부여하지 않으며, 이미 있으면 `--additional` 없이 거부합니다. 그 뒤 운영진 지정은 화면(역할 관리)에서.
- 운영 환경: `APP_ENV`가 `local`이 아니면 `SESSION_SECRET`(32자 이상 무작위)이 필수이고, HTTPS에서는 `SESSION_COOKIE_SECURE=true`.
- **프로필 사진(CP-005, C-39)**: `backend/app/modules/avatar`. 마이그레이션 `0012`(`user_avatars` 회원당 1행·256px WebP bytea·무작위 키, `user_avatar_events` 등록·삭제·운영진 삭제 감사 기록). 이미지는 Pillow로 JPEG·PNG·WebP만 받아 EXIF·위치 정보를 지우고 256px WebP로 저장합니다.
  - 저장: `PUT /api/me/profile`에 바꿨을 때만 `avatar: {action: "set", data: <Base64>}` 또는 `{action: "remove"}` — 프로필과 한 트랜잭션(사진이 잘못되면 이름도 저장 안 됨). 응답에 `avatarUrl`.
  - 조회: `GET /api/avatars/{key}` — 승인 세션만, 소유자가 승인 상태일 때만, `Cache-Control: private, no-cache` + ETag. 사진을 바꾸면 키가 바뀌어 이전 주소는 404.
  - 운영진 삭제: `DELETE /api/roster/members/{id}/avatar` `{reason}`(이유 필수, 운영진→회원, 슈퍼 관리자→운영진·회원). 명단·청백전 운영 응답의 `avatarUrl`은 승인 회원만(회원용 청백전 응답은 변경 없음).
  - 요청 본문 상한 `MAX_REQUEST_BODY_BYTES`(기본 4,000,000, 본문을 읽기 전 413 `payload_too_large`). 검증 오류(422) 세부에는 입력값을 넣지 않습니다(`loc`·`msg`·`type`만).

### 로컬 개발용 운영진 로그인

- `backend/.env`에 `DEV_LOGIN_ENABLED=true`, `DEV_ADMIN_USERNAME`, `DEV_ADMIN_PASSWORD`를 두면 로그인 화면(`VITE_DATA_SOURCE=api`)에 '운영진 로그인하기'가 나타납니다. 누르면 아이디·비밀번호 폼이 펼쳐지고, 검증은 FastAPI가 합니다. 성공하면 슈퍼 관리자 세션으로 `/ops`.
- 비밀번호는 환경변수에서만 읽고 DB·프런트엔드에 저장하지 않습니다(계정은 `user_identities.provider='dev'`로 연결).
- **로컬·E2E 전용**: 기본 꺼짐, `APP_ENV`가 `local`·`e2e`가 아니면 요청을 404로 거부하고, 켜 둔 채 그 밖에서 시작하면 서버가 시작하지 않습니다. `APP_ENV=e2e` 서버는 `DATABASE_URL`이 임시 테스트 DB 규칙(`backend/app/core/dbguard.py`)을 통과해야만 시작합니다. 로그아웃은 마이페이지(`/me`) 하단의 '로그아웃'(카카오·개발용 로그인 공통, `POST /api/auth/logout`).

## 튜토리얼(B6)

- 게임 로직은 렌더링과 분리돼 있습니다(`frontend/src/features/tutorial/engine/`: 판정·점수·통과·저장 병합, 애니메이션 타임라인). 화면 없이 테스트합니다(`logic.test.ts`).
- 시나리오는 `frontend/src/features/tutorial/content/stages.ts`의 정적 데이터입니다. **현재는 검수 전 초안**이며 운영진·코치 검수 후 이 파일만 바꿉니다.
- 진행 기록(통과 여부·최고 점수·최초 통과 시각)은 api 모드에서 `tutorial_progress`(I2)에, Mock 모드에서는 브라우저 저장소에 저장됩니다. 서버 레지스트리(`backend/app/modules/tutorial/stage_registry.json`)에는 과정(입문자 `intro`·왕초급 `starter`·초급 `basic`, 중급·고급은 미출시)과 새 스테이지 ID(`intro-1-v1` 등, PRD r7 ASM-033)가 있습니다. 개편 전 ID(`beginner-*`·`novice-*`) 기록은 DB에 남지만 진행률·운영진 현황에서 빠지고 새 저장은 404입니다(AC-118·119). (CP-009) 프런트 Mock은 레지스트리 파일을 직접 읽습니다(사본 없음).
- (전환 중, 2026-11-19) 콘텐츠를 백엔드 JSON과 API로 옮기는 작업이 진행 중입니다(`docs/workflow-proposals/tutorial-mvp-implementation-plan.md`). 그동안 기존 튜토리얼 화면(옛 ID 콘텐츠)은 Mock 모드에서만 저장되고, api 모드 저장은 404입니다.
- 서버 콘텐츠(2단계): `backend/app/modules/tutorial/content/<stage_id>.json`(스테이지마다 한 파일). 형식·정합성은 `content.py`의 자동 검사(AC-117)가 확인하고, 전술 검수는 `content/REVIEW_CHECKLIST.md`(PRD 7.3 ③)로 합니다. **현재 8개 파일은 Preview 예시를 옮긴 미검수 초안이며 배포 금지**입니다. 콘텐츠를 바꾸면 스테이지 ID 버전을 올립니다(`-v2`).
- 콘텐츠 조회 API(승인 회원): `GET /api/me/tutorial/courses`(과정·출시 스테이지 목록·통과 기준), `GET /api/me/tutorial/stages/{id}`(공개 콘텐츠 — 정답·허용 칸·해설 등 판정 데이터는 없음). 진행 기록은 기존 `GET /api/me/tutorial/progress`. 미출시 과정·없는 ID는 404 `stage_not_found`.
- SCR-101 목록(4단계): `GET /api/me/tutorial/courses`와 `GET /api/me/tutorial/progress`를 따로 불러와 과정·스테이지·진행률을 그립니다. 목록 실패·진행 실패는 화면 안에서 안내와 '다시 시도'로 처리하고, 진행 실패 때 0점·미통과로 꾸며 보여 주지 않습니다. 과정 설명·장식 그림은 레지스트리의 `description`·`icon`입니다.
- SCR-102 경기장 게임(5단계): `frontend/src/features/tutorial/court/`(원근 경기장 StadiumCourt·좌표 변환·칸 계산, Preview r3에서 옮김), `play/`(화면 부품·진행 규칙), `pages/StagePlayPage.tsx`. 칸을 확정하면 서버 판정 API를 부르고, 점수는 서버의 `points`만 더합니다. Mock 모드의 판정 서버(`mock/server.ts`, 정답 포함)는 mock 빌드에서만 불러오며 api 빌드에는 들어가지 않습니다. 튜토리얼 화면은 `.tutorial-theme`(승인 테마 값)을 씁니다.
- SCR-103 결과(6단계): 결과 주소 `/tutorial/stages/{id}/result?run={runId}`. 들어오면 `PUT /api/me/tutorial/stages/{id}` `{runId}`로 저장(멱등)하고 서버 값으로 표시, 새로고침하면 `GET /api/me/tutorial/runs/{runId}`(완료된 본인 회차만, 틀린 상황 다시 보기 데이터 포함)로 복구합니다. 저장 실패는 '다시 저장'으로 다시 보냅니다.
- (CP-009·CP-010) 시나리오 형식 스테이지(`format: "scenario-v1"`)는 제품 안 **Studio**(`/studio/scenarios`, 소유자 전용 PC 도구)에서 만들고, 회원 경기장(`play/ScenarioGame.tsx`)이 같은 엔진(`features/tutorial/scenario/`)으로 재생합니다. 콘텐츠 원본은 DB `tutorial_contents`(초안·공개·이력)이며, 초안은 회원에게 보이지 않고 Studio의 '실제 게임에서 테스트'(`?test=1&from=n`, 소유자 미리보기, 기록 없음)로만 확인합니다. '공개'하면 재배포·재시작 없이 회원 화면에 반영되고, '공개 이력'에서 지난 버전으로 되돌리면 새 버전으로 공개됩니다(이력 유지). (CP-012) 원본은 DB뿐입니다: DB가 비어 있으면 Studio·회원 화면 모두 빈 상태이고 저장소의 JSON으로 대신 채우지 않습니다(JSON은 이관 재현·테스트·명시적 가져오기·백업용). 두 탭(시나리오·교육 단계)은 왼쪽 패널 아래 같은 관리 영역에서 초안 저장·변경 취소·초안 삭제·실제 게임 테스트·공개·공개 철회·이력/복원·삭제를 하고, 공개는 그 스테이지 하나만 반영합니다(과정 이름·순서·출시·숨김은 「과정 관리」에서 저장한 뒤 「과정 공개」로 따로). 브라우저에는 저장하지 않은 편집만 복구용으로 보관하며 자동으로 적용하지 않습니다. 공개 이력이 있는 콘텐츠의 삭제는 '공개 철회 + 초안 정리'로 처리해 이력·회원 학습 기록을 지우지 않습니다. 공개 버전이 바뀌면 진행 중인 회차는 '콘텐츠가 새 버전으로 바뀌었어요'를 보고 처음부터 다시 합니다. 스테이지 ID는 그대로이고 새 기록에는 콘텐츠 버전이 남습니다(기존 기록은 그대로).
- **Studio 접근**: `backend/.env`의 `SCENARIO_EDITOR_OWNER_USER_ID`(users.id, `make users` 첫 열)와 로그인한 계정이 같고 인증 상태일 때만 열립니다. 역할(운영진·슈퍼 관리자)과 무관하고, 그 밖의 계정·비로그인·설정 없음은 화면·API 모두 404입니다. 로컬과 운영의 ID가 다르므로 환경마다 따로 설정합니다(계정을 다시 만들면 ID가 바뀜). 서비스 메뉴에는 진입점이 없습니다(주소로만). 마이그레이션 0013이 기존 등록부·스테이지 파일을 공개 버전 1로 옮깁니다(운영 DB 적용은 별도).
- (CP-011) **단계형 교육 스테이지**(`format: "scenario-v2"`): 설명·시연(경기장·옆에서·위+옆 시점, 재생 막대)·기술 비교·문제·학습 완료 단계를 자유롭게 조합합니다. 문제 유형은 위치·선수·하나·여러 개·기술·대형·IN/OUT·규칙·서브·순서 판단 10종이고, 판정은 서버가 합니다(여러 개에서 빠뜨림은 '거의 맞음' 0점, 순서 문제는 모든 지점을 처음에 맞혀야 1점, 서브는 점수판으로 복식 규칙 계산). Studio 상단의 **'교육 단계'** 탭에서 JSON 없이 만들고 오른쪽 미리보기(실제 게임 화면)로 바로 확인합니다. 새 교육 과정(입문자 3장·왕초보 3장, 42문제)은 로컬 DB에 **초안으로만** 있고, 검토 뒤 Studio에서 스테이지마다 공개하고, 과정 정보(이름 왕초보·초보, 초보 이상 숨김)는 「과정 관리」의 「과정 공개」로 따로 반영합니다(CP-012 — 기존 기록·이력 보존).
- 서버 판정 회차(3단계): `POST /api/me/tutorial/stages/{id}/runs`(회차 시작, 2시간) → `POST /api/me/tutorial/runs/{runId}/judge` `{situation, cell}`(서버가 정답·허용·오답 판정, 상황별 첫 판정만 점수 반영 — 재도전 0점) → `PUT /api/me/tutorial/stages/{id}` `{runId}`(서버가 점수·통과 계산해 저장, 멱등). 클라이언트 점수(`{score, total}`)는 받지 않습니다. 회차 표 `tutorial_runs`는 마이그레이션 0010이 필요합니다(로컬 Compose DB에는 적용, 운영·Neon은 미적용). 고른 칸 번호는 저장하지 않고 첫 판정(c/a/w/-)만 회차 기간 동안 임시 보관합니다.

## 청백전(I3, 진행 중)

- 백엔드 `backend/app/modules/clubmatch`에 확정 전 단계 운영 API(만들기·목록·상세·방식·설정·참가·팀·팀 배정안·대진 생성)와 확정 이후 API, 회원 조회·내 전적이 있습니다(I3-a~d2). **I3-d4부터 api 모드 화면이 실제 API를 씁니다**(`BACKEND_READY`에 `clubmatch`).
- 계약 확인: 요청 형태 `api.contract.test.ts`, 응답·오류 키 구조 `backend/tests/golden/clubmatch_api_shapes.json`(백엔드 `test_clubmatch_api_contract.py`가 만들고 FE `api.shapes.test.ts`가 TS 타입·Mock과 대조, 다시 만들기: `cd backend && UPDATE_GOLDEN=1 uv run pytest tests/modules/test_clubmatch_api_contract.py`).
- API 모드 브라우저 E2E(`check-clubmatch-api.mjs`·`check-roster-api.mjs`·`check-tutorial-api.mjs`): **임시 DB + `APP_ENV=e2e` 별도 백엔드로만** 실행됩니다(`experiments/frontend-layout/e2e-guard.mjs`가 시작 전에 확인 — BASE가 로컬·5173/8000 아님, Vite 프록시 뒤 `/health`가 `environment=e2e`, `PSQL_ARGS`가 임시 DB, 브라우저의 BASE 밖 API 요청은 차단·실패). 예: 임시 PG에 `smapsh_e2e` 생성·`alembic upgrade head` → 백엔드 `APP_ENV=e2e DATABASE_URL=postgresql+psycopg://app@127.0.0.1:55433/smapsh_e2e CORS_ORIGINS=http://localhost:5174 SESSION_SECRET=… DEV_LOGIN_ENABLED=true … uvicorn app.main:app --port 8001` → `VITE_API_BASE_URL= VITE_DATA_SOURCE=api API_PROXY_TARGET=http://localhost:8001 pnpm exec vite --port 5174` → `DEV_ADMIN_PASSWORD=... E2E_BACKEND=http://localhost:8001 node experiments/frontend-layout/check-clubmatch-api.mjs`.
- **단계형 생성 페이지(SCR-241–246, B10–B12)**: 운영진은 `/club-matches/new`(기본정보, 저장 전)에서 만들고 `/club-matches/{id}/setup/{basic|participants|teams|games|confirm}`에서 이어 갑니다(팀전 5단계, 개인전은 팀 구성 없이 4단계, 탭바 숨김). 단계 주소가 없거나 아직 갈 수 없는 단계면 저장된 데이터로 계산한 단계로 보냅니다(재진입). 준비 중 청백전의 상세 주소·목록 카드도 생성 페이지로 가고, 회원에게는 `/new`가 SCR-004(`/forbidden`), setup 주소는 '청백전을 찾을 수 없습니다'입니다. 확정 이후 운영(결과·되돌리기·종료·교체·중도 귀가)은 그대로 상세(SCR-112)에서 합니다. 이전 만들기 시트(SCR-222)와 상세의 확정 전 영역은 제거했습니다.
  - 단계 저장 API(운영진): `PUT /api/club-matches/{id}/basic`(이름·날짜·방식), `PUT …/participants`(참가자 일괄), `PUT …/teams`(팀 일괄, 팀당 2명 이상·미배정 0명), `DELETE /api/club-matches/{id}?version=`(준비 중만, 204, 대진·참가자 함께 삭제, 확정 후 409 `locked`). `POST …/games`는 `totalGames`·`rules`를 함께 받아 저장 후 생성합니다. 이름은 30자 이내입니다.
  - 대진이 있는 상태에서 참가자·팀·방식·대진 설정을 바꾸면 409 `confirm_required`(`details: {games, teams}`)를 돌려주고, 요청에 `discard: true`를 붙여야 대진(·팀)을 버리고 반영합니다. 같은 값이면 version을 올리지 않습니다. 미배정 팀은 422 `unassigned`, 참가자가 아닌 사람의 팀 지정은 422 `not_participant`입니다. 확정은 점수 미설정·미배정을 다시 검사합니다.
  - 서버의 1명 단위 API(방식·참가·팀·팀 배정안)는 계약상 남아 있습니다(FE `setMethod`·`setParticipating`·`setTeam`·`applyTeamProposal`은 화면에서 쓰지 않고 계약·정책 테스트만 씀).
- 승인 문서와 구현의 차이(D-6~D-13)는 `docs/workflow-proposals/i3d-deviation-ledger.md`에 기록합니다(정식 재승인 전).
- 모든 변경은 요청의 `version`을 확인하고(다르면 409 `conflict`) 최신 상세를 돌려줍니다. 화면은 응답으로 바로 갱신하고, 변경을 차례대로 보냅니다(직전 응답의 version). 확정 후에는 확정 전 조작이 409 `locked`입니다.
- 회원용(I3-d2, 승인된 사용자, 조회만): `GET /api/member/club-matches`, `GET /api/member/club-matches/{id}`(확정 전·없는 id·잘못된 id는 같은 404 `club_match_not_found`), `GET /api/me/record`(본인 전적·랭크, (CP-003) 활동 요약 `matchesPlayed` = 종료된 청백전 중 회원 참가 수, `recent` = 같은 기준 최신순 최대 3개의 청백전 id·이름·날짜·본인 승패). 운영진 응답과 다른 허용 목록 스키마(`member_schemas.py`)로 만들며 점수·급수·성별·실력차·완화 사유·version·규칙·시드·내부 id가 없습니다. 사람 키는 청백전 범위 키 `p:<참가자 행 id>`입니다. 명단 회원 현황(`/api/roster/members/{id}/status`)의 랭크·전적도 같은 계산(`record.py`)입니다.
- **대진 직접 구성·확정 전 공통 편집(B13·B14, 기획 r11 C-35)**: 대진 설정 단계(SCR-244)에서 '자동 생성'·'직접 구성'을 고르고(저장 안 함) 같은 편집기로 경기 추가·삭제·선수 선택·교체·개인전 같은 경기 맞교환을 합니다. 편집 동작마다 바로 저장하고 빈 자리가 있는 미완성 경기는 화면에만 둡니다(다음 단계·이탈 확인). API(확정 전만, 확정 후 409 `locked`): `POST /{id}/games/manual`(완성 경기 추가, 200경기까지 422 `max_games`) · `DELETE /{id}/games/{no}?version=`(삭제·번호 재정렬) · `POST /{id}/games/{no}/exchange`(개인전만, 팀전 422 `exchange_not_allowed`) · `DELETE /{id}/games?version=`(대진 전체 폐기) · `POST /{id}/games`의 `discard`(편집한 경기가 있으면 409 `confirm_required`). 항상 막는 규칙은 422 `not_two_vs_two`·`duplicate_player`·`not_eligible`·`team_violation`(확정 때도 다시 검사). 대진이 있으면 `totalGames`는 실제 경기 수, 0경기면 기준값을 유지합니다(DB 제약 1–200, 스키마 변경 없음). 선수 선택 시트는 공통 `ClubSwapSheet`(PickSheet), 아바타·메타 줄은 공통 `components/Avatar`·`PersonMeta`. 편집 E2E: `MODE=api|mock … node experiments/frontend-layout/check-clubmatch-edit.mjs`(api는 위와 같은 `e2e-guard` 조건)
- 정책(I3-d1, 2026-11-12 확정; r11 범위 조정): **확정 후** 교체로 다른 경기와 같은 4명·같은 팀이 되면 409 `same_matchup`(확정 전 편집의 같은 대진은 허용하고 두 경기 모두 '운영진 수동 변경'으로 표시). 중도 귀가는 그 경기의 모든 대체 후보가 중복일 때만 허용(사유 `substitute_exhausted`), 대체할 사람이 없으면 422 `no_substitute`. 종료 후 결과 수정은 `resultChanged`·`resultModifiedAt`으로 대진 수정(`changed`·`modifiedAt`)과 따로 표시합니다. 순위 정렬·재계산·대체 판정은 FE·BE가 `backend/tests/golden/clubmatch_policy.json`으로 일치를 확인합니다(다시 만들기: `UPDATE_GOLDEN=1 pnpm exec vitest run policy.golden`).
- 계산(경기 수 분포·균등안·팀 배정안)은 프런트 `schedule.ts`와 백엔드 `schedule.py`가 같은 결과여야 합니다. 둘 다 `backend/tests/golden/clubmatch_schedule.json`과 비교하며, 규칙을 의도적으로 바꿀 때만 `cd frontend && UPDATE_GOLDEN=1 pnpm exec vitest run schedule.golden`으로 다시 만들고 백엔드도 같이 고칩니다.
- **라운드·코트 운영(B15–B18, 기획 r14 C-36–C-38)**: 코트 수(`courtCount` 1–8, 기본 4)가 있는 청백전은 라운드 기반입니다. 생성 페이지에서 코트 수·자동 생성 기준 라운드 수(`rounds`)로 만들고 라운드별로 경기 추가·삭제·이동(`POST /{id}/games/{no}/move`)·선수 선택을 하며, 같은 라운드 중복 출전과 라운드당 코트 초과는 서버가 막습니다(422 `round_conflict`·`court_full`). 확정하면 1라운드가 진행 중이고, 상세(SCR-112)의 진행 라운드 카드(`components/RoundProgressCard`, CMP-060)에서 모든 경기를 처리한 뒤 '다음 라운드 시작'(`POST /{id}/rounds/next`), 결과·취소가 없을 때 '라운드 시작 취소'(`POST /{id}/rounds/undo`)를 합니다. 시작 전 라운드 결과는 409 `round_not_started`, 지난 라운드 되돌리기는 409 `round_locked`. 중도 귀가(`POST /{id}/participants/{key}/leave`)의 대체 후보는 그 라운드에 출전하지 않는 사람이고, 대체할 사람이 없는 경기는 `cancel`로 취소합니다(취소 경기는 되돌리지 않음, 순위·전적에서 빠짐). 라운드 구역은 공통 `components/RoundSection`(CMP-059). 코트 수 없는 기존 청백전은 기존 방식 그대로입니다. DB는 마이그레이션 0011(라운드·코트·취소·이력, 로컬 개발 DB·Neon 적용은 별도 승인). E2E: 생성 `check-clubmatch-rounds.mjs`, 진행·중도 귀가·회원 표시·기존 청백전 `check-clubmatch-live.mjs`(`PSQL_ARGS` 필요, 위와 같은 `e2e-guard` 조건)
- **청백전 삭제(CP-001, 기획 r15 C-32·AC-134·AC-166)**: 기존 `DELETE /api/club-matches/{id}?version=`를 그대로 씁니다. 운영진만(회원 403), 준비 중과 진행 예정(확정 + 날짜가 오늘(KST)보다 뒤 + 기록된 결과 없음)만 삭제하고, 진행 중·종료·운영 이력(경기 취소·중도 귀가 제외·2라운드 이상 진행)이 있으면 409 `locked`(확정 때 1라운드 설정만으로는 막지 않음). 행 잠금 + version(오래된 version은 409 `conflict`), 이력·경기 선수·경기·참가자·청백전을 한 트랜잭션에서 지우고 회원·게스트·명단 점수는 남깁니다. 화면은 생성 페이지(만든 뒤)와 진행 예정 상세(운영진)의 머리글 더보기 메뉴 '청백전 삭제'(위험 톤) → 이름 있는 확인 창 → 목록 + 토스트. 같은 판정은 FE `clubDeleteBlock`(Mock)·`canDeleteClubMatch`(메뉴 표시). E2E `check-clubmatch-delete.mjs`(`PSQL_ARGS` 필요)
- 대진 생성(`POST /api/club-matches/{id}/games`, I3-b)은 서버가 FE `generateClubGames`와 같은 결과로 만듭니다(`backend/tests/golden/clubmatch_generate.json`, 다시 만들기: `UPDATE_GOLDEN=1 pnpm exec vitest run generate.golden`). 경기마다 `relaxations`로 같은 대진 반복(U7)·성별 완화의 사유를 알려 줍니다.
- 확정 이후(I3-c): 확정·결과 기록·수정·미기록 되돌리기(`winner: null`)·종료·선수 교체·중도 귀가 API. 교체하면 같은 대진 반복·성별 완화 사유를 다시 계산해 경기 행에 저장합니다(마이그레이션 0009).
- 게스트 삭제는 이름·급수·성별·점수를 지우는 비식별화입니다(마이그레이션 0006·0008, 이미 삭제된 게스트에도 소급). 지난 경기에는 '삭제된 게스트'로 남습니다.

## 개발용 도구(SMAPSH, 개발 빌드에서만)

- `/dev`: Mock 역할 전환(비로그인·승인 대기·거절·비활성·회원·운영진·슈퍼 관리자), 인트로 다시 보기, 백엔드 상태 확인 링크
- 어느 주소든 `?as=admin`처럼 붙이면 그 역할로 전환됩니다(예: `/ops?as=admin`). **Mock 모드에서만** 동작하며 api 모드에서는 무시됩니다(서버 권한과 무관).
- Mock 카카오 로그인: `/dev`에서 '새 카카오 계정(미가입)으로 바꾸기' → 로그인 화면의 '카카오로 시작하기' → 가입 정보 입력 → 승인 대기. '다음 카카오 로그인 실패시키기', 'Mock 데이터 초기화'도 있습니다. Mock 데이터는 브라우저 localStorage(`smapsh.mock.db.v1`)에 저장됩니다.
- 인트로는 최초 방문 1회만 재생합니다. 다시 보려면 `/?intro=replay`(개발 빌드에서만).

## Docker 없이 실행

```bash
docker compose up -d --wait db                       # DB만 컨테이너로
cd backend && uv run alembic upgrade head && uv run uvicorn app.main:app --reload
cd frontend && pnpm dev                              # 기본 실제 API. 가짜 데이터: VITE_DATA_SOURCE=mock pnpm dev
```

로컬 DB 테스트: `make migrate && make test-db`(Docker, compose 내부 DB만 사용). Docker 없이 임시 PostgreSQL(예: 포트 55433의 `smapsh_test`)이 있으면 `sh scripts/test-db-temp.sh`가 테스트 DB를 새로 만들고 마이그레이션한 뒤 `pytest -m db`를 실행합니다(`TEST_DATABASE_URL`로 대상 변경, 보호 규칙 동일. product-build 프로필의 `test-db` 단계도 이 스크립트). 직접 할 때는 임시 테스트 DB를 만들어 `DATABASE_URL=<테스트 DB> uv run alembic upgrade head` 후 `TEST_DATABASE_URL=<테스트 DB> uv run pytest -m db`.
**DB 테스트 보호**: `pytest -m db`는 `TEST_DATABASE_URL`만 쓰고(`backend/.env`의 `DATABASE_URL` 무시), 루프백·포트 5432 아님·이름 `*_test`/`*_e2e`(또는 compose 내부 `db`)가 아니거나 `smapsh`·Neon이면 테스트 실행 전에 중단합니다(연결하지 않음). 프런트 테스트는 스텁하지 않은 네트워크 요청을 막고 `frontend/.env` 대신 테스트 전용 값(`vite.config.ts`의 `test.env`)을 씁니다.

## 프로젝트 구조

```
.
├── backend/            FastAPI 앱 (app/), Alembic (alembic/), 테스트 (tests/)
├── frontend/           Vite + React 앱 (src/)
├── docker-compose.yml  db / backend / frontend
├── Makefile            개발 명령 통일
├── .github/workflows/  CI (lint, typecheck, test, build, migration)
├── CLAUDE.md           개발 규칙 및 기능 확장 규칙
└── README.md
```

## 에러 응답 형식

모든 Backend 에러는 다음 형식을 따르며, Frontend 공통 클라이언트는 이를 `ApiError`로 변환합니다.

```json
{ "error": { "code": "http_404", "message": "Not Found", "details": null } }
```

## 기능 추가

새 기능은 `backend/app/modules/<domain>/`와 `frontend/src/features/<domain>/`에 모듈 단위로 추가합니다.
자세한 절차는 [CLAUDE.md의 "기능 확장 규칙"](CLAUDE.md#기능-확장-규칙-ai-product-workflow-product-build-대상)을 참고하세요.

## CI

GitHub Actions(`.github/workflows/ci.yml`)가 push(main)·PR마다 실행합니다.

- Backend: Ruff, mypy, pytest, PostgreSQL 서비스에 `alembic upgrade head` + `alembic check`, DB 연동 테스트
- Frontend: ESLint, tsc, Vitest, Vite build
