import { impliedDistribution } from './implied'
import { volPricing } from './orders'
import { fitShares, priceCurve, rangeEdges, rangesFromBoundaries, type RangeBin } from './ranges'

/** One saved reading of a market's odds: the hour it was taken (seconds), the asset's price then, and the chance per price range. */
export type Snap = { t: number; spot: number; edges: number[]; shares: number[]; /** Rebuilt afterwards from the trades of the day before `t`, not read off the book at the time. */ rough?: true }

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

/** One past trade, as far as a rebuild needs it: when (seconds), which option, Derive's fair price for it then, and the asset's price then. */
export type PastTrade = { at: number; strike: number; type: 'C' | 'P'; mark: number; index: number }
/** A rebuild needs this many strikes traded, on both sides of the price. */
const ENOUGH = 5

/**
 * The odds as they roughly stood at `t`, rebuilt from one market's trades before it: each strike's latest trade gives
 * the vol that priced it at that moment. Null when too few strikes traded to say, or no smooth curve fits them.
 * ponytail: the asset's price stands in for the forward, which drifts a few percent a year apart on far dates; put-call
 * parity on strikes that traded both ways is the upgrade.
 */
export function rebuilt(trades: readonly PastTrade[], expiryAt: number, t: number): Snap | null {
  const latest = new Map<number, PastTrade>()
  for (const trade of trades) if (trade.at <= t && trade.at >= (latest.get(trade.strike)?.at ?? 0)) latest.set(trade.strike, trade)
  const last = [...latest.values()].reduce<PastTrade | undefined>((best, trade) => best && best.at >= trade.at ? best : trade, undefined)
  if (!last) return null
  const quotes = [...latest.values()].flatMap(trade => {
    const markIv = volPricing(trade.type, trade.strike, trade.mark, trade.index, (expiryAt - trade.at) / YEAR)
    return markIv > 0 ? [{ strike: trade.strike, type: trade.type, markIv, bidIv: 0, askIv: 0 }] : []
  })
  if (quotes.length < ENOUGH || !quotes.some(quote => quote.strike < last.index) || !quotes.some(quote => quote.strike > last.index)) return null
  try {
    const implied = impliedDistribution({ forward: last.index, spot: last.index, years: (expiryAt - t) / YEAR, quotes })
    // Strikes that last traded hours apart disagree bar by bar, so the reading kept is the smooth curve through them.
    const fit = fitShares(implied.ranges, implied.shares)
    if (!fit) return null
    const below = rangeEdges(implied.ranges).map(priceCurve(fit).cdf)
    return { ...snapOf(t, last.index, implied.ranges, [below[0], ...below.slice(1).map((share, at) => share - below[at]), 1 - below[below.length - 1]]), rough: true }
  } catch { return null }
}
const YEAR = 365 * 24 * 3600
