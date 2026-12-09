'use client'

import { useEffect, useMemo } from 'react'
import { setPast, TRAILS, usePastState } from '@/lib/past'

const stamp = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** A slider back through the saved hours of the markets on this page, and the way back to live. Absent until an hour has been saved. */
export function TimeBar({ query, trail: trailed, modes, axes, live }: { /** Which markets: "asset=ETH" or "expiry=20261218". */ query: string; /** Where earlier curves are drawn behind the live one: offers how far back they reach. */ trail?: boolean; /** On a chart: offers its candles as well as its curve. */ modes?: boolean; /** Over charts of different assets: offers one axis of moves from the price now for all of them. */ axes?: boolean; /** Whether live ticks are arriving on the socket; when false, shows Reconnecting instead of Live. */ live?: boolean }) {
  const { at, series, trail, view } = usePastState()
  useEffect(() => {
    let stale = false
    setPast({ at: null, series: {} })
    fetch(`/api/history?${query}`).then(response => response.ok ? response.json() : {}).then(series => { if (!stale) setPast({ series }) }).catch(() => {})
    return () => { stale = true; setPast({ at: null, series: {} }) }
  }, [query])
  const times = useMemo(() => [...new Set(Object.values(series).flatMap(snaps => snaps.map(snap => snap.t)))].sort((a, b) => a - b), [series])
  if (!times.length) return null
  // A press anywhere along the bar moves the time there and a drag follows the finger, so the small knob need not be caught.
  const reach = (event: React.PointerEvent<HTMLInputElement>) => {
    if (event.type === 'pointerdown') event.currentTarget.setPointerCapture(event.pointerId)
    else if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const bounds = event.currentTarget.getBoundingClientRect()
    const index = Math.round(Math.min(1, Math.max(0, (event.clientX - bounds.left - 10) / (bounds.width - 20))) * times.length)
    setPast({ at: times[index] ?? null })
  }
  const shown = at !== null && <span>{stamp.format(at * 1000)} UTC</span>
  // On a chart the choice of drawing comes first. The candles are themselves the way through time, so the slider and
  // Live belong to the curve alone; the candles keep only how far back they reach.
  const candles = modes && view === 'candles'
  return <div className="time-bar">
    {modes && <span className="time-view">Mode: <button type="button" aria-label={`Mode: ${candles ? 'candles' : 'curve'}. Switch to ${candles ? 'curve' : 'candles'}`} onClick={() => setPast({ view: candles ? 'curve' : 'candles' })}>{candles ? 'candles' : 'curve'}</button></span>}
    {candles ? <span className="time-more">
      <span role="group" aria-label="How far back">{TRAILS.filter(([hours]) => hours).map(([hours, text]) =>
        <button key={hours} type="button" aria-pressed={(trail || 24) === hours} onClick={() => setPast({ trail: hours })}>{text}</button>)}</span>
      {shown}
    </span> : <>
      <input type="range" aria-label="Time shown" aria-valuetext={at === null ? 'Live' : `${stamp.format(at * 1000)} UTC`} min={0} max={times.length} step={1}
        value={at === null ? times.length : times.indexOf(at)} onPointerDown={reach} onPointerMove={reach} onChange={event => { setPast({ at: times[Number(event.target.value)] ?? null }) }} />
      {shown}
      {at === null && live === false ? <span className="time-stale" role="status">Reconnecting</span>
        : <button type="button" aria-pressed={at === null} onClick={() => { setPast({ at: null }) }}>Live</button>}
      {axes && <AxisSwitch />}
      {trailed && <span className="time-more"><span role="group" aria-label="Earlier curves shown">{TRAILS.map(([hours, text]) =>
        <button key={hours} type="button" aria-pressed={trail === hours} onClick={() => setPast({ trail: hours })}>{text}</button>)}</span></span>}
    </>}
  </div>
}

/** The choice of what charts run along: dollar prices, or moves from the price now. One choice for the whole site. */
export function AxisSwitch() {
  const { axis } = usePastState(), move = axis === 'move'
  return <span className="time-axis">Axis: <button type="button" aria-label={`Axis: ${move ? 'percent' : 'dollars'}. Switch to ${move ? 'dollars' : 'percent'}`} onClick={() => setPast({ axis: move ? 'price' : 'move' })}>{move ? 'percent' : 'dollars'}</button></span>
}
