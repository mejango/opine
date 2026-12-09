import { normalCdf, type OptionQuote } from './implied'
import { levelled, movedAt, rangeEdges, type PriceCurve, type RangeBin } from './ranges'

/** One listed option as the book shows it now. Prices are USD per contract; 0 means that side is empty. */
export type BookOption = OptionQuote & { name: string; bid: number; ask: number; bidSize: number; askSize: number; mark: number }

/** An asset's trading rules, from Derive's instrument list. */
export type Specs = { tick: number; step: number; minimum: number; baseFee: number; takerRate: number; makerRate: number; feeCap: number }

/** A payoff at expiry that is straight between strikes: its value at each. */
export type Knot = { strike: number; value: number }

export type Leg = {
  option: BookOption
  side: 'buy' | 'sell'
  amount: number
  /** Limit price per contract. */
  price: number
  fee: number
  /** This order's share of Opine's own fee. */
  ours: number
  /** The order is larger than the size the book shows at this price. */
  thin: boolean
}

export type Prepared = {
  legs: Leg[]
  /** Paid for bought legs less received for sold legs. */
  premium: number
  /** Derive's fees. */
  fees: number
  /** Opine's own fee, charged by Derive on top of its own and passed on. */
  ours: number
  /** Premium and both fees. */
  cost: number
  maxLoss: number
  /** Infinity when the payoff keeps rising past the last strike. */
  maxProfit: number
  /** Profit or loss at expiry, after cost, if every leg fills. */
  pnl: (price: number) => number
  /** A change to a held position: how far its price may slip before it is not sent. A new trade slips by SLIPPAGE of its cost. */
  slip?: number
  /** A change to a held position: every strike held afterwards, which is where the profit line bends. */
  strikes?: number[]
  /** Where it ends in profit; null is an open end (down to zero, or up without limit). */
  regions: { from: number | null; to: number | null }[]
}

/**
 * How far the book may move against a Take between the quote the user reads and the moment they press: the stake is
 * sized this much under the amount, and the orders are not sent if the book has run past it.
 */
export const SLIPPAGE = 0.02

/** Opine's own fee: this part of what the orders cost in premium, and nothing when they pay the person. */
export const OPINE_RATE = 0.025
const oursOn = (premium: number) => OPINE_RATE * Math.max(0, premium)
/** The orders' premium and Opine's fee on it, the fee shared among the buys by what each costs, so the orders' parts still add up to the whole. */
function charged(legs: readonly Omit<Leg, 'ours'>[]): { legs: Leg[]; premium: number; ours: number } {
  const premium = legs.reduce((sum, leg) => sum + (leg.side === 'buy' ? 1 : -1) * leg.amount * leg.price, 0), ours = oursOn(premium)
  const bought = legs.reduce((sum, leg) => sum + (leg.side === 'buy' ? leg.amount * leg.price : 0), 0)
  return { premium, ours, legs: legs.map(leg => ({ ...leg, ours: leg.side === 'buy' && bought > 0 ? ours * leg.amount * leg.price / bought : 0 })) }
}

/**
 * What the same orders would cost on the book as it stands now: buys at the ask, sells at the bid, Derive's fees and Opine's included.
 * Null when an order has nothing to trade against, which is how an emptied book shows up.
 */
export function costNow(legs: readonly Leg[], book: readonly BookOption[], specs: Specs, spot: number): number | null {
  let premium = 0, fees = 0
  for (const leg of legs) {
    const option = book.find(item => item.name === leg.option.name)
    const price = !option ? 0 : leg.side === 'buy' ? option.ask : option.bid
    if (!(price >= specs.tick) || leg.amount > (leg.side === 'buy' ? option!.askSize : option!.bidSize) && !leg.thin) return null
    premium += (leg.side === 'buy' ? 1 : -1) * leg.amount * price
    fees += specs.baseFee + leg.amount * Math.min(specs.takerRate * spot, specs.feeCap * price)
  }
  return premium + fees + oursOn(premium)
}

export type Refusal = { refused: 'small' | 'unpriced' | 'fruitless' | 'narrow' | 'agrees' | 'needs-selling' } | { refused: 'losing'; /** A larger amount at which the same shape wins, when one of those tried does. */ more?: number }

