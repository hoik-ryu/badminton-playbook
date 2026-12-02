// 서버 스테이지 레지스트리(backend/app/modules/tutorial/stage_registry.json)를 Mock 모드에서 쓰는 곳.
// Mock 모드의 과정 목록·진행 기록 씨앗·운영진 통과 현황 계산에만 씁니다.
// (CP-009) 사본을 두지 않고 서버 파일을 직접 import합니다. 스테이지 목록 정보(제목·시간·썸네일)는 콘텐츠 파일에 있어
// 정답 데이터가 api 빌드에 섞이지 않도록 Mock 서버(mock/server.ts, mock 빌드 전용)가 읽습니다.
export type RegistryCourse = {
  id: string
  name: string
  order: number
  grid: string
  released: boolean
  guided: boolean
  description: string | null
  icon: string | null
}
export type RegistryStage = { id: string; course: string; no: number; situations: number }

type RegistryFile = { passNumerator: number; passDenominator: number; courses: RegistryCourse[]; stages: RegistryStage[] }
// (CP-009) 손으로 만든 사본 대신 서버 등록부 파일을 그대로 읽음(같은 원본 — 로컬 편집기 저장도 그대로 반영). 판정 데이터 없음.
// glob은 파일이 없으면 빈 결과라 프런트만 마운트하는 Docker(api 모드)에서도 깨지지 않음(Mock 모드는 로컬 실행 전용)
const REGISTRY_FILES = import.meta.glob<RegistryFile>('../../../../backend/app/modules/tutorial/stage_registry.json', { eager: true, import: 'default' })
const registryJson: RegistryFile = Object.values(REGISTRY_FILES)[0] ?? { passNumerator: 7, passDenominator: 10, courses: [], stages: [] }

export const MOCK_REGISTRY: RegistryFile = {
  passNumerator: registryJson.passNumerator,
  passDenominator: registryJson.passDenominator,
  courses: registryJson.courses,
  stages: registryJson.stages,
}

export const releasedCourses = () => [...MOCK_REGISTRY.courses].filter((c) => c.released).sort((a, b) => a.order - b.order)
export const courseStageIds = (course: string) =>
  MOCK_REGISTRY.stages.filter((s) => s.course === course).sort((a, b) => a.no - b.no).map((s) => s.id)

/** 운영진 회원 현황의 과정별 통과 수(서버 CoursePassCount와 같은 모양, AC-100 r7) */
export type CoursePassCount = { course: string; name: string; passed: number; total: number }
