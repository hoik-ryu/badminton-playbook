import { api, ApiError } from '../../lib/api'
import { featureSource, mockDelay } from '../../lib/data/source'
import { readDb, updateDb, type MockClubMatch } from '../../lib/mock/db'
import type { Gender, Grade } from '../auth/types'
import { clubRecordOf, read as readClubDb } from '../clubmatch/api'
import { rankFor, type Rank } from './rank'

// 마이페이지(SCR-121·122, FLOW-007, US-019, AC-053–055·098). 본인 정보만(회원 권한 응답에 1–10 점수·지인·튜토리얼 권장 여부 없음, AC-017·066).
// - 프로필: api 모드는 실제 서버(GET·PUT /api/me/profile), Mock 모드는 Mock 저장소(운영진 명단과 같은 행 → AC-098)
// - 전적·랭크: api 모드는 GET /api/me/record(확정·종료 청백전 기록으로 서버가 계산, I3-d4), Mock 모드는 Mock 청백전 + 샘플 이전 전적
const profileSource = featureSource('profile')
const recordSource = featureSource('clubmatch')

/** (CP-005) avatarUrl: 본인 사진 주소(없으면 null → 셔틀콕 기본 이미지) */
export type Profile = { name: string; gender: Gender; grade: Grade; avatarUrl?: string | null }
/** (CP-003, AC-168) 최근 참여한 청백전: 청백전 id·이름·날짜(YYYY-MM-DD)와 그 청백전의 본인 승·패 */
export type RecentMatch = { id: string; name: string; date: string; wins: number; losses: number }
/** 랭크·승률·전적은 기존 기준(C-07·C-17). (CP-003, AC-167) matchesPlayed = 종료된 청백전 중 회원 참가 수, recent = 같은 기준 최신순 최대 3개 */
export type MyRecord = {
  rank: Rank | null
  gamesToRank: number | null
  games: number
  wins: number
  losses: number
  rate: number | null
  matchesPlayed: number
  recent: RecentMatch[]
}

const unauthenticated = () => new ApiError(401, { code: 'unauthenticated', message: '로그인이 필요합니다' })

export async function getMyProfile(): Promise<Profile> {
  if (profileSource === 'api') return api.get<Profile>('/api/me/profile')
  const db = readDb()
  const u = db.users.find((x) => x.id === db.session)
  if (!u) throw unauthenticated()
  return mockDelay({ name: u.name, gender: u.gender, grade: u.grade, avatarUrl: u.avatarUrl ?? null })
}

/** (CP-005) 사진 지시: set = Base64 사진(서버가 256 WebP로 변환), remove = 기본 이미지로 */
export type AvatarChange = { action: 'set'; data: string } | { action: 'remove' }

/** 저장(AC-054·098): 이름·성별·급수. 운영진 명단에도 반영. (CP-005, AC-170–172) 사진은 바꿨을 때만 같은 요청에 */
export async function updateMyProfile(input: Pick<Profile, 'name' | 'gender' | 'grade'>, avatar?: AvatarChange): Promise<Profile> {
  const fields = { name: input.name.trim(), gender: input.gender, grade: input.grade }
  const body = avatar ? { ...fields, avatar } : fields
  if (profileSource === 'api') return api.put<Profile>('/api/me/profile', body)
  await mockDelay(null, 400)
  return updateDb((db) => {
    const u = db.users.find((x) => x.id === db.session)
    if (!u) throw unauthenticated()
    if (!fields.name) throw new ApiError(422, { code: 'validation_error', message: '이름을 입력해 주세요' })
    Object.assign(u, fields)
    if (avatar) u.avatarUrl = avatar.action === 'set' ? `data:image/jpeg;base64,${avatar.data}` : null
    return { name: u.name, gender: u.gender, grade: u.grade, avatarUrl: u.avatarUrl ?? null }
  })
}

/** 누적 전적·랭크(C-07·C-17): 개인전·팀전 모든 청백전 경기 합산. 게스트는 대상 아님(C-09) */
export async function getMyRecord(meId: string): Promise<MyRecord> {
  if (recordSource === 'api') return api.get<MyRecord>('/api/me/record')
  const db = readClubDb()
  const u = db.users.find((x) => x.id === meId)
  const base = u?.record ?? { games: 0, wins: 0, losses: 0 } // Mock 샘플의 이전 기록
  const club = clubRecordOf(db, meId)
  const wins = base.wins + club.wins
  const games = base.games + club.wins + club.losses
  return mockDelay({ ...rankFor(games, wins), games, wins, losses: games - wins, ...activityOf(db.clubMatches ?? [], `member:${meId}`) })
}

/** (CP-003, AC-167·168) Mock 활동 요약 — 서버 record.club_activity와 같은 규칙.
 *  종료(finished)된 청백전 중 회원 참가만(게스트·준비 중·확정 제외), 날짜 최신순 최대 3개, 승·패는 결과 기록 경기만(취소 제외) */
export function activityOf(matches: readonly MockClubMatch[], key: string, limit = 3): { matchesPlayed: number; recent: RecentMatch[] } {
  const mine = matches.filter((m) => m.status === 'finished' && key in m.participants).sort((a, b) => b.date.localeCompare(a.date))
  const recent = mine.slice(0, limit).map((m) => {
    let wins = 0
    let losses = 0
    for (const g of m.games) {
      if (!g.winner || g.cancelled) continue
      const side = g.team1.includes(key) ? 1 : g.team2.includes(key) ? 2 : 0
      if (!side) continue
      if (side === g.winner) wins++
      else losses++
    }
    return { id: m.id, name: m.name, date: m.date, wins, losses }
  })
  return { matchesPlayed: mine.length, recent }
}