// ponytail: a range the market prices at nothing still costs something; a tenth of a point stands in for it.
const FLOOR = 0.001

/**
 * The payoff the user's shape asks for, up to scale: at each strike, how much more chance the user gives the ranges
 * beside it than the market does, with the least favoured strike at zero. Paying in proportion to the disagreement
 * spreads the stake along the whole shape; putting it all on the single best range would maximise the expected payout
 * and ignore the rest of what was drawn.
 */
export function targetAtStrikes(ranges: readonly RangeBin[], market: readonly number[], mine: readonly number[]): Knot[] {
  const ratio = market.map((share, index) => Math.max(0, mine[index] ?? 0) / Math.max(share, FLOOR))
  const values = rangeEdges(ranges).map((_, index) => (ratio[index] + ratio[index + 1]) / 2)
  const least = Math.min(...values)
  return rangeEdges(ranges).map((strike, index) => ({ strike, value: values[index] - least }))
}

/** The largest payoff below the target that never bends downward: the part of it that needs no option sold. */
export function lowerHull(knots: readonly Knot[]): Knot[] {
  const hull: Knot[] = []
  for (const knot of knots) {
    while (hull.length >= 2) {
      const a = hull[hull.length - 2], b = hull[hull.length - 1]
      if ((b.value - a.value) * (knot.strike - a.strike) < (knot.value - a.value) * (b.strike - a.strike)) break
      hull.pop()
    }
    hull.push(knot)
  }
  return hull
}

/**
 * The options whose payoff is the knots' payoff: zero at the lowest knot, calls at and above it, puts at and below it,
 * each sized by how much the slope changes at its strike (positive buys, negative sells). `closed` flattens the payoff
 * past the outermost strikes, which sells the last option on each side; open, it keeps its last slope.
 */
export function decompose(knots: readonly Knot[], closed: boolean): { strike: number; type: 'C' | 'P'; units: number }[] {
  const pivot = knots.reduce((best, knot, index) => knot.value < knots[best].value ? index : best, 0)
  const legs: { strike: number; type: 'C' | 'P'; units: number }[] = []
  for (const [type, step] of [['C', 1], ['P', -1]] as const) {
    let before = 0
    for (let index = pivot; index >= 0 && index < knots.length; index += step) {
      const next = knots[index + step]
      const after = next ? (next.value - knots[index].value) / Math.abs(next.strike - knots[index].strike) : closed ? 0 : before
      if (Math.abs(after - before) > 1e-12) legs.push({ strike: knots[index].strike, type, units: after - before })
      before = after
    }
  }
  return legs
}

const intrinsic = (type: 'C' | 'P', strike: number, price: number) => Math.max(0, type === 'C' ? price - strike : strike - price)
const signed = (leg: Leg) => (leg.side === 'buy' ? 1 : -1) * leg.amount
/**
 * The least a set of held options can be worth at expiry, whatever the price: negative when sold options are left
 * uncovered, and -Infinity when a sold call has nothing above it, since the price has no ceiling.
 */
export function worstAtExpiry(legs: readonly { type: 'C' | 'P'; strike: number; amount: number }[]): number {
  if (legs.reduce((sum, leg) => sum + (leg.type === 'C' ? leg.amount : 0), 0) < -1e-9) return -Infinity
  // Straight between strikes, so the least is at a strike or at zero.
  return Math.min(...[0, ...legs.map(leg => leg.strike)].map(price => legs.reduce((sum, leg) => sum + leg.amount * intrinsic(leg.type, leg.strike, price), 0)))
}

/** One order's own profit at a price at expiry, its premium, its fee and its share of Opine's fee included. The orders' parts add up to the whole trade's. */
export const partOf = (leg: Leg) => (price: number) =>
  signed(leg) * (Math.max(0, leg.option.type === 'C' ? price - leg.option.strike : leg.option.strike - price) - leg.price) - leg.fee - leg.ours

/**
 * How a set of options (amounts signed: bought positive, sold negative) ends at expiry after `cost`: the profit at any
 * price, the worst and best of it, and where it is in profit. Null if it is left short past the last strike.
 */
