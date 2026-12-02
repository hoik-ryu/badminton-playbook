// (CP-011) 교육 단계 재생 시계·재생 막대 상태(CMP-061)와 궤적 색 순서. 화면 부품(views.tsx)과 게임(LessonGame)이 함께 씀
import { useEffect, useRef, useState } from 'react'

import type { ShotSpec } from '../types'

export const reduce = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
export const TONES = ['var(--color-action-primary)', 'var(--color-team-blue-fg)', 'var(--color-status-warning-fg)', 'var(--color-status-danger-fg)'] as const
export const shotMs = (s: ShotSpec) => s.traj.ms

/** 재생 시계(ms): 정지·재개·속도·반복(끝에서 잠깐 멈춤)·다시. 움직임 줄이기면 바로 끝 장면.
 * 시계 값은 어느 구간(resetKey·total)의 값인지 함께 기록 — 단계가 바뀐 첫 화면에서 이전 단계의 끝 시각이 새 단계 값처럼 쓰이지 않게 함 */
export function useClock({ playing, speed = 1, loop = false, total, hold = 700, resetKey }: { playing: boolean; speed?: number; loop?: boolean; total: number; hold?: number; resetKey?: unknown }) {
  const key = `${String(resetKey)}|${total}`
  const start = () => (reduce() ? total : 0)
  const [state, setState] = useState(() => ({ key, ms: start() }))
  const ref = useRef(state.ms)
  useEffect(() => {
    ref.current = start()
    setState({ key, ms: ref.current })
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!playing || reduce() || total <= 0) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      let n = ref.current + (now - last) * speed
      last = now
      if (n >= total + hold) n = loop ? 0 : total
      ref.current = n
      setState({ key, ms: Math.min(n, total) })
      if (loop || n < total) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed, loop, total, hold, key])
  return state.key === key ? state.ms : start()
}

/** 재생 막대 상태: 재생/정지·다시·속도·궤적선. 끝나면 멈춘 채 기다림(자동 진행 없음, AC-197) */
export function usePlayback(total: number, { loop = false, autoplay = true, resetKey }: { loop?: boolean; autoplay?: boolean; resetKey?: unknown } = {}) {
  const [playing, setPlaying] = useState(autoplay)
  const [speed, setSpeed] = useState(1)
  const [showPath, setShowPath] = useState(true)
  const [round, setRound] = useState(0)
  const ms = useClock({ playing, speed, loop, total, resetKey: `${String(resetKey)}:${round}` })
  useEffect(() => {
    setPlaying(autoplay)
  }, [resetKey, autoplay])
  useEffect(() => {
    if (!loop && ms >= total && playing) setPlaying(false)
  }, [ms, total, loop, playing])
  const bar = {
    playing,
    speed,
    showPath,
    onToggle: () => {
      if (!playing && ms >= total) setRound((r) => r + 1)
      setPlaying((p) => !p)
    },
    onReplay: () => {
      setRound((r) => r + 1)
      setPlaying(true)
    },
    onSpeed: () => setSpeed((s) => (s === 1 ? 0.5 : 1)),
    onPath: () => setShowPath((v) => !v),
  }
  return { ms, bar, done: ms >= total }
}

