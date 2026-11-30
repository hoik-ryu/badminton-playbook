// (CP-003, B20) 마이페이지 SCR-121 실제 API 모드 E2E — 기획 r17 AC-167·168·169, VD-087
// 확인: 활동 요약(참여 횟수 = 종료된 청백전의 회원 참가 수, 랭크·승률·경기·승·패는 서버 값), 최근 참여한 청백전 최대 3개(본인 승패, 상세 이동),
//       역할 배지(슈퍼 관리자), 프로필 카드 → 수정 시트, 360·390·1440 가로 넘침 없음, BASE 밖 API 요청 0건
// 준비: API 모드 Vite(BASE, 기본 http://localhost:5174, API_PROXY_TARGET=APP_ENV=e2e 백엔드) + 마이그레이션된 임시 DB(smapsh_e2e)
// 사용: DEV_ADMIN_PASSWORD=... PSQL_ARGS="-h 127.0.0.1 -p 55433 -U app smapsh_e2e" OUT=<결과 폴더> node experiments/frontend-layout/check-mypage-api.mjs
//   비밀번호는 환경변수로만 받고 출력하지 않습니다. 테스트 데이터는 PSQL_ARGS의 임시 DB에만 씁니다(e2e-guard 확인).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { assertE2ETarget, assertTestPsqlArgs, guardBrowser, reportBlocked } from './e2e-guard.mjs'

const here = path.dirname(new URL(import.meta.url).pathname)
const POC = path.resolve(here, '../c-preview-poc')
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(POC, '.pw-browsers')
const { chromium } = await import(path.join(POC, 'node_modules/playwright/index.mjs'))
const BASE = process.env.BASE || 'http://localhost:5174'
const PASSWORD = process.env.DEV_ADMIN_PASSWORD
if (!PASSWORD) throw new Error('DEV_ADMIN_PASSWORD 환경변수가 필요합니다')
await assertE2ETarget(BASE)
const PSQL_ARGS = process.env.PSQL_ARGS
if (!PSQL_ARGS) throw new Error('PSQL_ARGS 환경변수가 필요합니다(임시 테스트 DB)')
assertTestPsqlArgs(PSQL_ARGS)
const PSQL = process.env.PSQL || 'psql'
const psql = (sql) => execFileSync(PSQL, [...PSQL_ARGS.split(' '), '-qAtc', sql]).toString().trim()
const OUT = process.env.OUT || path.join(here, 'results/mypage-api')
fs.mkdirSync(OUT, { recursive: true })
const RUN = Date.now().toString(36).slice(-4)
const fails = []
const results = {}
const check = (name, ok, info) => {
  results[name] = ok ? 'pass' : `FAIL ${info ? JSON.stringify(info) : ''}`
  if (!ok) fails.push(name)
}

async function login(page) {
  await page.goto(BASE + '/login')
  await page.evaluate(() => localStorage.setItem('smapsh.introSeen.v1', '1'))
  await page.goto(BASE + '/login')
  await page.locator('button', { hasText: '운영진 로그인하기' }).click()
  await page.fill('input[name=username]', 'super_admin')
  await page.fill('input[name=password]', PASSWORD)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL(BASE + '/ops')
}

/** 임시 DB에 청백전 한 개: status, 날짜, 경기 [승자(1|2|null), 취소 여부, 나의 편(1|2)] */
function seedMatch(me, others, name, day, status, games) {
  const mid = psql(`INSERT INTO club_matches (id, name, match_date, method, status, total_games) VALUES (gen_random_uuid(), '${name}', '${day}', 'individual', '${status}', 8) RETURNING id`)
  const pids = [me, ...others].map((uid, i) =>
    psql(`INSERT INTO club_match_participants (id, match_id, user_id, position) VALUES (gen_random_uuid(), '${mid}', '${uid}', ${i}) RETURNING id`),
  )
  games.forEach(([winner, cancelled, mySide], i) => {
    const gid = psql(
      `INSERT INTO club_match_games (id, match_id, no, winner, cancelled_at, cancel_reason) VALUES (gen_random_uuid(), '${mid}', ${i + 1}, ${winner ?? 'NULL'}, ${cancelled ? 'now()' : 'NULL'}, ${cancelled ? "'left'" : 'NULL'}) RETURNING id`,
    )
    const sides = mySide === 1 ? [[pids[0], pids[1]], [pids[2], pids[3]]] : [[pids[2], pids[3]], [pids[0], pids[1]]]
    sides.forEach((pair, s) => pair.forEach((pid, slot) => psql(`INSERT INTO club_match_game_players (game_id, side, slot, participant_id) VALUES ('${gid}', ${s + 1}, ${slot + 1}, '${pid}')`)))
  })
  return mid
}

