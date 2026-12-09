import { fitShares, priceCurve, rangeEdges, rangesFromBoundaries, type RangeBin } from './ranges'

/** One saved reading of a market's odds: the hour it was taken (seconds), the asset's price then, and the chance per price range. */
export type Snap = { t: number; spot: number; edges: number[]; shares: number[] }

export const snapOf = (t: number, spot: number, ranges: readonly RangeBin[], shares: readonly number[]): Snap =>
  ({ t, spot, edges: rangeEdges(ranges), shares: shares.map(share => Math.round(share * 1e5) / 1e5) })

/** A saved reading as the charts take it. */
export const drawable = (snap: Snap) => ({ ranges: rangesFromBoundaries(snap.edges), shares: snap.shares, now: snap.spot || undefined })

/** The reading that stood at a moment: the last one taken at or before it. */
export function snapAt(snaps: readonly Snap[], at: number): Snap | undefined {
  let found: Snap | undefined
  for (const snap of snaps) if (snap.t <= at && (!found || snap.t >= found.t)) found = snap
  return found
}

/** At most `most` readings, evenly spaced, always keeping the newest. */
export function thin(snaps: readonly Snap[], most: number): Snap[] {
  const step = Math.ceil(snaps.length / most)
  return snaps.filter((_, index) => (snaps.length - 1 - index) % step === 0)
}

/**
 * The readings leading up to a moment, oldest first: those taken in the `hours` before it, at most `most`, evenly
 * spaced, each with its age as a part of the span (near 0 just before the moment, 1 at the span's far end).
 */
export function trailOf(snaps: readonly Snap[], end: number, hours: number, most = 8): { snap: Snap; age: number }[] {
  const span = hours * 3600
  return thin(snaps.filter(snap => snap.t < end && snap.t >= end - span).sort((a, b) => a.t - b.t), most).map(snap => ({ snap, age: (end - snap.t) / span }))
}

/** A saved reading as a candle: the asset's price then, and the prices the odds put 10, 25, 50, 75 and 90 in 100 below. */
export type Candle = { t: number; spot: number; low: number; from: number; middle: number; to: number; high: number }

/** The candle of a market's odds at a moment, from the same fitted curve the chart draws. Null when no curve fits them. */
export function candleFrom(t: number, spot: number, ranges: readonly RangeBin[], shares: readonly number[]): Candle | null {
  const fit = fitShares(ranges, shares)
  if (!fit) return null
  const curve = priceCurve(fit)
  return { t, spot, low: curve.quantile(.1), from: curve.quantile(.25), middle: curve.quantile(.5), to: curve.quantile(.75), high: curve.quantile(.9) }
}

/** The candle of a saved reading. */
export const candleOf = (snap: Snap): Candle | null => { const { ranges, shares } = drawable(snap); return candleFrom(snap.t, snap.spot, ranges, shares) }

/** How strongly an earlier curve is drawn: the newest faint, the oldest nearly gone. `age` runs from 0 (newest) to 1. */
export const trailOpacity = (age: number) => Math.round((.05 + .27 * (1 - age)) * 100) / 100
