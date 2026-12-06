import { rangeEdges, rangesFromBoundaries, type RangeBin } from './ranges'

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
