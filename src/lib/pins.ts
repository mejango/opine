'use client'

import { useMemo, useSyncExternalStore } from 'react'
import { PINS, readPins } from '@/domain/pins'

const raw = () => document.cookie.split('; ').find(each => each.startsWith(`${PINS}=`))?.slice(PINS.length + 1) ?? ''
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

/** The person's pins, in their order. Until the browser's own are read, the ones the server drew stand in. */
export function usePins(drawn = '') {
  const saved = useSyncExternalStore(subscribe, raw, () => drawn)
  return useMemo(() => readPins(saved, 0), [saved])
}

/** Changes the saved pins. Settled dates leave with the change. */
export function changePins(change: (pins: string[]) => string[]) {
  const now = Date.now()
  document.cookie = `${PINS}=${readPins(change(readPins(raw(), now)).join('.'), now).join('.')}; max-age=31536000; path=/; samesite=lax`
  listeners.forEach(listener => listener())
}