const browser = await chromium.launch()
const blocked = guardBrowser(browser, BASE)
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  await login(page)
  const me = (await (await page.request.get(BASE + '/api/auth/me')).json()).id
  const others = [1, 2, 3].map((i) =>
    psql(`INSERT INTO users (id, name, gender, grade, role, status) VALUES (gen_random_uuid(), 'E2E${RUN}회원${i}', '남', 'C조', 'member', 'approved') RETURNING id`),
  )
  // 종료 4개(최근 = 3승 1패 + 취소 1 + 미기록 1), 진행 중(확정) 1개 — 진행 중은 참여 횟수·최근 목록에 없음
  const latest = seedMatch(me, others, `E2E${RUN} 11월`, '2026-11-21', 'finished', [[1, false, 1], [1, false, 1], [2, false, 2], [1, false, 2], [null, true, 1], [null, false, 1]])
  const second = seedMatch(me, others, `E2E${RUN} 10월`, '2026-10-24', 'finished', [[1, false, 1], [2, false, 1]])
  seedMatch(me, others, `E2E${RUN} 9월`, '2026-09-19', 'finished', [[1, false, 1]])
  seedMatch(me, others, `E2E${RUN} 8월`, '2026-08-22', 'finished', [[2, false, 1]])
  seedMatch(me, others, `E2E${RUN} 진행`, '2026-11-28', 'confirmed', [[1, false, 1]])
  const played = Number(psql(`SELECT count(*) FROM club_match_participants p JOIN club_matches m ON m.id = p.match_id WHERE p.user_id = '${me}' AND m.status = 'finished'`))

  // API 응답 형태(본인 것만, 승인된 필드)
  const rec = await (await page.request.get(BASE + '/api/me/record')).json()
  check('api-keys', JSON.stringify(Object.keys(rec).sort()) === JSON.stringify(['games', 'gamesToRank', 'losses', 'matchesPlayed', 'rank', 'rate', 'recent', 'wins']), Object.keys(rec))
  check('api-played', rec.matchesPlayed === played, { got: rec.matchesPlayed, played })
  check('api-recent', rec.recent.length === 3 && rec.recent[0].id === latest && rec.recent[0].wins === 3 && rec.recent[0].losses === 1 && rec.recent[1].id === second, rec.recent)

  for (const vp of [{ n: 'm390', w: 390, h: 844 }, { n: 'm360', w: 360, h: 780 }, { n: 'pc1440', w: 1440, h: 900 }]) {
    await page.setViewportSize({ width: vp.w, height: vp.h })
    await page.goto(BASE + '/me')
    const activity = page.getByRole('region', { name: '나의 활동' })
    await activity.waitFor()
    check(`${vp.n}-played`, (await page.getByTestId('stat-matches').textContent()).includes(`${played}회`))
    check(`${vp.n}-rate`, /승률(\d+%|-)\d+경기 \d+승 \d+패/.test(await page.getByTestId('stat-rate').textContent()))
    check(`${vp.n}-badge`, (await page.getByTestId('role-badge').textContent()).includes('슈퍼 관리자'))
    const links = page.getByRole('region', { name: '최근 참여한 청백전' }).getByRole('link')
    check(`${vp.n}-recent-count`, (await links.count()) === 3)
    check(`${vp.n}-recent-first`, (await links.first().getAttribute('href')) === `/club-matches/${latest}` && (await links.first().textContent()).includes('3승 1패'))
    check(`${vp.n}-no-hscroll`, !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
    await page.screenshot({ path: path.join(OUT, `${vp.n}-mypage.png`), fullPage: true })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(BASE + '/me')
  await page.getByRole('region', { name: '최근 참여한 청백전' }).getByRole('link').first().click()
  await page.waitForURL(`${BASE}/club-matches/${latest}`)
  await page.locator('[data-scr=SCR-112]').waitFor()
  check('recent-opens-detail', true)
  await page.goBack()
  await page.getByRole('button', { name: /프로필 수정$/ }).click()
  await page.getByTestId('profile-sheet').waitFor()
  check('profile-card-opens-sheet', true)
  await page.screenshot({ path: path.join(OUT, 'm390-profile-sheet.png') })
  await ctx.close()
} catch (e) {
  fails.push(`error: ${e.message}`)
} finally {
  await browser.close()
}
reportBlocked(blocked)
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ run: RUN, results, fails, blocked: blocked.length }, null, 2))
console.log(JSON.stringify({ results, fails, blocked: blocked.length }, null, 2))
if (fails.length) process.exitCode = 1
