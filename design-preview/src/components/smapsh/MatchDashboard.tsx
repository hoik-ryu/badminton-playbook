import {
  AlertTriangle,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsRight,
  Flag,
  Info,
  Layers,
  Lock,
  Medal,
  Swords,
  Trophy,
  Undo2,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import "../../match-dashboard.css";
import { AppNav } from "./AppNav";
import { ActionBar, Screen, ScrollSafeArea } from "./Layout";
import { PageHeader } from "./PageHeader";
import { Toast } from "./Rounds";
import { Dialog } from "./Setup";
import {
  byRound,
  courtOf,
  filled,
  gap,
  noOf,
  roundDataset,
  roundsOf,
  type Dataset,
  type EGame,
} from "../../mock/editor";
import { person, sum } from "../../mock/setup";
import { leaveScenario } from "./RoundLive";
import { LeaveSheet } from "../../screens/SCR-226";

// SCR-112 청백전 상세 — 스포츠 대시보드형(CP-002 · CR-002, UX Spec 02 SCR-112, DD VD-054·055·079·080·083·084·086)
// 정보·기능은 그대로 두고 표현만 바꿉니다: 히어로(이름·방식·날짜·상태) → 팀전 스코어보드 / 개인전 순위 → 진행 현황 → (회원) 다음 경기·내 경기·전체 대진 → (운영진) 운영 영역
// - 색은 tokens.css 의미 토큰만(새 토큰 없음). 이미지: 셔틀콕 AST-046, 월계수 AST-070, 브랜드 심볼(public/brand)
// - 회원에게는 1–10 점수·팀 합·실력차·라운드·코트를 보여 주지 않습니다(AC-066, UXD-113). 장소·시각·탭은 기획에 없어 두지 않습니다
// - 진행 예정은 결과 기록 잠금 + 날짜 안내(C-20 r16), 삭제는 종료 전 운영진 머리글 더보기(C-32 r16), 종료 버튼은 사유 문구 없이 비활성(AC-161 r16)
// 보기 ID: SCR-112-ST15(진행 예정·회원) · ST15-ADMIN(진행 예정·운영진) · ST25(진행 예정·운영진 삭제 확인) · ST1(진행 중·회원) · ST3(참가 안 함) · ST7(대진 수정됨)
//   ST16–ST23(진행 중·운영진 라운드 진행) · ST22-MEMBER(회원 취소 경기) · ST8(종료·회원) · ST14(종료·운영진). 끝에 '-IND'면 개인전

const BASE = import.meta.env.BASE_URL;
const NAME = "12월 둘째 주 청백전";
const DATE = { md: "12월 13일 (토)" };
const ME = "p03";

type Phase = "upcoming" | "live" | "ended";
type View = {
  st: string;
  ind: boolean;
  role: "admin" | "member";
  phase: Phase;
  round: string | null;
  fresh: boolean;
  notJoined: boolean;
  modified: boolean;
  memberCancel: boolean;
  askDelete: boolean;
};

export const isDashboardState = (st: string) =>
  /^SCR-112-ST(1|3|7|8|14|15|16|17|18|19|20|21|22|23|25)(-|$)/.test(st);

function viewOf(stateId: string): View {
  const ind = stateId.includes("-IND");
  const st = stateId.replace(/-IND/, "");
  const base = st.replace(/-(ADMIN|NEW|MEMBER)$/, "");
  const roundSt =
    /^SCR-112-ST(1[6-9]|2[0-3])$/.test(base) && !st.endsWith("-MEMBER")
      ? base
      : null;
  const phase: Phase =
    base === "SCR-112-ST15" || base === "SCR-112-ST25"
      ? "upcoming"
      : base === "SCR-112-ST8" || base === "SCR-112-ST14"
        ? "ended"
        : "live";
  const role =
    roundSt ||
    base === "SCR-112-ST14" ||
    base === "SCR-112-ST25" ||
    st.endsWith("-ADMIN")
      ? "admin"
      : "member";
  return {
    st: stateId,
    ind,
    role,
    phase,
    round: roundSt,
    fresh: st.endsWith("-NEW"),
    notJoined: base === "SCR-112-ST3",
    modified: base === "SCR-112-ST7",
    memberCancel: st.endsWith("-MEMBER"),
    askDelete: base === "SCR-112-ST25",
  };
}

type Live = { games: EGame[]; current: number; left: string[] };

/** 결과 재현: 지난 라운드는 모두 기록, 진행 라운드는 앞 doneNow경기만 기록. 팀전은 청팀이 조금 앞서게(우승 강조 확인용) */
const outcome = (g: EGame) => (g.key % 3 === 0 ? 1 : 0) as 0 | 1;
function liveData(ds: Dataset, current: number, doneNow: number): Live {
  const games = ds.games.map((g) => {
    if ((g.round ?? 0) < current) return { ...g, result: outcome(g) };
    if (g.round === current) {
      const idx = ds.games.filter((x) => x.round === current).indexOf(g);
      return { ...g, result: idx < doneNow ? outcome(g) : null };
    }
    return { ...g, result: null };
  });
  return { games, current, left: [] };
}

function initial(v: View, ds: Dataset): Live {
  const last = Math.max(...ds.games.map((g) => g.round ?? 1));
  if (v.phase === "upcoming") return liveData(ds, 1, 0);
  if (v.phase === "ended") return liveData(ds, last + 1, 0);
  if (v.fresh) return liveData(ds, 1, 0);
  switch (v.round) {
    case "SCR-112-ST17":
      return liveData(ds, 2, 4);
    case "SCR-112-ST18":
      return liveData(ds, 2, 2);
    case "SCR-112-ST19":
      return liveData(ds, 3, 0);
    case "SCR-112-ST22":
      return leaveScenario(ds);
    case "SCR-112-ST23":
      return liveData(ds, last, 2);
    default:
      return liveData(ds, 2, 3);
  }
}

type Standing = { id: string; wins: number; games: number; rank: number };
function standings(games: EGame[], ids: string[]): Standing[] {
  const rows = ids.map((id) => {
    const mine = games.filter((g) => !g.cancelled && filled(g).includes(id));
    const wins = mine.filter(
      (g) => g.result != null && (g.result === 0 ? g.t1 : g.t2).includes(id),
    ).length;
    return { id, wins, games: mine.length, rank: 0 };
  });
  rows.sort(
    (a, b) =>
      b.wins - a.wins ||
      person(a.id).name.localeCompare(person(b.id).name, "ko"),
  );
  rows.forEach(
    (r, i) =>
      (r.rank =
        i > 0 && rows[i - 1].wins === r.wins ? rows[i - 1].rank : i + 1),
  );
  return rows;
}

export function MatchDashboard({ stateId }: { stateId: string }) {
  const v = useMemo(() => viewOf(stateId), [stateId]);
  const ds = useMemo(
    () => roundDataset(v.ind ? "individual" : "team", 4),
    [v.ind],
  );
  const last = Math.max(...ds.games.map((g) => g.round ?? 1));
  const [live, setLive] = useState<Live>(() => {
    const l = initial(v, ds);
    // 회원 취소 재현(ST22-MEMBER): 내 경기 중 결과 없는 첫 경기가 중도 귀가로 취소
    if (v.memberCancel) {
      const g = l.games.find((x) => filled(x).includes(ME) && x.result == null);
      return {
        ...l,
        games: l.games.map((x) => (x === g ? { ...x, cancelled: true } : x)),
      };
    }
    return l;
  });
  const [folded, setFolded] = useState<Set<number>>(
    () =>
      new Set(
        Array.from(
          { length: Math.max(0, live.current - 1) },
          (_, i) => i + 1,
        ).filter((r) => !(v.round === "SCR-112-ST21" && r === 1)),
      ),
  );
  const [toast, setToast] = useState<string | null>(
    v.fresh ? "1라운드를 시작했습니다" : null,
  );
  const [ask, setAsk] = useState<
    null | "undo" | "delete" | "finish" | { change: number; side: 0 | 1 }
  >(v.round === "SCR-112-ST19" ? "undo" : v.askDelete ? "delete" : null);
  const [notice, setNotice] = useState<string | null>(
    v.round === "SCR-112-ST20"
      ? "아직 시작하지 않은 라운드입니다"
      : v.round === "SCR-112-ST21"
        ? "지난 라운드의 결과는 미기록으로 되돌릴 수 없습니다"
        : null,
  );
  const [leave, setLeave] = useState(false);
  const [allOpen, setAllOpen] = useState(false);
  const [rankOpen, setRankOpen] = useState(false);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  const { games, current } = live;
  const admin = v.role === "admin";
  const me = v.notJoined ? null : ME;
  const playable = games.filter((g) => !g.cancelled);
  const recorded = playable.filter((g) => g.result != null).length;
  const wins = {
    blue: playable.filter((g) => g.result === 0).length,
    white: playable.filter((g) => g.result === 1).length,
  };
  const table = standings(games, ds.ids);
  const curGames = games.filter((g) => g.round === current);
  const processed = curGames.filter(
    (g) => g.cancelled || g.result != null,
  ).length;
  const canUndo =
    v.phase === "live" &&
    current >= 2 &&
    curGames.every((g) => g.result == null && !g.cancelled);
  const canFinish =
    v.phase === "live" &&
    current >= last &&
    games.every((g) => g.cancelled || g.result != null);
  const teamOf = (id: string) => (ds.teams ? ds.teams[id] : null);
  const sideLabel = (s: 0 | 1) =>
    v.ind ? (s === 0 ? "1팀" : "2팀") : s === 0 ? "청팀" : "백팀";
  const short = (s: 0 | 1) =>
    v.ind ? (s === 0 ? "1팀" : "2팀") : s === 0 ? "청" : "백";
  const name = (id: string) => person(id).name;

  const setResult = (key: number, r: 0 | 1 | null) =>
    setLive((l) => ({
      ...l,
      games: l.games.map((g) => (g.key === key ? { ...g, result: r } : g)),
    }));
  const nextRound = () => {
    setLive((l) => ({ ...l, current: l.current + 1 }));
    setFolded((f) => new Set([...f, current]));
    setToast(`${current + 1}라운드를 시작했습니다`);
  };

  // ── 히어로 ──
  const statusPill =
    v.phase === "upcoming" ? (
      <span className="md-pill" data-tone="upcoming">
        진행 예정
      </span>
    ) : v.phase === "live" ? (
      <span className="md-pill" data-tone="live">
        진행 중
      </span>
    ) : (
      <span className="md-pill" data-tone="ended">
        종료
      </span>
    );
  const hero = (
    <section
      className="md-hero"
      aria-labelledby="md-title"
      data-cmp="CMP-042"
      data-part="hero"
    >
      <div className="md-hero-brand">
        <img src={`${BASE}brand/smapsh-symbol.svg`} alt="" aria-hidden />
        SMAPSH 청백전
      </div>
      <h2 id="md-title" className="md-hero-title">
        {NAME}
        <span
          className="md-pill md-pill-sm"
          data-tone={v.ind ? "individual" : "team"}
        >
          {v.ind ? "개인전" : "팀전"}
        </span>
      </h2>
      <p className="md-hero-date">
        <CalendarDays aria-hidden />
        {DATE.md}
      </p>
      <div className="md-hero-status">{statusPill}</div>
      <img
        className="md-hero-shuttle"
        src={`${BASE}assets/AST-046.png`}
        data-asset="AST-046"
        alt=""
        aria-hidden
      />
    </section>
  );

  // ── 팀전 스코어보드 / 개인전 순위 ──
  const winner =
    wins.blue === wins.white
      ? "draw"
      : wins.blue > wins.white
        ? "blue"
        : "white";
  const board = !v.ind && (
    <section
      className="md-card"
      aria-label={v.phase === "ended" ? "최종 결과" : "팀 승수"}
      data-cmp="CMP-052"
      data-size="detail"
      data-testid="scoreboard"
      style={
        { "--md-laurel": `url(${BASE}assets/AST-070.png)` } as CSSProperties
      }
    >
      <div className="md-board">
        <span
          className="md-board-laurel"
          data-side="l"
          data-asset="AST-070"
          data-win={v.phase === "ended" && winner === "blue" ? "" : undefined}
          aria-hidden
        />
        <div
          className="md-team"
          data-team="blue"
          data-dim={v.phase === "ended" && winner === "white" ? "" : undefined}
        >
          {v.phase === "ended" && winner === "blue" && (
            <Trophy className="md-team-crown" aria-hidden />
          )}
          <span className="md-team-name">청팀</span>
          <span className="md-team-num">{wins.blue}</span>
          <span className="md-team-sub">
            {ds.ids.filter((id) => teamOf(id) === "blue").length}명
          </span>
        </div>
        <div className="md-vs" aria-hidden>
          <Swords />
          VS
        </div>
        <div
          className="md-team"
          data-team="white"
          data-dim={v.phase === "ended" && winner === "blue" ? "" : undefined}
        >
          {v.phase === "ended" && winner === "white" && (
            <Trophy className="md-team-crown" aria-hidden />
          )}
          <span className="md-team-name">백팀</span>
          <span className="md-team-num">{wins.white}</span>
          <span className="md-team-sub">
            {ds.ids.filter((id) => teamOf(id) === "white").length}명
          </span>
        </div>
        <span
          className="md-board-laurel"
          data-side="r"
          data-asset="AST-070"
          data-win={v.phase === "ended" && winner === "white" ? "" : undefined}
          aria-hidden
        />
      </div>
      {v.phase === "ended" ? (
        <p
          className="md-result-line"
          data-team={winner}
          data-testid="final-card"
        >
          <Trophy aria-hidden />
          {winner === "draw"
            ? `무승부 (${wins.blue} : ${wins.white})`
            : `${winner === "blue" ? "청팀" : "백팀"} 승리 (청 ${wins.blue} : 백 ${wins.white})`}
        </p>
      ) : (
        <p className="md-board-foot">
          {v.phase === "upcoming" ? (
            <>
              경기 전 · 총 <b>{playable.length}경기</b>
            </>
          ) : (
            <>
              미기록 <b>{playable.length - recorded}경기</b>
            </>
          )}
        </p>
      )}
    </section>
  );
  const topN = rankOpen ? table : table.slice(0, 3);
  const ranking = v.ind && (
    <section
      className="md-card md-rank"
      aria-labelledby="md-rank-h"
      data-cmp="CMP-042"
      data-testid="ranking"
    >
      <h3
        id="md-rank-h"
        className="md-sec-h"
        style={{ padding: "var(--space-2) 0 0" }}
      >
        {v.phase === "ended" ? "최종 순위" : "순위"}
        <small>
          {v.phase === "upcoming"
            ? "경기 전"
            : v.phase === "live"
              ? `미기록 ${playable.length - recorded}경기`
              : `${playable.length}경기`}
        </small>
      </h3>
      {v.phase === "upcoming" ? (
        <p className="md-empty" style={{ marginTop: "var(--space-2)" }}>
          결과가 기록되면 순위가 나옵니다
        </p>
      ) : (
        <>
          <ol className="md-rank-list" style={{ marginTop: "var(--space-2)" }}>
            {topN.map((r) => (
              <li
                key={r.id}
                className="md-rank-row"
                data-top={r.rank === 1 ? "1" : undefined}
                data-me={r.id === me ? "" : undefined}
              >
                <span className="md-rank-no">
                  {r.rank === 1 && <Medal aria-hidden />}
                  {table.filter((x) => x.rank === r.rank).length > 1
                    ? `공동 ${r.rank}위`
                    : `${r.rank}위`}
                </span>
                <span className="md-rank-name">
                  {name(r.id)}
                  {r.id === me && <small>(나)</small>}
                  {person(r.id).guest && <small>게스트</small>}
                </span>
                <span className="md-rank-val">
                  <b>{r.wins}승</b> · {r.games}경기
                </span>
              </li>
            ))}
          </ol>
          <button
            type="button"
            className="md-more"
            aria-expanded={rankOpen}
            onClick={() => setRankOpen((o) => !o)}
          >
            {rankOpen ? "접기" : "전체 순위"}
            {rankOpen ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
          </button>
        </>
      )}
    </section>
  );

  // ── 진행 현황(라운드는 운영진만) ──
  const pct = playable.length
    ? Math.round((recorded / playable.length) * 100)
    : 0;
  const stats = v.phase !== "ended" && (
    <section
      className="md-card md-stats"
      data-one={!admin || v.phase === "upcoming" ? "" : undefined}
      aria-label="진행 현황"
      data-testid="progress-strip"
    >
      {admin && v.phase === "live" && (
        <span className="md-stat">
          <Layers aria-hidden />
          라운드{" "}
          <b>
            {Math.min(current, last)} / {last}
          </b>
        </span>
      )}
      <span className="md-prog">
        경기 진행
        <span
          className="md-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={playable.length}
          aria-valuenow={recorded}
          aria-label={`기록 ${recorded} / ${playable.length}경기`}
        >
          <i style={{ width: `${pct}%` }} />
        </span>
        <b>
          {recorded}/{playable.length}
        </b>
      </span>
    </section>
  );

  // ── 회원(공개) 영역: 다음 경기·내 경기·전체 대진 ──
  const mine = me ? byNo(games).filter((g) => filled(g).includes(me)) : [];
  const next =
    v.phase !== "ended"
      ? mine.find((g) => !g.cancelled && g.result == null)
      : undefined;
  const sideOf = (g: EGame, id: string): 0 | 1 =>
    (g.t1 as string[]).includes(id) ? 0 : 1;
  const names = (ids: string[]) =>
    ids.map((id, i) => (
      <span key={id}>
        {i > 0 && " · "}
        <span className={id === me ? "me" : undefined}>
          {name(id)}
          {id === me ? "(나)" : ""}
        </span>
      </span>
    ));
  const no = (g: EGame) => noOf(games, g);
  const outOf = (g: EGame, id: string) =>
    g.cancelled
      ? "cancel"
      : g.result == null
        ? "wait"
        : g.result === sideOf(g, id)
          ? "win"
          : "lose";
  const outText = {
    win: "승",
    lose: "패",
    wait: "결과 전",
    cancel: "취소",
  } as const;
  const publicArea = (
    <>
      {v.modified && (
        <div className="md-note" role="status" data-cmp="CMP-023">
          <Info aria-hidden />
          <span>대진이 수정되었습니다(19:42)</span>
        </div>
      )}
      {v.phase === "ended" && (
        <div className="md-note" role="status" data-cmp="CMP-023">
          <Info aria-hidden />
          <span>경기 결과가 수정되었습니다(21:05)</span>
        </div>
      )}
      {next && me && (
        <section
          className="md-next"
          aria-labelledby="md-next-h"
          data-testid="next-game"
        >
          <div className="md-next-top">
            <span id="md-next-h" className="md-next-tag">
              다음 경기
            </span>
            <span className="md-next-meta">
              {no(next)}번째 경기 · {sideLabel(sideOf(next, me))}
            </span>
          </div>
          <div className="md-match">
            <span className="md-side">
              <span
                className="md-side-label"
                data-team={v.ind ? undefined : "blue"}
              >
                {sideLabel(0)}
              </span>
              <span className="md-side-names">
                {names(next.t1 as string[])}
              </span>
            </span>
            <span className="md-vs-chip">VS</span>
            <span className="md-side" data-align="end">
              <span
                className="md-side-label"
                data-team={v.ind ? undefined : "white"}
              >
                {sideLabel(1)}
              </span>
              <span className="md-side-names">
                {names(next.t2 as string[])}
              </span>
            </span>
          </div>
        </section>
      )}
      <section className="md-sec" aria-labelledby="md-mine-h">
        <h3 id="md-mine-h" className="md-sec-h">
          내 경기{me && <small>{mine.length}경기</small>}
        </h3>
        {!me ? (
          <p className="md-empty" data-cmp="CMP-027">
            이번 청백전에는 참가하지 않았어요
          </p>
        ) : (
          <ul className="md-mine">
            {mine
              .filter((g) => g !== next)
              .map((g) => {
                const s = sideOf(g, me);
                const partner = ((s === 0 ? g.t1 : g.t2) as string[]).find(
                  (x) => x !== me,
                )!;
                const opp = (s === 0 ? g.t2 : g.t1) as string[];
                const o = outOf(g, me);
                return (
                  <li
                    key={g.key}
                    className="md-mine-row"
                    data-cancelled={g.cancelled ? "" : undefined}
                    aria-label={`${no(g)}번째 경기${g.cancelled ? ", 취소" : ""}`}
                  >
                    <span className="md-mine-no">{no(g)}</span>
                    <span className="md-mine-body">
                      {sideLabel(s)} · 파트너 {name(partner)}
                      <b>vs {opp.map(name).join(" · ")}</b>
                    </span>
                    <span className="md-out" data-out={o}>
                      {outText[o]}
                    </span>
                  </li>
                );
              })}
          </ul>
        )}
      </section>
      <section className="md-sec">
        <button
          type="button"
          className="md-fold"
          aria-expanded={allOpen}
          onClick={() => setAllOpen((o) => !o)}
        >
          전체 대진
          <span>
            {playable.length + games.filter((g) => g.cancelled).length}경기{" "}
            {allOpen ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
          </span>
        </button>
        {allOpen && (
          <ul className="md-mine">
            {byNo(games).map((g) => (
              <li
                key={g.key}
                className="md-mine-row"
                data-cancelled={g.cancelled ? "" : undefined}
              >
                <span className="md-mine-no">{no(g)}</span>
                <span className="md-mine-body">
                  <b>
                    {names(g.t1 as string[])} vs {names(g.t2 as string[])}
                  </b>
                </span>
                <span
                  className="md-out"
                  data-out={
                    g.cancelled ? "cancel" : g.result == null ? "wait" : "win"
                  }
                >
                  {g.cancelled
                    ? "취소"
                    : g.result == null
                      ? "결과 전"
                      : `${short(g.result)} 승`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );

  // ── 운영 영역 ──
  const line = (g: EGame, s: 0 | 1, locked: boolean) => {
    const ids = (s === 0 ? g.t1 : g.t2) as string[];
    const won = g.result === s;
    const team = v.ind ? (s === 0 ? "p1" : "p2") : s === 0 ? "blue" : "white";
    return (
      <div className="md-line" data-team={team} data-won={won ? "" : undefined}>
        <span className="md-line-tag">{short(s)}</span>
        <span className="md-names">
          {ids.map((id) => (
            <button
              key={id}
              type="button"
              aria-label={
                g.cancelled || g.result != null
                  ? undefined
                  : `${no(g)}경기 ${name(id)} 교체`
              }
              disabled={g.cancelled || g.result != null}
            >
              {name(id)}
              <small>
                {person(id).gender}
                {person(id).score ?? "-"}
                {live.left.includes(id) ? " · 귀가" : ""}
              </small>
            </button>
          ))}
          <span className="md-sum">={sum(ids)}</span>
        </span>
        {g.cancelled ? null : locked ? (
          s === 0 ? (
            <span
              className="md-lock"
              aria-label="시작 전, 결과를 기록할 수 없음"
            >
              <Lock aria-hidden />
              시작 전
            </span>
          ) : (
            <span />
          )
        ) : (
          <button
            type="button"
            className="md-win-btn"
            aria-pressed={won}
            aria-label={`${no(g)}경기 ${short(s)} 승`}
            onClick={() =>
              g.result == null
                ? setResult(g.key, s)
                : !won && setAsk({ change: g.key, side: s })
            }
          >
            {won && <Check aria-hidden />}
            {short(s)} 승
          </button>
        )}
      </div>
    );
  };
  const card = (g: EGame) => {
    const r = g.round ?? 1;
    const locked =
      v.phase === "upcoming" || (v.phase === "live" && r > current);
    const gp = gap(g);
    return (
      <li
        key={g.key}
        id={`live-g${g.key}`}
        className="md-game"
        data-cmp="CMP-041"
        data-cancelled={g.cancelled ? "" : undefined}
        data-testid="live-card"
        aria-label={`코트 ${courtOf(games, g)}, ${no(g)}경기${g.cancelled ? ", 취소됨" : locked ? ", 시작 전" : ""}`}
      >
        <div className="md-game-h">
          <b>
            코트 {courtOf(games, g)}
            <small>· {no(g)}경기</small>
          </b>
          {g.cancelled && (
            <span className="md-pill md-pill-sm" data-tone="neutral">
              취소 · 중도 귀가
            </span>
          )}
          {g.relax && !g.cancelled && (
            <span className="md-pill md-pill-sm" data-tone="warning">
              성별 규칙 완화 · 가능한 성별 조합 없음
            </span>
          )}
          {!g.cancelled && gp != null && (
            <span className="gap">실력차 {gp}</span>
          )}
        </div>
        {line(g, 0, locked)}
        {line(g, 1, locked)}
        {!g.cancelled &&
          v.phase === "live" &&
          r === current &&
          g.result != null && (
            <div className="md-game-foot">
              <button
                type="button"
                className="md-undo"
                onClick={() => setResult(g.key, null)}
              >
                <Undo2 aria-hidden />
                미기록으로 되돌리기
              </button>
            </div>
          )}
      </li>
    );
  };
  const blue = ds.teams
    ? ds.ids.filter((id) => ds.teams![id] === "blue").length
    : 0;
  const opsArea = admin && (
    <section className="md-ops" aria-labelledby="ops-h" data-testid="ops-area">
      <h2 id="ops-h" className="md-ops-h">
        운영<small>· 회원 공개됨</small>
      </h2>
      <button
        type="button"
        className="md-row-btn"
        data-testid="open-participants"
        onClick={() => setLeave(true)}
      >
        <span className="lead">
          <Users aria-hidden />
          참가자 {ds.ids.length}명
          {ds.teams ? ` · 청 ${blue} 백 ${ds.ids.length - blue}` : ""} · 코트{" "}
          {ds.courts}
        </span>
        <ChevronRight aria-hidden />
      </button>
      <p className="md-settings">
        대진 설정 · 총 {ds.games.length}경기 · 밸런스 켜짐 · 성별 조합 켜짐
      </p>
      {v.phase === "upcoming" && (
        <div className="md-note" role="status" data-cmp="CMP-023">
          <Info aria-hidden />
          <span>{DATE.md}부터 결과를 기록할 수 있습니다</span>
        </div>
      )}
      {notice && (
        <div
          className="md-note"
          data-tone="warning"
          role="alert"
          data-cmp="CMP-023"
        >
          <AlertTriangle aria-hidden />
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}>
            닫기
          </button>
        </div>
      )}
      {v.phase === "live" && (
        <section
          className="md-card md-rp"
          data-cmp="CMP-060"
          aria-labelledby="rprog-h"
          data-testid="round-progress"
        >
          <div className="md-rp-top">
            <h3 id="rprog-h">
              {current}라운드 진행 중<small>/ {last}라운드</small>
            </h3>
            {canUndo ? (
              <button
                type="button"
                className="md-rp-link"
                onClick={() => setAsk("undo")}
                data-testid="undo-round"
              >
                <Undo2 aria-hidden />
                라운드 시작 취소
              </button>
            ) : (
              <span
                className="md-rp-link"
                style={{
                  textDecoration: "none",
                  color: "var(--color-text-secondary)",
                }}
              >
                처리 {processed}/{curGames.length}
                {curGames.some((g) => g.cancelled)
                  ? ` · 취소 ${curGames.filter((g) => g.cancelled).length}`
                  : ""}
              </span>
            )}
          </div>
          <div className="md-rp-steps" aria-hidden>
            {Array.from({ length: last }, (_, i) => i + 1).map((r) => (
              <i
                key={r}
                data-s={
                  r < current ? "done" : r === current ? "now" : undefined
                }
                style={
                  r === current
                    ? ({
                        "--md-now": `${curGames.length ? (processed / curGames.length) * 100 : 0}%`,
                      } as CSSProperties)
                    : undefined
                }
              />
            ))}
          </div>
          {current >= last ? (
            <p className="md-rp-last">
              <Flag aria-hidden />
              마지막 라운드입니다 · 모두 처리하면 청백전을 종료할 수 있습니다
            </p>
          ) : (
            <button
              type="button"
              className="md-primary"
              disabled={processed < curGames.length}
              onClick={nextRound}
              data-testid="next-round"
              aria-describedby={
                processed < curGames.length ? "rprog-why" : undefined
              }
            >
              <ChevronsRight aria-hidden />
              다음 라운드 시작
              {processed < curGames.length && (
                <small
                  id="rprog-why"
                  aria-label={`처리되지 않은 경기 ${curGames.length - processed}개`}
                >
                  · 남은 경기 {curGames.length - processed}
                </small>
              )}
            </button>
          )}
        </section>
      )}
      <div className="md-rounds" data-testid="rounds">
        {roundsOf(games).map(({ round, games: gs }) => {
          const f = folded.has(round);
          const done = gs.filter((g) => g.cancelled || g.result != null).length;
          const tone =
            v.phase === "ended" || round < current
              ? ["ended", "완료"]
              : v.phase === "live" && round === current
                ? ["live", "진행 중"]
                : ["neutral", "시작 전"];
          return (
            <section
              key={round}
              id={`live-r${round}`}
              className="md-round"
              data-cmp="CMP-059"
              data-phase="live"
              data-current={
                v.phase === "live" && round === current ? "" : undefined
              }
            >
              <button
                type="button"
                className="md-round-h"
                aria-expanded={!f}
                onClick={() =>
                  setFolded((s) =>
                    s.has(round)
                      ? new Set([...s].filter((x) => x !== round))
                      : new Set([...s, round]),
                  )
                }
              >
                <b>{round}라운드</b>
                <span className="md-pill md-pill-sm" data-tone={tone[0]}>
                  {tone[1]}
                </span>
                <small>
                  처리 {done}/{gs.length}
                </small>
                {f ? <ChevronDown aria-hidden /> : <ChevronUp aria-hidden />}
              </button>
              {!f && <ol className="md-games">{gs.map(card)}</ol>}
            </section>
          );
        })}
      </div>
    </section>
  );

  const deletable = admin && v.phase !== "ended";
  return (
    <Screen scr="SCR-112" st={stateId} platform="mobile">
      <PageHeader
        title="청백전 상세"
        trailing={deletable ? "menu" : "none"}
        menu={
          deletable
            ? [
                {
                  label: "청백전 삭제",
                  danger: true,
                  onSelect: () => setAsk("delete"),
                },
              ]
            : undefined
        }
      />
      <main className="md" data-testid="match-dashboard">
        {hero}
        {board}
        {ranking}
        {stats}
        {publicArea}
        {opsArea}
        <ScrollSafeArea withBar={admin && v.phase === "live"} />
      </main>
      {admin && v.phase === "live" && (
        <ActionBar>
          <button
            type="button"
            data-cmp="CMP-001"
            className="md-primary"
            disabled={!canFinish}
            onClick={() => setAsk("finish")}
          >
            청백전 종료
          </button>
        </ActionBar>
      )}
      <AppNav active="match" role={admin ? "admin" : "member"} />
      {toast && <Toast text={toast} />}
      {ask === "undo" && (
        <Dialog
          title={`${current}라운드 시작을 취소하고 ${current - 1}라운드로 돌아갈까요?`}
          desc={`${current - 1}라운드 경기를 다시 고치거나 미기록으로 되돌릴 수 있습니다`}
          ok="시작 취소"
          onCancel={() => setAsk(null)}
          onOk={() => {
            setAsk(null);
            setLive((l) => ({ ...l, current: l.current - 1 }));
            setToast(`${current}라운드 시작을 취소했습니다`);
          }}
        />
      )}
      {ask === "delete" && (
        <Dialog
          title={`'${NAME}'을 삭제할까요?`}
          desc={
            recorded
              ? "참가자·대진·기록된 결과가 함께 지워지고 전적에서도 빠집니다. 되돌릴 수 없습니다"
              : "참가자와 대진도 함께 지워지고 되돌릴 수 없습니다"
          }
          ok="삭제"
          tone="danger"
          onCancel={() => setAsk(null)}
          onOk={() => setAsk(null)}
        />
      )}
      {ask === "finish" && (
        <Dialog
          title="청백전을 종료할까요?"
          desc="종료 후에도 결과는 고칠 수 있습니다"
          ok="종료"
          onCancel={() => setAsk(null)}
          onOk={() => setAsk(null)}
        />
      )}
      {ask && typeof ask === "object" && (
        <Dialog
          title={`${noOf(games, games.find((g) => g.key === ask.change)!)}경기 결과를 '${short(ask.side)} 승'으로 바꿀까요?`}
          desc={
            v.phase === "ended"
              ? "순위·팀 승수·랭크가 다시 계산됩니다"
              : undefined
          }
          ok="바꾸기"
          onCancel={() => setAsk(null)}
          onOk={() => {
            setResult(ask.change, ask.side);
            setAsk(null);
          }}
        />
      )}
      {leave && (
        <LeaveSheet
          ds={ds}
          games={games}
          current={Math.min(current, last)}
          leaver={
            games
              .filter(
                (g) => g.round === Math.min(current, last) && !g.cancelled,
              )
              .flatMap(filled)[4]
          }
          left={live.left}
          onClose={() => setLeave(false)}
        />
      )}
    </Screen>
  );
}

const byNo = byRound;