function outcome(held: readonly { option: BookOption; amount: number }[], cost: number): Pick<Prepared, 'pnl' | 'regions' | 'maxLoss' | 'maxProfit'> | null {
  const pnl = (price: number) => held.reduce((sum, leg) => sum + leg.amount * intrinsic(leg.option.type, leg.option.strike, price), 0) - cost
  const strikes = [...new Set(held.map(leg => leg.option.strike))].sort((a, b) => a - b)
  const last = strikes[strikes.length - 1] ?? 0
  // Past the last strike the line keeps the slope of the calls held. Rounding leaves it at zero or rising, never falling.
  const slope = held.reduce((sum, leg) => sum + (leg.option.type === 'C' ? leg.amount : 0), 0)
  if (slope < -1e-9) return null
  const rising = slope > 1e-9
  // The payoff is straight between these prices, so its extremes and break-evens lie on them or between them. The far
  // one sits past any break-even on the rising end.
  const marks = [0, ...strikes, rising ? Math.max(last * 2, last + 2 * Math.max(0, -pnl(last)) / slope) : last * 2]
  const regions: Prepared['regions'] = []
  marks.forEach((at, index) => {
    const here = pnl(at), before = index ? pnl(marks[index - 1]) : here
    const crossing = index && (here > 0) !== (before > 0) ? marks[index - 1] + (0 - before) / (here - before) * (at - marks[index - 1]) : null
    if (here > 0 && !(before > 0 && index)) regions.push({ from: index ? crossing : null, to: null })
    else if (!(here > 0) && before > 0 && index) regions[regions.length - 1].to = crossing
  })
  return { pnl, regions, maxLoss: -Math.min(...marks.map(pnl)), maxProfit: rising ? Infinity : Math.max(...marks.map(pnl)) }
}

/** What an option is worth at expiry on average under a distribution of the price. */
export function expectedPayoff(curve: PriceCurve, type: 'C' | 'P', strike: number): number {
  let sum = 0
  for (let index = 0; index < 400; index++) sum += intrinsic(type, strike, curve.quantile((index + .5) / 400))
  return sum / 400
}

/** What a trade's profit or loss averages at expiry under a distribution of the price. */
export function expectedPnl(pnl: (price: number) => number, curve: PriceCurve): number {
  let sum = 0
  for (let index = 0; index < 400; index++) sum += pnl(curve.quantile((index + .5) / 400))
  return sum / 400
}

/**
 * A new trade is offered only when it wins on average by the user's own curve. A shape close to the market's can cost
 * more in fees and spread than it stands to make: that one is refused, with the first larger amount at which it wins.
 */
export function worthTaking(build: (amount: number) => Prepared | Refusal, amount: number, curve: PriceCurve): Prepared | Refusal {
  const wins = (built: Prepared | Refusal) => 'legs' in built && expectedPnl(built.pnl, curve) > 0
  const first = build(amount)
  if (!('legs' in first) || wins(first)) return first
  return { refused: 'losing', more: [2.5, 5, 10].map(times => amount * times).find(next => wins(build(next))) }
}

/** An option's price before discounting, from its vol (Black 76). */
function black(type: 'C' | 'P', forward: number, strike: number, years: number, vol: number): number {
  const root = vol * Math.sqrt(years), d1 = (Math.log(forward / strike) + root * root / 2) / root
  const call = forward * normalCdf(d1) - strike * normalCdf(d1 - root)
  return type === 'C' ? call : call - forward + strike
}

/** The vol that prices an option at this price (Black 76). 0 when there is none: a price at or below what the option is already worth, or beyond any vol. */
function volPricing(type: 'C' | 'P', strike: number, target: number, forward: number, years: number): number {
  if (!(target > intrinsic(type, strike, forward)) || !(forward > 0) || !(years > 0)) return 0
  let low = 1e-4, high = 10
  if (black(type, forward, strike, years, high) < target) return 0
  for (let step = 0; step < 60; step++) {
    const middle = (low + high) / 2
    if (black(type, forward, strike, years, middle) < target) low = middle; else high = middle
  }
  return (low + high) / 2
}

/**
 * The vol a price on this option stands for, in Derive's own terms: the vol that prices it, shifted by whatever
 * separates Derive's mark vol from the vol that prices its mark. 0 when it cannot be found (no mark, or a price below
 * what the option is already worth).
 */
