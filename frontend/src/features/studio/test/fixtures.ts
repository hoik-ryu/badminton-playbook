// 테스트 전용: 저장소의 초기 콘텐츠 파일(이관·테스트용 JSON)로 Studio 개요 응답을 만듦 — 런타임 원본이 아님(원본은 DB)
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import type { Entry, Overview } from '../content/api'

const DIR = path.resolve(__dirname, '../../../../../backend/app/modules/tutorial')
export const registry = JSON.parse(readFileSync(path.join(DIR, 'stage_registry.json'), 'utf8'))
export const stageFiles = readdirSync(path.join(DIR, 'content')).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(path.join(DIR, 'content', f), 'utf8')))
export const contentFile = (name: string) => readFileSync(path.join(DIR, 'content', name), 'utf8')

/** 공개 등록부에 실린 스테이지만 공개본 v1로(서버 0013 초기 이관과 같은 모양) */
export function publishedOverview(): Overview {
  const listed = new Set((registry.stages as { id: string }[]).map((s) => s.id))
  const contents: Record<string, Entry> = { registry: { published: { version: 1, hash: 'r1', body: structuredClone(registry) }, draft: null, hasHistory: true } }
  for (const body of stageFiles) if (listed.has(String(body.id))) contents[String(body.id)] = { published: { version: 1, hash: `h-${String(body.id)}`, body: structuredClone(body) }, draft: null, hasHistory: true }
  return { source: 'db', contents }
}
