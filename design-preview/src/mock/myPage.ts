// (CP-003) SCR-121 마이페이지 활동 요약 Mock — 기획 r17 AC-167·168·169, 02 SCR-121
// - 참여 횟수(matchesPlayed): 종료된 청백전 중 본인이 회원 참가자인 수(AC-167)
// - 최근 참여한 청백전(recent): 같은 기준, 날짜 최신순 최대 3개, 그 청백전에서 본인 승·패(취소·미기록 경기 제외, AC-168)
// - 랭크·승률·경기·승·패는 기존 me.rank·me.record·me.noRank 값을 그대로 씁니다(별도 산정 없음, C-07·C-17)
// 숫자는 화면 확인용 예시입니다(시안의 예시 숫자를 옮기지 않음).
export type RecentMatch = { id: string; name: string; date: string; wins: number; losses: number }

export const myActivity: { matchesPlayed: number; recent: RecentMatch[] } = {
  matchesPlayed: 6,
  recent: [
    { id: 'c4', name: '10월 정기 청백전', date: '2026. 10. 24 (토)', wins: 3, losses: 1 },
    { id: 'c5', name: '9월 정기 청백전', date: '2026. 9. 19 (토)', wins: 2, losses: 2 },
    { id: 'c6', name: '8월 정기 청백전', date: '2026. 8. 22 (토)', wins: 4, losses: 0 },
  ],
}

// ST7 랭크 없음(7경기): 종료된 청백전 2개만 참여
export const myActivityNoRank: { matchesPlayed: number; recent: RecentMatch[] } = {
  matchesPlayed: 2,
  recent: [
    { id: 'c4', name: '10월 정기 청백전', date: '2026. 10. 24 (토)', wins: 2, losses: 2 },
    { id: 'c5', name: '9월 정기 청백전', date: '2026. 9. 19 (토)', wins: 2, losses: 1 },
  ],
}
