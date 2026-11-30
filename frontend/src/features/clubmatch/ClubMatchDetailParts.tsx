import {
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Info,
  Layers,
  Medal,
  Swords,
  Trophy,
} from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";

import symbolUrl from "../../assets/brand/smapsh-symbol.svg";
import { PageHeader } from "../../components/PageHeader";
import { METHOD_LABEL, type ClubMethod } from "./api";
import { formatMatchDate, type DisplayStatus } from "./display";
import type { MemberGame, PublicClubMatch } from "./memberApi";
import { teamLabels } from "./teamStyle";
import { CLUBMATCH_LAUREL_URL, CLUBMATCH_SHUTTLE_URL } from "./ui/assets";
import {
  CmBadge,
  CmMemberGameCard,
  type StandingsData,
} from "./ui/DetailCards";

// SCR-112 통합 상세(/club-matches/:matchId)의 공통 부품 — 회원·운영진이 같은 머리글과 공개 영역을 씁니다(UX Spec r6 UXD-085).
// (CP-002 · B17 재작업) 스포츠 대시보드형 표현(02 SCR-112 CP-002, DD VD-054·055, 승인 Preview design-preview/src/screens/SCR-112.tsx MatchDashboard):
//   히어로(이름·방식·날짜·상태, AST-046) → 팀전 점수판(CMP-052 detail, AST-070) / 개인전 순위(CMP-042) → 진행 현황(운영진은 라운드 함께)
//   → (ST7·결과 수정) 안내 → 다음 경기 → 내 경기 → 전체 대진. 정보·문구·권한은 그대로이고 표현만 바뀝니다.
// 1–10 점수·팀 점수 합·실력차·다른 회원의 랭크·급수·라운드·코트 없음(AC-017·066·068, UXD-113). 내 이름 + '(나)', 팀은 글자 함께
const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Seoul",
  });

const STATUS: Record<
  DisplayStatus,
  { label: string; tone: "upcoming" | "live" | "ended" | "neutral" }
> = {
  pending: { label: "준비 중", tone: "neutral" },
  upcoming: { label: "진행 예정", tone: "upcoming" },
  live: { label: "진행 중", tone: "live" },
  ended: { label: "종료", tone: "ended" },
};

/** 머리글: (CP-002) 제목 '청백전 상세'. 이름·날짜·방식·상태는 히어로(ClubMatchHero)로 옮김. menu: 운영진·종료 전 더보기('청백전 삭제') */
export function ClubMatchDetailHeader({
  menu,
}: {
  match?: unknown;
  menu?: ReactNode;
}) {
  return (
    <PageHeader
      title="청백전 상세"
      leading="back"
      backTo="/club-matches"
      trailing={menu ?? "none"}
    />
  );
}

/** 히어로(VD-054 상세): 브랜드 줄 → 이름 + 방식 배지 → 날짜 → 상태 배지, 오른쪽 장식 셔틀콕(AST-046) */
export function ClubMatchHero({
  name,
  date,
  method,
  status,
}: {
  name: string;
  date: string;
  method: ClubMethod;
  status: DisplayStatus;
}) {
  return (
    <section className="md-hero" aria-labelledby="md-title" data-part="hero">
      <div className="md-hero-brand">
        <img src={symbolUrl} alt="" aria-hidden />
        SMAPSH 청백전
      </div>
      <h2 id="md-title" className="md-hero-title">
        {name}
      </h2>
      <p className="md-hero-date">
        <CalendarDays aria-hidden />
        {formatMatchDate(date)}
      </p>
      {/* 방식·상태 배지(기존 머리글 배지와 같은 글자 순서: 방식 → 상태) */}
      <div
        className="md-hero-status flex flex-wrap gap-2"
        data-testid="detail-badges"
      >
        <span
          className="md-pill"
          data-tone={method === "team" ? "team" : "individual"}
        >
          {METHOD_LABEL[method]}
        </span>
        <span className="md-pill" data-tone={STATUS[status].tone}>
          {STATUS[status].label}
        </span>
      </div>
      <img
        className="md-hero-shuttle"
        src={CLUBMATCH_SHUTTLE_URL}
        data-asset="AST-046"
        alt=""
        aria-hidden
        onError={(e) => (e.currentTarget.hidden = true)}
      />
    </section>
  );
}

