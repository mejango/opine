'use client'

import { useMemo, useSyncExternalStore } from 'react'
import { drawable, snapAt, type Snap } from '@/domain/history'

// The moment the page is showing: null is live. One for the whole page, so the chart and its cards move through time together.
type State = { at: number | null; series: Record<string, Snap[]> }
const EMPTY: State = { at: null, series: {} }
let state = EMPTY
const listeners = new Set<() => void>()
export function setPast(next: Partial<State>) { state = { ...state, ...next }; listeners.forEach(listener => listener()) }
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