export function volAtPrice(option: BookOption, price: number, forward: number, years: number): number {
  const solve = (target: number) => volPricing(option.type, option.strike, target, forward, years)
  const atPrice = solve(price), atMark = solve(option.mark)
  return atPrice > 0 && atMark > 0 && option.markIv > 0 ? Math.max(0, atPrice + option.markIv - atMark) : 0
}

/**
 * The user's own price for an option, to rest a buy at: its mark, moved by what their curve adds to its expected payoff
 * over the market curve's, floored to a tick and kept a tick under the ask so the order waits on the book.
 */
export function restLimit(option: BookOption, mine: PriceCurve, market: PriceCurve, tick: number): number {
  const fair = option.mark + expectedPayoff(mine, option.type, option.strike) - expectedPayoff(market, option.type, option.strike)
  return Math.floor(Math.min(fair, option.ask > 0 ? option.ask - tick : fair) / tick + 1e-9) * tick
}

/** The knot (other than the pivot) whose removal changes the piecewise-linear payoff area the least (L1 error). */
function weakestKnot(points: readonly Knot[], pivot: number): Knot | undefined {
  let best: Knot | undefined, least = Infinity
  for (let index = 0; index < points.length; index++) {
    if (index === pivot) continue
    const prev = points[index - 1], current = points[index], next = points[index + 1]
    const loss = prev && next
      ? (next.strike - prev.strike) * Math.abs(current.value - (prev.value + (next.value - prev.value) * (current.strike - prev.strike) / (next.strike - prev.strike)))
      : Math.abs(current.strike - (prev ?? next).strike) * Math.abs(current.value - (prev ?? next).value)
    if (loss < least) { least = loss; best = current }
  }
  return best
}

/**
 * The orders that build the knots' payoff for `amount` dollars, fees included, or why there are none.
 * Take buys at the ask and sells at the bid, now. Rest only buys, at `limit` (the user's own price for the option, kept
 * below the ask so it waits on the book), which is why it is built from the part of the payoff that needs no selling.
 * Strikes drop out when they cannot be priced, when their order would be under Derive's minimum, or when the flat fee
 * per order would take more than a twentieth of the stake (six orders at most).
 */