/** 팀전 점수판(CMP-052 size=detail, VD-054·055). 진행 중 region '팀 승수', 종료 region '최종 결과'(승리 팀 강조) */
export function CmTeamBoard({
  blue,
  white,
  unrecorded,
  phase,
  size,
}: {
  blue: number;
  white: number;
  unrecorded: number;
  phase: "upcoming" | "live" | "ended";
  size?: { blue: number; white: number };
}) {
  const ended = phase === "ended";
  const winner = blue === white ? "draw" : blue > white ? "blue" : "white";
  const total = blue + white + unrecorded;
  return (
    <section
      className="md-card"
      aria-label={ended ? "최종 결과" : "팀 승수"}
      data-cmp="CMP-052"
      data-size="detail"
      data-testid="scoreboard"
    >
      <span className="sr-only">
        청 {blue} : 백 {white}
      </span>
      <div className="md-board" aria-hidden>
        <span
          className="md-board-laurel"
          data-side="l"
          data-asset="AST-070"
          data-win={ended && winner === "blue" ? "" : undefined}
        />
        <div
          className="md-team"
          data-team="blue"
          data-dim={ended && winner === "white" ? "" : undefined}
        >
          {ended && winner === "blue" && <Trophy className="md-team-crown" />}
          <span className="md-team-name">청팀</span>
          <span className="md-team-num">{blue}</span>
          {size && <span className="md-team-sub">{size.blue}명</span>}
        </div>
        <div className="md-vs">
          <Swords />
          VS
        </div>
        <div
          className="md-team"
          data-team="white"
          data-dim={ended && winner === "blue" ? "" : undefined}
        >
          {ended && winner === "white" && <Trophy className="md-team-crown" />}
          <span className="md-team-name">백팀</span>
          <span className="md-team-num">{white}</span>
          {size && <span className="md-team-sub">{size.white}명</span>}
        </div>
        <span
          className="md-board-laurel"
          data-side="r"
          data-asset="AST-070"
          data-win={ended && winner === "white" ? "" : undefined}
        />
      </div>
      {ended ? (
        <p
          className="md-result-line"
          data-team={winner}
          data-testid="final-card"
        >
          <Trophy aria-hidden />
          {winner === "draw"
            ? `무승부 (${blue} : ${white})`
            : `${winner === "blue" ? "청팀" : "백팀"} 승리 (청 ${blue} : 백 ${white})`}
        </p>
      ) : (
        <p className="md-board-foot">
          {phase === "upcoming" ? (
            <>
              경기 전 · 총 <b>{total}경기</b>
            </>
          ) : (
            <>
              미기록 <b>{unrecorded}경기</b>
            </>
          )}
        </p>
      )}
    </section>
  );
}

