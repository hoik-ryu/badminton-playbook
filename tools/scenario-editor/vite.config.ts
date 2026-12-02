import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

// 제품 튜토리얼 콘텐츠 읽기 전용 연동(단방향). 제품 파일을 읽기만 하고 쓰지 않습니다.
//  - 원본: backend/app/modules/tutorial/stage_registry.json + content/<stage_id>.json
//  - virtual:product-content : 빌드·첫 로딩 시점 스냅숏
//  - GET /__product-content  : 개발 서버에서 '제품 콘텐츠 다시 가져오기' 때마다 최신 파일을 다시 읽음
const HERE = path.dirname(fileURLToPath(import.meta.url))
const PRODUCT_DIR = path.resolve(HERE, '../../backend/app/modules/tutorial')
const VIRTUAL = 'virtual:product-content'
// 제품과 같은 재생 엔진(한 벌의 코드)
const SCENARIO_DIR = path.resolve(HERE, '../../frontend/src/features/tutorial/scenario')

function readProduct() {
  const regPath = path.join(PRODUCT_DIR, 'stage_registry.json')
  const contentDir = path.join(PRODUCT_DIR, 'content')
  const registry = fs.existsSync(regPath) ? JSON.parse(fs.readFileSync(regPath, 'utf8')) : null
  const files = fs.existsSync(contentDir) ? fs.readdirSync(contentDir).filter((f) => f.endsWith('.json')).sort() : []
  const stages = files.map((f) => JSON.parse(fs.readFileSync(path.join(contentDir, f), 'utf8')))
  return { readAt: new Date().toISOString(), source: 'backend/app/modules/tutorial (stage_registry.json + content/*.json)', registry, stages }
}

function productContent(): Plugin {
  return {
    name: 'smapsh-product-content',
    resolveId: (id) => (id === VIRTUAL ? `\0${VIRTUAL}` : null),
    load(id) {
      if (id !== `\0${VIRTUAL}`) return null
      this.addWatchFile(path.join(PRODUCT_DIR, 'stage_registry.json'))
      return `export default ${JSON.stringify(readProduct())}`
    },
    configureServer(server) {
      server.middlewares.use('/__product-content', (req, res) => {
        if (req.method !== 'GET') { res.statusCode = 405; res.end(); return }
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.end(JSON.stringify(readProduct()))
      })
    },
  }
}

// 내부 도구 전용 포트(제품 5173·design-preview 55180·c-preview-poc 55190과 겹치지 않음)
export default defineConfig({
  plugins: [react(), productContent()],
  resolve: { alias: { '@scenario': SCENARIO_DIR } },
  server: {
    port: 55200,
    strictPort: true,
    fs: { allow: [HERE, SCENARIO_DIR] },
    // (CP-009) 제품 저장: 로컬 백엔드의 튜토리얼 개발용 API만 전달(APP_ENV=local + 운영진 세션 — localhost 쿠키 공유).
    // 서버의 출처 검사(CSRF)는 제품 출처 기준이라, 이 내부 도구에서 보낸 요청의 Origin을 로컬 제품 출처로 맞춤.
    // 다른 사이트에서 이 포트로 보낸 요청에는 SameSite=Lax 세션 쿠키가 실리지 않아 인증되지 않음
    proxy: {
      '/api/me/tutorial/dev': {
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:8000',
        configure: (proxy) => proxy.on('proxyReq', (req) => { if (req.getHeader('origin')) req.setHeader('origin', 'http://localhost:5173') }),
      },
    },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