export function prepare({ knots, book, specs, spot, amount, mode, limit }: {
  knots: readonly Knot[]
  book: readonly BookOption[]
  specs: Specs
  spot: number
  amount: number
  mode: 'take' | 'rest'
  /** Rest: the price to post a buy at; 0 if the option should not be bought. */
  limit?: (option: BookOption) => number
}): Prepared | Refusal {
  if (!(amount > 0) || !Number.isFinite(amount)) return { refused: 'small' }
  const take = mode === 'take'
  const find = (strike: number, type: 'C' | 'P') => book.find(option => option.strike === strike && option.type === type)
  // What one contract costs to buy, or pays when sold; 0 when that cannot be done.
  const priceOf = (option: BookOption | undefined, buying: boolean) => !option ? 0 : !buying ? option.bid : take ? option.ask : Math.max(0, limit?.(option) ?? 0)
  const usable = (price: number) => price >= specs.tick
  // ponytail: at most six orders, fewer when their flat fees would pass a twentieth of the stake; the weakest bends go first.
  const most = Math.min(6, Math.max(2, Math.floor(amount * .05 / specs.baseFee)))
  const shaped = (points: readonly Knot[]) => take ? [...points] : lowerHull(points)
  const spread = (points: readonly Knot[]) => Math.max(...points.map(knot => knot.value)) - Math.min(...points.map(knot => knot.value))
  if (!(spread(knots) > 1e-9)) return { refused: 'agrees' }
  const rate = take ? specs.takerRate : specs.makerRate
  const perContract = (price: number) => Math.min(rate * spot, specs.feeCap * price)

  let points = shaped(knots)
  let budget = amount
  for (let guard = 0; guard < 300; guard++) {
    if (points.length < 2 || !(spread(points) > 1e-9)) return { refused: take ? 'unpriced' : 'needs-selling' }
    const without = (strike: number) => shaped(points.filter(knot => knot.strike !== strike))
    const pivot = points.reduce((best, knot, index) => knot.value < points[best].value ? index : best, 0)

    const units = decompose(points, take)
    // Only the orders the payoff really needs are checked: a buy needs a price to buy at, a sell needs a bid.
    const unpriced = units.find(leg => !usable(priceOf(find(leg.strike, leg.type), leg.units > 0)))
    if (unpriced) { points = without(unpriced.strike); continue }
    if (units.length > most) {
      const weakest = weakestKnot(points, pivot)
      if (weakest) { points = without(weakest.strike); continue }
    }
    const fixed = specs.baseFee * units.length
    const priced = units.map(leg => ({ units: leg.units, price: priceOf(find(leg.strike, leg.type), leg.units > 0) }))
    const net = priced.reduce((sum, leg) => sum + leg.units * leg.price, 0)
    const perUnit = net + oursOn(net) + priced.reduce((sum, leg) => sum + Math.abs(leg.units) * perContract(leg.price), 0)
    if (budget <= fixed) return { refused: 'small' }
    if (!(perUnit > 0)) return { refused: 'unpriced' }
    const scale = (budget - fixed) / perUnit

    // Whole steps of the contract size. When the payoff is closed, the outermost option on each side takes whatever
    // size makes the others net to zero, so the position is never left short past the last strike.
    const sized = units.map(leg => ({ ...leg, count: Math.round(leg.units * scale / specs.step) }))
    if (take) for (const type of ['C', 'P'] as const) {
      const side = sized.filter(leg => leg.type === type)
      const last = side.at(-1)
      if (last) last.count = -side.slice(0, -1).reduce((sum, leg) => sum + leg.count, 0)
    }
    // Sides and prices are settled only now: netting can turn the outermost order from a sell into a buy.
    const orders = sized.filter(leg => leg.count !== 0).map(leg => {
      const option = find(leg.strike, leg.type)!
      return { ...leg, option, price: priceOf(option, leg.count > 0) }
    })
    const broken = orders.find(leg => !usable(leg.price))
      ?? orders.filter(leg => Math.abs(leg.count) * specs.step < specs.minimum - 1e-9).sort((a, b) => Math.abs(a.count) - Math.abs(b.count))[0]
    if (broken) {
      if (points.length <= 2) return { refused: 'small' }
      points = without(broken.strike)
      continue
    }
    if (!orders.length) return { refused: 'small' }

    const { legs, premium, ours } = charged(orders.map(leg => {
      const size = Number((Math.abs(leg.count) * specs.step).toFixed(8))
      const side = leg.count > 0 ? 'buy' as const : 'sell' as const
      return { option: leg.option, side, amount: size, price: leg.price, fee: specs.baseFee + size * perContract(leg.price),
        thin: take && size > (side === 'buy' ? leg.option.askSize : leg.option.bidSize) }
    }))
    const fees = legs.reduce((sum, leg) => sum + leg.fee, 0)
    const cost = premium + fees + ours
    const end = outcome(legs.map(leg => ({ option: leg.option, amount: signed(leg) })), cost)
    if (!end) return { refused: 'unpriced' }
    // The worst case of the orders as rounded, not their cost alone, is held to the amount.
    if (end.maxLoss > amount + 1e-9) { budget *= .99; continue }
    // Orders that lose wherever the price ends (the spread between bids and asks ate the payoff) are not offered.
    if (!(end.maxProfit > 0)) return { refused: 'fruitless' }
    return { legs, premium, fees, ours, cost, ...end }
  }
  return { refused: 'unpriced' }
}

/** A stretch of the price axis picked to bet on, between two strikes; null is an open end. */
export type Region = { from: number | null; to: number | null }

/**
 * The region a press on the chart picks, snapped to the listed strikes. `a` and `b` are the prices where the press began
 * and ended. A click, or a press that never left its column, runs from that column out to the end of the chart away
 * from the price now: the region one option covers. A drag is the columns it crossed, open at an end that reaches past
 * or stops on the outermost strike. Null when that would be the whole axis.
 */