/** 개인전 순위(CMP-042, VD-055): 상위 3명(공동 순위), 1위 강조, 내 행 강조, '전체 순위' 펼치기. final이면 region '최종 순위' */
export function CmRankingBoard({
  view,
  final = false,
  upcoming = false,
}: {
  view: StandingsData;
  final?: boolean;
  upcoming?: boolean;
}) {
  const [all, setAll] = useState(false);
  const rows = all ? view.standings : view.standings.filter((r) => r.rank <= 3);
  return (
    <section
      className="md-card md-rank"
      aria-label={final ? "최종 순위" : "순위"}
      data-cmp="CMP-042"
      data-testid="ranking"
    >
      <h3 className="md-sec-h" style={{ padding: "var(--space-2) 0 0" }}>
        {final ? "최종 순위" : "순위"}
        <small>
          {upcoming ? "경기 전" : final ? "" : `미기록 ${view.unrecorded}경기`}
        </small>
      </h3>
      {upcoming ? (
        <p className="md-empty" style={{ marginTop: "var(--space-2)" }}>
          결과가 기록되면 순위가 나옵니다
        </p>
      ) : (
        <>
          <ol className="md-rank-list" style={{ marginTop: "var(--space-2)" }}>
            {rows.map((r) => (
              <li
                key={r.key}
                className="md-rank-row"
                data-top={r.rank === 1 ? "1" : undefined}
                data-me={r.me ? "true" : undefined}
              >
                <span className="md-rank-no">
                  {r.rank === 1 && <Medal aria-hidden />}
                  {r.tied ? `공동 ${r.rank}위` : `${r.rank}위`}
                </span>
                <span className="md-rank-name">
                  {r.name}
                  {r.me && <small>(나)</small>}
                  {r.guest && <small>(게스트)</small>}
                </span>
                <span className="md-rank-val">
                  <b>{r.wins}승</b> · {r.games}경기
                </span>
              </li>
            ))}
          </ol>
          {view.standings.length > rows.length || all ? (
            <button
              type="button"
              className="md-more"
              aria-expanded={all}
              onClick={() => setAll((x) => !x)}
            >
              {all ? "접기" : "전체 순위"}
              {all ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

/** 진행 현황 줄: 경기 진행 a/b(막대). 운영진은 라운드 c/L 함께(회원에게 라운드는 보이지 않음, UXD-113) */
export function MatchProgress({
  recorded,
  total,
  rounds,
}: {
  recorded: number;
  total: number;
  rounds?: { current: number; last: number } | null;
}) {
  const pct = total ? Math.round((recorded / total) * 100) : 0;
  return (
    <section
      className="md-card md-stats"
      data-one={rounds ? undefined : ""}
      aria-label="진행 현황"
      data-testid="progress-strip"
    >
      {rounds && (
        <span className="md-stat">
          <Layers aria-hidden />
          라운드{" "}
          <b>
            {Math.min(rounds.current, rounds.last)} / {rounds.last}
          </b>
        </span>
      )}
      <span className="md-prog">
        경기 진행
        <span
          className="md-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={recorded}
          aria-label={`기록 ${recorded} / ${total}경기`}
        >
          <i style={{ width: `${pct}%` }} />
        </span>
        <b>
          {recorded}/{total}
        </b>
      </span>
    </section>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="md-note" role="status" data-cmp-variant="CMP-023">
      <Info aria-hidden />
      <span>{children}</span>
    </div>
  );
}

// (B17, AC-162·UXD-113) 취소된 경기는 '다음 경기'에서 빠지고, 내 경기 목록에서는 끝에 '취소'로 남음
function myGames(games: MemberGame[]) {
  const mine = games.filter((g) => g.mySide !== null);
  const pending = mine.filter((g) => !g.winner && !g.cancelled);
  const done = mine.filter((g) => g.winner && !g.cancelled);
  const cancelled = mine.filter((g) => g.cancelled);
  return {
    next: pending[0] ?? null,
    rest: [...pending.slice(1), ...done, ...cancelled],
  };
}

// 이름 · 이름. 내 이름은 따로 굵게 + '(나)'(나 = 따로 된 글자), 게스트는 '(게스트)' — 기존 회원 카드와 같은 글자 구조
const names = (ps: MemberGame["team1"]) =>
  ps.map((p, i) => (
    <span key={p.key}>
      {i > 0 && " · "}
      <span className={p.me ? "me font-bold" : undefined}>{p.name}</span>
      {p.me && (
        <span className="me">
          (<span>나</span>)
        </span>
      )}
      {p.guest && (
        <span className="text-caption font-normal text-ink-muted">
          (게스트)
        </span>
      )}
    </span>
  ));

/** 다음 경기(VS 구도). region 이름 '다음 경기' */
function NextGame({ g, method }: { g: MemberGame; method: ClubMethod }) {
  const labels = teamLabels(method);
  return (
    <section className="md-next" aria-label="다음 경기" data-testid="next-game">
      <article
        data-cmp="CMP-041"
        data-audience="member"
        data-game={g.no}
        data-mine="true"
        data-recorded="false"
        aria-label={`${g.no}경기 · 내 경기`}
      >
        <div className="md-next-top">
          <span className="md-next-tag" aria-hidden>
            다음 경기
          </span>
          <h3 className="md-next-meta m-0">
            {g.no}번째 경기<span> · {labels[(g.mySide as 1 | 2) - 1]}</span>
          </h3>
        </div>
        <div className="md-match">
          <span className="md-side">
            <span
              className="md-side-label"
              data-team={method === "team" ? "blue" : undefined}
            >
              {labels[0]}
            </span>
            <span className="md-side-names">{names(g.team1)}</span>
          </span>
          <span className="md-vs-chip">VS</span>
          <span className="md-side" data-align="end">
            <span
              className="md-side-label"
              data-team={method === "team" ? "white" : undefined}
            >
              {labels[1]}
            </span>
            <span className="md-side-names">{names(g.team2)}</span>
          </span>
        </div>
        {g.changed && (
          <div className="px-3 pb-3">
            <CmBadge tone="warning">변경됨</CmBadge>
          </div>
        )}
      </article>
    </section>
  );
}

/** 내 경기 한 줄(번호 · 내 팀·파트너 · 상대 · 승/패/결과 전/취소). 경기 article 이름·data 속성은 기존 카드와 같음 */
function MyGameRow({ g, method }: { g: MemberGame; method: ClubMethod }) {
  const labels = teamLabels(method);
  const side = g.mySide as 1 | 2;
  const mineT = side === 1 ? g.team1 : g.team2;
  const opp = side === 1 ? g.team2 : g.team1;
  const partner = mineT.find((p) => !p.me);
  const out = g.cancelled
    ? "cancel"
    : !g.winner
      ? "wait"
      : g.winner === side
        ? "win"
        : "lose";
  const outText = { win: "승", lose: "패", wait: "결과 전", cancel: "취소" }[
    out
  ];
  return (
    <li>
      <article
        className="md-mine-row"
        data-cmp="CMP-041"
        data-audience="member"
        data-game={g.no}
        data-mine="true"
        data-recorded={g.winner ? "true" : "false"}
        data-cancelled={g.cancelled || undefined}
        aria-label={`${g.no}경기 · 내 경기${g.cancelled ? " · 취소됨" : g.winner ? ` · ${outText}` : ""}`}
      >
        <span className="md-mine-no">{g.no}</span>
        <span className="md-mine-body">
          {labels[side - 1]}
          {partner
            ? ` · 파트너 ${partner.name}${partner.guest ? "(게스트)" : ""}`
            : ""}
          <b>vs {names(opp)}</b>
          {(g.changed || g.resultChanged) && (
            <span className="mt-1 flex gap-1">
              {g.changed && !g.cancelled && (
                <CmBadge tone="warning">변경됨</CmBadge>
              )}
              {g.resultChanged && <CmBadge tone="info">결과 수정됨</CmBadge>}
            </span>
          )}
        </span>
        <span className="md-out" data-out={out}>
          {outText}
        </span>
      </article>
    </li>
  );
}

/** 공개 영역(회원 전체, 운영진은 확정 후 운영 기능 영역 위). rounds: 운영진에게만 넘기는 진행 라운드(회원 화면은 라운드를 보이지 않음) */
export function ClubMatchPublicArea({
  m,
  rounds = null,
}: {
  m: PublicClubMatch;
  rounds?: { current: number; last: number } | null;
}) {
  const [allOpen, setAllOpen] = useState(false);
  const finished = m.status === "finished";
  const phase = finished
    ? "ended"
    : m.displayStatus === "upcoming"
      ? "upcoming"
      : "live";
  const { next, rest } = myGames(m.games);
  const shownNext = finished ? null : next;
  const restGames =
    finished && next
      ? [next, ...rest].sort(
          (a, b) => Number(!!a.winner) - Number(!!b.winner) || a.no - b.no,
        )
      : rest;
  const playable = m.games.filter((g) => !g.cancelled);
  const recorded = playable.filter((g) => g.winner).length;
  // 팀 인원: 확정 대진에 나온 사람(팀전은 team1 = 청, team2 = 백)
  const size =
    m.method === "team"
      ? {
          blue: new Set(m.games.flatMap((g) => g.team1.map((p) => p.key))).size,
          white: new Set(m.games.flatMap((g) => g.team2.map((p) => p.key)))
            .size,
        }
      : undefined;
  return (
    <div className="md" data-testid="public-area">
      <ClubMatchHero
        name={m.name}
        date={m.date}
        method={m.method}
        status={m.displayStatus}
      />
      {m.method === "team" ? (
        <CmTeamBoard
          blue={m.team.blue}
          white={m.team.white}
          unrecorded={m.unrecorded}
          phase={phase}
          size={size}
        />
      ) : (
        <CmRankingBoard
          view={m}
          final={finished}
          upcoming={phase === "upcoming"}
        />
      )}
      {!finished && (
        <MatchProgress
          recorded={recorded}
          total={playable.length}
          rounds={rounds}
        />
      )}
      {m.modifiedAt && (
        <Notice>대진이 수정되었습니다({hhmm(m.modifiedAt)})</Notice>
      )}
      {m.resultModifiedAt && (
        <Notice>경기 결과가 수정되었습니다({hhmm(m.resultModifiedAt)})</Notice>
      )}

      {shownNext && <NextGame g={shownNext} method={m.method} />}

      <section className="md-sec" aria-labelledby="md-mine-h">
        <h3 id="md-mine-h" className="md-sec-h">
          내 경기
          {m.participating && (
            <small>{m.games.filter((g) => g.mySide !== null).length}경기</small>
          )}
        </h3>
        {!m.participating ? (
          <p
            data-cmp-variant="CMP-027"
            data-variant="empty"
            className="md-empty"
          >
            이번 청백전에는 참가하지 않았어요
          </p>
        ) : restGames.length === 0 ? (
          <p className="md-empty">다른 내 경기는 없습니다</p>
        ) : (
          <ul className="md-mine">
            {restGames.map((g) => (
              <MyGameRow key={g.no} g={g} method={m.method} />
            ))}
          </ul>
        )}
      </section>

      <section className="md-sec">
        <button
          type="button"
          className="md-fold"
          aria-expanded={allOpen}
          aria-controls="all-games"
          onClick={() => setAllOpen((x) => !x)}
        >
          전체 대진
          <span>
            {m.games.length}경기{" "}
            {allOpen ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
          </span>
        </button>
        {allOpen && (
          <div id="all-games" className="flex flex-col gap-3 pt-1">
            {m.games.map((g) => (
              <CmMemberGameCard key={g.no} game={g} method={m.method} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
