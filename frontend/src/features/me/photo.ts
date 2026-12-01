// (CP-005, C-39) 프로필 사진 — 브라우저 쪽 고르기·검사·자르기. 새 의존성 없음(createImageBitmap·canvas).
// 서버가 다시 검사·변환(256 WebP, 메타데이터 제거)하므로 여기서는 사용자 안내와 전송 크기 줄이기가 목적입니다.

export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif'
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024
/** 원형 창(VD-088) 한 변 px — 자르기 계산의 기준 */
export const CROP_VIEW = 240
export const CROP_OUT = 512
export const ZOOM_MIN = 1
export const ZOOM_MAX = 3

export type LoadedPhoto = { url: string; width: number; height: number }
export type Crop = { zoom: number; x: number; y: number }

export class PhotoError extends Error {}

export const PHOTO_MESSAGES = {
  tooBig: '5MB 이하 사진을 골라 주세요',
  unsupported: '지원하지 않는 형식(HEIC 등)입니다. JPEG로 저장한 사진을 골라 주세요',
} as const

/** 고른 파일 → 화면에 쓸 주소·크기. 5MB 초과·열 수 없는 형식은 PhotoError(안내 문구) */
export async function loadPhoto(file: File): Promise<LoadedPhoto> {
  if (file.size > PHOTO_MAX_BYTES) throw new PhotoError(PHOTO_MESSAGES.tooBig)
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new PhotoError(PHOTO_MESSAGES.unsupported)
  const url = URL.createObjectURL(file)
  try {
    const img = await decode(url)
    return { url, width: img.naturalWidth, height: img.naturalHeight }
  } catch {
    releasePhoto({ url, width: 0, height: 0 })
    throw new PhotoError(PHOTO_MESSAGES.unsupported)
  }
}

/** 영역 조정에 쓴 임시 주소 정리(지원하지 않는 환경은 건너뜀) */
export function releasePhoto(p: LoadedPhoto) {
  if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(p.url)
}

function decode(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => (img.naturalWidth > 0 ? resolve(img) : reject(new Error('empty')))
    img.onerror = () => reject(new Error('decode'))
    img.src = url
  })
}

/** 원형 창에 사진을 덮을 때의 배율(짧은 변 = 창) × 확대 */
export const scaleOf = (p: LoadedPhoto, zoom: number) => (CROP_VIEW / Math.min(p.width, p.height)) * zoom

/** 사진이 창을 벗어나지 않게 이동 범위를 제한 */
export function clampCrop(p: LoadedPhoto, c: Crop): Crop {
  const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, c.zoom))
  const s = scaleOf(p, zoom)
  const mx = Math.max(0, (p.width * s - CROP_VIEW) / 2)
  const my = Math.max(0, (p.height * s - CROP_VIEW) / 2)
  return { zoom, x: Math.min(mx, Math.max(-mx, c.x)), y: Math.min(my, Math.max(-my, c.y)) }
}

/** 창에 보이는 원본 영역(정사각형) */
export function sourceRect(p: LoadedPhoto, c: Crop): { sx: number; sy: number; size: number } {
  const s = scaleOf(p, c.zoom)
  const left = CROP_VIEW / 2 - (p.width * s) / 2 + c.x
  const top = CROP_VIEW / 2 - (p.height * s) / 2 + c.y
  return { sx: -left / s, sy: -top / s, size: CROP_VIEW / s }
}

/** 창 영역을 512 JPEG data URL로(미리보기·전송용) */
export async function cropPhoto(p: LoadedPhoto, c: Crop): Promise<string> {
  const img = await decode(p.url)
  const canvas = document.createElement('canvas')
  canvas.width = CROP_OUT
  canvas.height = CROP_OUT
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new PhotoError(PHOTO_MESSAGES.unsupported)
  const { sx, sy, size } = sourceRect(p, c)
  ctx.fillStyle = '#fff' // 투명 PNG는 흰 바탕
  ctx.fillRect(0, 0, CROP_OUT, CROP_OUT)
  ctx.drawImage(img, sx, sy, size, size, 0, 0, CROP_OUT, CROP_OUT)
  return canvas.toDataURL('image/jpeg', 0.9)
}

/** data URL → 서버로 보내는 Base64(머리 'data:...;base64,' 제외) */
export const base64Of = (dataUrl: string) => dataUrl.slice(dataUrl.indexOf(',') + 1)