export function regionOf(strikes: readonly number[], spot: number, a: number, b: number): Region | null {
  // Column 0 lies below the first strike, column n above the last.
  const column = (price: number) => strikes.filter(strike => strike <= price).length
  const first = column(Math.min(a, b)), last = column(Math.max(a, b))
  const from = strikes[first - 1] ?? null, to = strikes[last] ?? null
  if (first === last) return a >= spot ? (from === null ? null : { from, to: null }) : (to === null ? null : { from: null, to })
  // Past the outermost strikes nothing is listed to tell an end from an open one, so a range reaching one is open there.
  const range = { from: first > 1 ? from : null, to: last < strikes.length - 1 ? to : null }
  return range.from === null && range.to === null ? null : range
}

const lowOf = (region: Region) => region.from ?? -Infinity, highOf = (region: Region) => region.to ?? Infinity

/** The selection after one more region is picked: it takes the place of any it overlaps or touches, and the last two picked stand. */
export function withRegion(regions: readonly Region[], next: Region): Region[] {
  return [...regions.filter(each => !(lowOf(each) <= highOf(next) && lowOf(next) <= highOf(each))), next].slice(-2)
}

/** The largest amount a region's orders are built for. */
const MOST = 1e9

/** A picked region with how far the person raised it (`rise`, below 0 lowered) and leant it toward its upper edge (`tilt`). */
export type Stake = Region & { rise?: number; tilt?: number }

/**
 * The orders for the picked regions, for `amount` dollars: a bet that the price ends in one of them, or with `against`,
 * that it ends in none. It pays in proportion to how far each part was raised (against: by how little it was lowered),
 * so a higher region takes more of the amount and a leant one pays more toward the end it leans to. Level regions
 * that each run to an end of the chart are one option bought outright for each (the call at `from`, the put at `to`);
 * anything else is the orders `prepare` builds for that payoff. Rest posts each buy one tick above the best bid.
 */
export function pickTrade({ regions, against = false, strikes, frame, book, specs, spot, amount, mode }: {
  regions: readonly Stake[]; against?: boolean; strikes: readonly number[]
  /** The prices an open end runs to, as the chart draws it. The outermost strikes when not given. */
  frame?: { low: number; high: number }
  book: readonly BookOption[]; specs: Specs; spot: number; amount: number; mode: 'take' | 'rest'
}): Prepared | Refusal {
  const limit = (option: BookOption) => option.bid >= specs.tick ? Math.max(option.bid, Math.min(option.bid + specs.tick, option.ask >= specs.tick ? option.ask - specs.tick : Infinity)) : 0
  // An amount past any real stake would overflow the sizes built from it.
  if (amount > MOST) return { refused: 'unpriced' }
  if (against || regions.some(region => levelled(region.tilt) || (region.from !== null && region.to !== null))) {
    const low = frame?.low ?? strikes[0], high = frame?.high ?? strikes[strikes.length - 1]
    // How far the curve was moved at a strike, the way the person asked (down, when betting against); null outside every region.
    const moved = (strike: number) => {
      const found = regions.filter(region => strike >= lowOf(region) && strike <= highOf(region)).map(region => (against ? -1 : 1) * movedAt(region, strike, low, high))
      return found.length ? Math.max(0, ...found) : null
    }
    const most = Math.max(0, ...strikes.map(strike => moved(strike) ?? 0))
    // Nothing moved is a level bet. For: full inside, nothing outside. Against: full outside, and inside only where it was lowered least.
    const value = (strike: number) => { const at = moved(strike), share = at === null ? 0 : most > 0 ? at / most : 1; return against ? (at === null ? 1 : most > 0 ? 1 - share : 0) : share }
    const values = strikes.map(value), built = prepare({ knots: strikes.map((strike, index) => ({ strike, value: values[index] })), book, specs, spot, amount, mode, limit })
    // What can be built may not be what was asked: Rest only buys, and a small amount drops the legs it cannot afford.
    // The bet must not be at its worst anywhere the person wanted most.
    if ('legs' in built) {
      const pays = strikes.map(built.pnl), top = Math.max(...values), worst = Math.min(...pays)
      if (values.some((each, index) => each === top && !(pays[index] > worst + 1e-6))) return { refused: mode === 'rest' ? 'needs-selling' : 'small' }
    }
    // Betting against a region wins almost everywhere, so it pays little: against a small one, less than the fees.
    return against && 'refused' in built && built.refused === 'fruitless' ? { refused: 'narrow' } : built
  }
  if (!(amount > 0) || !Number.isFinite(amount) || !regions.length) return { refused: 'small' }
  // The amount goes to each region by how far it was raised; evenly when none was.
  const raised = regions.filter(region => (region.rise ?? 0) > 0), backed = raised.length ? raised : regions
  const whole = raised.reduce((sum, region) => sum + region.rise!, 0)
  const take = mode === 'take', bought = []
  for (const region of backed) {
    const part = amount * (whole > 0 ? region.rise! / whole : 1 / backed.length)
    const option = book.find(item => item.strike === (region.from ?? region.to) && item.type === (region.from !== null ? 'C' : 'P'))
    const price = !option ? 0 : take ? option.ask : limit(option)
    if (!option || !(price >= specs.tick)) return { refused: 'unpriced' }
    const perContract = Math.min((take ? specs.takerRate : specs.makerRate) * spot, specs.feeCap * price)
    const size = Number((Math.floor((part - specs.baseFee) / (price * (1 + OPINE_RATE) + perContract) / specs.step + 1e-9) * specs.step).toFixed(8))
    if (!(size >= specs.minimum - 1e-9) || !Number.isFinite(size)) return { refused: 'small' }
    bought.push({ option, side: 'buy' as const, amount: size, price, fee: specs.baseFee + size * perContract, thin: take && size > option.askSize })
  }
  const { legs, premium, ours } = charged(bought)
  const fees = legs.reduce((sum, leg) => sum + leg.fee, 0), cost = premium + fees + ours
  const end = outcome(bought, cost)
  if (!end || !Number.isFinite(cost)) return { refused: 'unpriced' }
  return end.maxProfit > 0 ? { legs, premium, fees, ours, cost, ...end } : { refused: 'fruitless' }
}

