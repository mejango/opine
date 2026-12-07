'use client'

import { useEffect, useMemo, useState } from 'react'
import { setPast, TRAILS, usePastState } from '@/lib/past'

const stamp = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** A slider back through the saved hours of the markets on this page, and the way back to live. Absent until an hour has been saved. */
export function TimeBar({ query, trail: trailed }: { /** Which markets: "asset=ETH" or "expiry=20261218". */ query: string; /** On a chart that draws earlier curves behind its own: offers how far back they reach. */ trail?: boolean }) {
  const { at, series, trail } = usePastState()
  useEffect(() => {
    let stale = false
    setPast({ at: null, series: {} })
    fetch(`/api/history?${query}`).then(response => response.ok ? response.json() : {}).then(series => { if (!stale) setPast({ series }) }).catch(() => {})
    return () => { stale = true; setPast({ at: null, series: {} }) }
  }, [query])
  const times = useMemo(() => [...new Set(Object.values(series).flatMap(snaps => snaps.map(snap => snap.t)))].sort((a, b) => a - b), [series])
  // Play runs the chosen span forward an hour at a time and ends live, in about six seconds however long the span.
  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    if (!playing || !times.length) return
    const run = times.filter(time => time >= times[times.length - 1] - (trail || 24) * 3600)
    let index = 0
    setPast({ at: run[0] })
    const timer = setInterval(() => {
      index += 1
      if (index < run.length) return setPast({ at: run[index] })
      setPast({ at: null })
      setPlaying(false)
    }, Math.min(300, Math.max(60, 6000 / run.length)))
    return () => clearInterval(timer)
  }, [playing, times, trail])
  if (!times.length) return null
  // A press anywhere along the bar moves the time there and a drag follows the finger, so the small knob need not be caught.
  const reach = (event: React.PointerEvent<HTMLInputElement>) => {
    if (event.type === 'pointerdown') { event.currentTarget.setPointerCapture(event.pointerId); setPlaying(false) }
    else if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const bounds = event.currentTarget.getBoundingClientRect()
    const index = Math.round(Math.min(1, Math.max(0, (event.clientX - bounds.left - 10) / (bounds.width - 20))) * times.length)
    setPast({ at: times[index] ?? null })
  }
  return <div className="time-bar">
    <input type="range" aria-label="Time shown" aria-valuetext={at === null ? 'Live' : `${stamp.format(at * 1000)} UTC`} min={0} max={times.length} step={1}
      value={at === null ? times.length : times.indexOf(at)} onPointerDown={reach} onPointerMove={reach} onChange={event => { setPlaying(false); setPast({ at: times[Number(event.target.value)] ?? null }) }} />
    {at !== null && <span>{stamp.format(at * 1000)} UTC</span>}
    <button type="button" aria-pressed={at === null} onClick={() => { setPlaying(false); setPast({ at: null }) }}>Live</button>
    <span className="time-more">
      <button type="button" onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Play'}</button>
      {trailed && <span role="group" aria-label="Earlier curves shown">Trail{TRAILS.map(([hours, text]) =>
        <button key={hours} type="button" aria-pressed={trail === hours} onClick={() => setPast({ trail: hours })}>{text}</button>)}</span>}
    </span>
  </div>
}
