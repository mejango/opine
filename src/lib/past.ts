'use client'

import { useMemo, useSyncExternalStore } from 'react'
import { candleOf, drawable, snapAt, trailOf, type Snap } from '@/domain/history'

/** How far back the chart can show earlier curves behind the one on show, in hours. 0 shows none. */
export const TRAILS = [[24, '24h'], [72, '3d'], [168, '7d'], [0, 'Off']] as const
const SAVED = 'opine.trail', SAVED_AXIS = 'opine.axis'

// The moment the page is showing: null is live. One for the whole page, so the chart and its cards move through time together.
type State = { at: number | null; series: Record<string, Snap[]>; trail: number; /** What the chart draws: the odds as a curve over prices, or as a candle per saved hour. */ view: 'curve' | 'candles'; /** What the small charts of different assets run along: each its own prices, or all the same moves from the price now. */ axis: 'price' | 'move' }
const EMPTY: State = { at: null, series: {}, trail: 24, view: 'curve', axis: 'move' }
let state = EMPTY
// The span of earlier curves is the person's own choice, kept by their browser.
if (typeof window !== 'undefined') {
  try {
    const saved = window.localStorage.getItem(SAVED)
    if (saved !== null && TRAILS.some(([hours]) => hours === Number(saved))) state = { ...EMPTY, trail: Number(saved) }
    if (window.localStorage.getItem(SAVED_AXIS) === 'price') state = { ...state, axis: 'price' }
  } catch { /* storage is off: the choice lasts for this visit */ }
}
const listeners = new Set<() => void>()
export function setPast(next: Partial<State>) {
  state = { ...state, ...next }
  if (next.trail !== undefined) try { window.localStorage.setItem(SAVED, String(next.trail)) } catch { /* as above */ }
  if (next.axis !== undefined) try { window.localStorage.setItem(SAVED_AXIS, next.axis) } catch { /* as above */ }
  listeners.forEach(listener => listener())
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const usePastState = () => useSyncExternalStore(subscribe, () => state, () => EMPTY)

/** A market ("ASSET-DATE") as it stood at the moment on show: null while live, 'absent' when it has no reading that old. */
export function seenAt({ at, series }: Pick<State, 'at' | 'series'>, key?: string) {
  if (at === null || !key) return null
  const snap = snapAt(series[key] ?? [], at)
  return snap ? drawable(snap) : 'absent' as const
}
export function usePast(key?: string) {
  const { at, series } = usePastState()
  return useMemo(() => seenAt({ at, series }, key), [at, series, key])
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

/** While the chart shows candles: a market's saved hours as candles, oldest first, over the span chosen for the earlier curves (a day when those are off). Null while it shows the curve. */
export function useCandles(key?: string) {
  const { series, trail, view } = usePastState()
  return useMemo(() => {
    if (view !== 'candles') return null
    const saved = key ? series[key] ?? [] : [], newest = Math.max(...saved.map(snap => snap.t))
    return saved.filter(snap => snap.t >= newest - (trail || 24) * 3600).sort((a, b) => a.t - b.t).flatMap(snap => candleOf(snap) ?? [])
  }, [series, trail, view, key])
}