/**
 * What a bet placed by a click would give up the moment it is placed, for each stretch of the chart where a click
 * picks the same bet (the columns between strikes, the one holding the price now split there): both fees and what it
 * pays over each option's fair price, as a share of its cost. 1 where no bet can be placed, 0 where a click picks nothing.
 */
export function entryCosts({ strikes, ...rest }: { strikes: readonly number[]; book: readonly BookOption[]; specs: Specs; spot: number; amount: number; mode: 'take' | 'rest' }): (Region & { lost: number })[] {
  const cuts = [...new Set([...strikes, rest.spot])].sort((a, b) => a - b)
  return [null, ...cuts].map((from, index) => {
    const to = cuts[index] ?? null, price = from === null ? (to ?? 0) - 1e-6 : to === null ? from : (from + to) / 2
    const region = regionOf(strikes, rest.spot, price, price), built = region && pickTrade({ regions: [region], strikes, ...rest })
    const lost = !built ? 0 : !('legs' in built) ? 1 : (built.fees + built.ours + built.legs.reduce((sum, leg) => sum + leg.amount * Math.max(0, leg.price - leg.option.mark), 0)) / built.cost
    return { from, to, lost }
  })
}

/** An option the person already holds: how many (sold is negative) and what each cost them, fees included. */
export type HeldLeg = { option: BookOption; amount: number; paid: number }
const basisOf = (held: readonly HeldLeg[]) => held.reduce((sum, leg) => sum + leg.amount * leg.paid, 0)
const strikesOf = (held: readonly { option: BookOption }[]) => [...new Set(held.map(leg => leg.option.strike))].sort((a, b) => a - b)

/** A held position as it stands, with nothing to trade: what it can still lose and make, counting what was paid for it. */
export function holding(held: readonly HeldLeg[]): Prepared | null {
  const end = outcome(held, basisOf(held))
  return end && { legs: [], premium: 0, fees: 0, ours: 0, cost: 0, strikes: strikesOf(held), ...end }
}

// ponytail: a position does not say how strongly its owner disagrees with the market, only where. Half way between the
// market and the most one-sided view that would hold this position is the reading used; the shape is right, its
// strength is a guess.
const CONVICTION = .5

/**
 * The view a held position stands for, as a share per range: the market's own, leaned toward where the position pays.
 * This runs `targetAtStrikes` backwards, so drawing the result again asks for about the same position. Null when the
 * position pays nothing anywhere on the listed strikes.
 */
