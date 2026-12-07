'use client'

import { useMemo, useSyncExternalStore } from 'react'
import { drawable, snapAt, trailOf, type Snap } from '@/domain/history'

/** How far back the chart can show earlier curves behind the one on show, in hours. 0 shows none. */
export const TRAILS = [[24, '24h'], [72, '3d'], [168, '7d'], [0, 'Off']] as const
const SAVED = 'opine.trail'

// The moment the page is showing: null is live. One for the whole page, so the chart and its cards move through time together.
type State = { at: number | null; series: Record<string, Snap[]>; trail: number }
const EMPTY: State = { at: null, series: {}, trail: 24 }
let state = EMPTY
// The span of earlier curves is the person's own choice, kept by their browser.
if (typeof window !== 'undefined') {
  try {
    const saved = window.localStorage.getItem(SAVED)
    if (saved !== null && TRAILS.some(([hours]) => hours === Number(saved))) state = { ...EMPTY, trail: Number(saved) }
  } catch { /* storage is off: the choice lasts for this visit */ }
}
const listeners = new Set<() => void>()
export function setPast(next: Partial<State>) {
  state = { ...state, ...next }
  if (next.trail !== undefined) try { window.localStorage.setItem(SAVED, String(next.trail)) } catch { /* as above */ }
  listeners.forEach(listener => listener())
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const usePastState = () => useSyncExternalStore(subscribe, () => state, () => EMPTY)

/** A market ("ASSET-DATE") as it stood at the moment on show: null while live, 'absent' when it has no reading that old. */
export function usePast(key?: string) {
  const { at, series } = usePastState()
  return useMemo(() => {
    if (at === null || !key) return null
    const snap = snapAt(series[key] ?? [], at)
    return snap ? drawable(snap) : 'absent' as const
  }, [at, series, key])
}

/** A market's earlier readings leading up to the moment on show, oldest first, each with its age as a part of the chosen span. */
export function useTrail(key?: string) {
  const { at, series, trail } = usePastState()
  return useMemo(() => {
    const snaps = key ? series[key] ?? [] : []
    if (!trail || !snaps.length) return undefined
    // Live, the span ends just after the newest saved hour, so that hour is part of it.
    const end = at ?? Math.max(...snaps.map(snap => snap.t)) + 1
    return trailOf(snaps, end, trail).map(({ snap, age }) => ({ ...drawable(snap), age }))
  }, [at, series, trail, key])
}
