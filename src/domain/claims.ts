import { chanceOfMove, formatChance, formatPrice, movedShareAtOrAbove, priceWithAbove, rangeEdges, smoothShareAtOrAbove, type PriceCurve, type RangeBin } from './ranges'

const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })
/** A settlement date as a sentence says it: "29 Jan", with the year only when it is not this one. */
export function sayDate(at: number, nowMs: number): string {
  const year = new Date(at * 1000).getUTCFullYear()
  return `${day.format(at * 1000)}${year === new Date(nowMs).getUTCFullYear() ? '' : ` ${year}`}`
}
// A sentence rounds a price the curve gives to three figures; a strike is said as it is.
const about = (price: number) => formatPrice(Number(price.toPrecision(3)))

type Market = { asset: string; when: string; ranges: readonly RangeBin[]; shares: readonly number[]; curve: PriceCurve; now?: number }

/**
 * A market as one sentence someone can repeat, and a second line of detail. With a shared view, the sentence is the
 * view's own: the strike where it differs most from the market, said from the side the view favours. Without one it is
 * the market's: the span it gives nine chances in ten.
 */
export function claim({ asset, when, ranges, shares, curve, now }: Market, view?: PriceCurve | null): { headline: string; detail: string } {
  const market = (price: number) => smoothShareAtOrAbove(ranges, shares, curve.cdf, price)
  if (view) {
    const mine = (price: number) => movedShareAtOrAbove(ranges, shares, curve, view, price)
    const strike = rangeEdges(ranges).reduce((best, edge) => Math.abs(mine(edge) - market(edge)) > Math.abs(mine(best) - market(best)) ? edge : best)
    const above = mine(strike) >= market(strike), side = (share: number) => formatChance(above ? share : 1 - share)
    return { headline: `This view: ${side(mine(strike))} chance ${asset} ends ${above ? 'above' : 'below'} ${formatPrice(strike)} on ${when}`, detail: `The market says ${side(market(strike))}.` }
  }
  // Prices are read as the chart reads them: exact at each strike, the curve's shape between and past them.
  const odds = now ? chanceOfMove(ranges, shares, curve, now) : null, far = curve.quantile(.9999)
  const at = (above: number) => about(priceWithAbove(ranges, shares, curve, 0, far, above))
  return {
    headline: `Market: 90% chance ${asset} ends between ${at(.95)} and ${at(.05)} on ${when}`,
    detail: `Even odds at ${at(.5)}.${odds ? ` ${odds.rise} chance of a 20% rise, ${odds.fall} of a 20% fall.` : ''}`,
  }
}