export function sharesFromHeld(ranges: readonly RangeBin[], market: readonly number[], held: readonly HeldLeg[]): number[] | null {
  const edges = rangeEdges(ranges)
  const pays = edges.map(price => held.reduce((sum, leg) => sum + leg.amount * intrinsic(leg.option.type, leg.option.strike, price), 0))
  const least = Math.min(...pays)
  // A range pays about the average of its two edges; an open tail, what its one edge pays.
  const inRange = market.map((_, index) => ((pays[index - 1] ?? pays[index]) + (pays[index] ?? pays[index - 1])) / 2 - least)
  const expected = market.reduce((sum, share, index) => sum + share * inRange[index], 0)
  if (!(expected > 1e-12)) return null
  return market.map((share, index) => share * (1 - CONVICTION + CONVICTION * inRange[index] / expected))
}

/**
 * The orders that turn a held position into the one the knots ask for, with `amount` as the most the whole position can
 * lose, counting what was already paid. Only the difference is traded, now: buys at the ask, sells at the bid. The
 * profit, the worst case and the cost are those of the position as it will stand, not of the difference alone.
 */
export function change({ knots, book, specs, spot, amount, held }: {
  knots: readonly Knot[]
  book: readonly BookOption[]
  specs: Specs
  spot: number
  amount: number
  held: readonly HeldLeg[]
}): Prepared | Refusal {
  if (!(amount > 0) || !Number.isFinite(amount)) return { refused: 'small' }
  const basis = basisOf(held)
  // What is already spent and not recoverable is the first guess at how much of the amount is left to build with.
  const worth = held.reduce((sum, leg) => sum + leg.amount * (leg.amount > 0 ? leg.option.bid : leg.option.ask), 0)
  let budget = amount - basis + worth
  const perContract = (price: number) => Math.min(specs.takerRate * spot, specs.feeCap * price)
  for (let guard = 0; guard < 80; guard++) {
    if (!(budget > 0)) return { refused: 'small' }
    const target = prepare({ knots, book, specs, spot, amount: budget, mode: 'take' })
    if (!('legs' in target)) return target
    const wanted = new Map(target.legs.map(leg => [leg.option.name, signed(leg)]))
    const have = new Map(held.map(leg => [leg.option.name, leg.amount]))
    const bare: Omit<Leg, 'ours'>[] = []
    const after = new Map(have)
    for (const name of new Set([...wanted.keys(), ...have.keys()])) {
      const option = book.find(item => item.name === name) ?? held.find(leg => leg.option.name === name)!.option
      const count = Math.round(((wanted.get(name) ?? 0) - (have.get(name) ?? 0)) / specs.step)
      const size = Number((Math.abs(count) * specs.step).toFixed(8)), side = count > 0 ? 'buy' as const : 'sell' as const
      const price = side === 'buy' ? option.ask : option.bid
      // A difference too small for Derive to take, or with nobody to trade it against, is left as it is: what is shown
      // is the position that results, not the one aimed at.
      if (size < specs.minimum - 1e-9 || !(price >= specs.tick)) continue
      bare.push({ option, side, amount: size, price, fee: specs.baseFee + size * perContract(price), thin: size > (side === 'buy' ? option.askSize : option.bidSize) })
      after.set(name, Number(((have.get(name) ?? 0) + count * specs.step).toFixed(8)))
    }
    if (!bare.length) return { refused: 'agrees' }
    const { legs, premium, ours } = charged(bare)
    const fees = legs.reduce((sum, leg) => sum + leg.fee, 0)
    const cost = premium + fees + ours
    const stands = [...after].filter(([, count]) => Math.abs(count) > 1e-9).map(([name, count]) => ({ option: legs.find(leg => leg.option.name === name)?.option ?? held.find(leg => leg.option.name === name)!.option, amount: count }))
    const end = outcome(stands, basis + cost)
    if (!end) return { refused: 'unpriced' }
    const slip = SLIPPAGE * legs.reduce((sum, leg) => sum + leg.amount * leg.price, 0)
    if (end.maxLoss + slip > amount + 1e-9) { budget *= .96; continue }
    return { legs, premium, fees, ours, cost, slip, strikes: strikesOf(stands), ...end }
  }
  return { refused: 'small' }
}
