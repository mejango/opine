'use client'

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Coefficients } from '@/domain/distribution'
import { trailOpacity, type Candle } from '@/domain/history'
import { change, costNow, expectedPnl, holding, prepare, pickTrade, regionOf, withRegion, worthTaking, restLimit, SLIPPAGE, targetAtStrikes, volAtPrice, type BookOption, type HeldLeg, type Prepared, type Refusal, type Specs , type Region } from '@/domain/orders'
import { densityLine, liftedCurve, liftedLine, shareWithin, levelled, NUDGE, type Lift, encodeCurve, formatMove, formatPrice, lean, middleSlope, movedShareAtOrAbove, peak as sharpened, plotOf, rangeEdges, tilt, priceCurve, reshape, type RangeBin, chanceEitherSide, chanceWithin, formatChance, middlePrice } from '@/domain/ranges'

import { Trade } from './Trade'

const LEFT = 8, RIGHT = 8, TOP = 24, BOTTOM = 51
const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Metalog's PositionChart over prices: the market's share per range, a curve fitted through it, and the user's own curve. */
type Props = {
  /** Shown under the chart, in its own column. */
  children?: ReactNode
  /** Folds the chart and its side panel away, leaving what sits under the chart. */
  hidden?: boolean
  /** How much money stands behind these odds, as the legend's first line. */
  depth?: string
  /** Shown at the chart's top left, level with its notes. */
  lead?: ReactNode
  /** Set while the chart shows saved odds from the past: said in place of the drawing hint, and nothing can be drawn. */
  past?: ReactNode
  /** The market at earlier hours, oldest first, drawn behind the curve and dimmer the older: age runs from 0 (just before) to 1. */
  trail?: readonly { ranges: RangeBin[]; shares: number[]; age: number }[]
  /** Set to draw a candle per saved hour in place of the curve: the saved hours, the odds as they stand now, the hour on show (null is now), and how a press on a candle moves there. */
  candles?: { saved: Candle[]; live: Candle | null; at: number | null; onAt: (at: number | null) => void }
  ranges: RangeBin[]
  /** Probability per range. */
  shares: number[]
  /** The price now. */
  now?: number
  /** Shares per range for the narrowest and the widest shape the book's bids and asks allow. */
  band?: readonly [number[], number[]]
  /** The user's own shape, as metalog coefficients of log price. */
  mine?: Coefficients | null
  onMine?: (mine: Coefficients | null) => void
  /** The live book and the asset's trading rules, for preparing orders. */
  book?: readonly BookOption[]
  specs?: Specs
  /** Shares per range if these options' best bids stood at these vols. */
  reprice?: (bids: Record<string, number>) => number[] | null
  /** What the person already holds on this asset and date, and the curve read back from it. Drawing away from that curve changes the position. */
  held?: HeldLeg[] | null
  base?: Coefficients | null
  balance?: number
  restingCount?: number
  subaccountId?: number
  sharePath?: string
  settleDate?: string
  onTraded?: () => void
  /** The expiry's forward price and the years left to it. */
  forward?: number
  years?: number
}

/**
 * While a hand is reshaping the curve, the market under it is held as it was when the gesture began: a tick would
 * rescale the frame and move the curve by itself. The live picture returns when the hand lets go.
 */
export function DistributionChart(props: Props) {
  const [held, setHeld] = useState<Pick<Props, 'ranges' | 'shares' | 'now' | 'band'> | null>(null)
  return <Chart {...props} {...held} onShaping={on => setHeld(on ? { ranges: props.ranges, shares: props.shares, now: props.now, band: props.band } : null)} />
}

function Chart({ hidden, depth, lead, past, trail, candles, ranges, shares, now, band, mine, onMine, book, specs, reprice, forward, years, held: holdings, base, balance, restingCount, subaccountId, sharePath, settleDate, onTraded, onShaping, children }: Props & { onShaping: (on: boolean) => void }) {
  const drag = useRef<{ x: number; y: number; width: number; moved: boolean; armed: boolean; timer?: ReturnType<typeof setTimeout>; from: Coefficients; median: number; grab: 'body' | 'left' | 'right'; at: number; /** The anchor the press landed on, if any. */ on?: 'body' | 'left' | 'right' | 'leftShoulder' | 'rightShoulder' } | null>(null)
  // A finger must rest on the chart for a moment before it shapes the curve, so a swipe still scrolls the page.
  const HOLD_MS = 180
  const [held, setHeld] = useState(false)
  // True while a drag or pinch is reshaping the curve: the trade below waits for the hand to let go.
  const [shaping, setShaping] = useState(false)
  const release = () => { clearTimeout(drag.current?.timer); drag.current = null; setHeld(false); if (shaping) { setShaping(false); onShaping(false) } }
  // Two fingers pinch the curve narrower or spread it wider, by how far apart they are against where they started.
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ apart: number; from: Coefficients; upright: boolean } | null>(null)
  const upright = () => { const [a, b] = [...fingers.current.values()]; return !!a && !!b && Math.abs(a.y - b.y) > Math.abs(a.x - b.x) }
  const apart = () => { const [a, b] = [...fingers.current.values()]; return a && b ? Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)) : 0 }
  // The three places a curve is held by: each tail and the middle. A tap picks one, and a handle appears through it.
  type Anchor = 'left' | 'body' | 'right'
  // The picked anchor and its handle: the vector, in the drawing's units, from the anchor to the handle's outer end.
  const [picked, setPicked] = useState<{ anchor: Anchor; dx: number; dy: number; /** While an end is pulled: where the hand is, so that end stays under it as the curve moves. */ tip?: readonly [number, number]; inner?: boolean } | null>(null)
  const handling = useRef<{ id: number; from: Coefficients; anchor: Anchor; ax: number; ay: number; v0: [number, number]; inner: boolean } | null>(null)
  // The handle of the selection being held: a side, or the top.
  const grip = useRef<{ kind: 'from' | 'to' | 'top' | 'tilt'; region: Region; side: number; cy: number; y0: number; rise0: number; height: number } | null>(null)
  const lift = (event: { pointerId: number }) => { fingers.current.delete(event.pointerId); pinch.current = null; release() }
  // What the wheel listener below reshapes: it is attached once, so it reads the latest shape from here.
  const reshaping = useRef<{ shape: Coefficients | null; move?: (from: Coefficients, times: number, spread: number) => void }>({ shape: null })
  useEffect(() => {
    const chart = element.current
    // Once the hold has registered, the page must not scroll under the finger. React's own touch listeners cannot stop it.
    const stay = (event: TouchEvent) => { if ((drag.current?.armed || pinch.current || handling.current || grip.current) && event.cancelable) event.preventDefault() }
    // A trackpad pinch arrives as a wheel event with the control key set. Without this the browser zooms the page.
    const squeeze = (event: WheelEvent) => {
      const { shape, move } = reshaping.current
      if (!event.ctrlKey || !shape || !move) return
      event.preventDefault()
      move(shape, 1, Math.exp(Math.max(-.5, Math.min(.5, -event.deltaY * .01))))
    }
    chart?.addEventListener('touchmove', stay, { passive: false })
    chart?.addEventListener('wheel', squeeze, { passive: false })
    return () => { chart?.removeEventListener('touchmove', stay); chart?.removeEventListener('wheel', squeeze) }
  }, [])
  const element = useRef<SVGSVGElement>(null)
  // A press anywhere off the chart puts the handle away too, unless a finger is holding it.
  useEffect(() => {
    const away = (event: PointerEvent) => { if (!handling.current && !element.current?.contains(event.target as Node)) setPicked(null) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [])
  const descriptionId = useId()
  const dots = `dots${useId().replace(/\W/g, '')}`
  const [width, setWidth] = useState(860)
  const HEIGHT = width < 700 ? 290 : 380
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(300, entry.contentRect.width)))
    if (element.current) observer.observe(element.current)
    return () => observer.disconnect()
  }, [])
  // The price axis is fixed by the first curve drawn over these strikes: live ticks reshape the curve inside it.
  const strikes = rangeEdges(ranges).join()
  const [frame, setFrame] = useState<{ strikes: string; low: number; high: number }>()
  // Past odds keep the live axis, so pulling back in time moves the curve and not the scale.
  const fixed = frame && (past || frame.strikes === strikes) ? frame : undefined
  const { edges, fit, curve, low, high, bars, line, marketPeak } = useMemo(() => plotOf(ranges, shares, fixed), [ranges, shares, fixed])
  if (curve && !fixed) setFrame({ strikes, low, high })
  const market = curve
  // Earlier curves are drawn on the axis already fixed, so they wait for it.
  const trails = useMemo(() => fixed ? (trail ?? []).flatMap(old => { const { line } = plotOf(old.ranges, old.shares, fixed); return line ? [{ line, age: old.age }] : [] }) : [], [trail, fixed])
  // The price under a mouse pointer, to read the chance of ending either side of it.
  const [probe, setProbe] = useState<number | null>(null)
  const [hoveredAnchor, setHoveredAnchor] = useState<'left' | 'leftShoulder' | 'body' | 'rightShoulder' | 'right' | null>(null)
  // The candle under a mouse, which says its own numbers without being picked.
  const [over, setOver] = useState<number | null>(null)
  // How far each selected region is raised or lowered, and leant. Only the region's own stretch of the curve shows it;
  // the rest of the curve stays as it was.
  const [lifts, setLifts] = useState<Lift[]>([])
  // The person's curve: the one they drew, or the market's, with their raised and lowered stretches on it.
  const own = useMemo(() => {
    const drawn = mine ?? (lifts.length ? fit : null)
    if (!drawn) return null
    const curve = lifts.length ? liftedCurve(priceCurve(drawn), lifts, low, high) : priceCurve(drawn)
    // The line as drawn keeps the rest of the curve where it was; the line the numbers are read from is scaled back to a whole.
    const fair = densityLine(curve, low, high), line = lifts.length ? liftedLine(priceCurve(drawn), lifts, low, high) : fair
    // Without a market curve there is nothing to compare against, so the user's numbers are withheld, not guessed.
    if (!market) return { line, fair, curve }
    const above = (price: number | null, open: number) => price === null ? open : movedShareAtOrAbove(ranges, shares, market, curve, price)
    // The range where the user and the market differ most, to read the disagreement back.
    const gaps = ranges.map((range, index) => ({ range, market: shares[index], mine: above(range.lower, 1) - above(range.upper, 0) }))
    return { line, fair, curve, above, shares: gaps.map(gap => gap.mine) }
  }, [mine, lifts, fit, market, ranges, shares, low, high])
  // The band's reach on each bar that has both edges: the lowest and highest density the two shapes and the estimate give it.
  const bands = band ? bars.flatMap(bar => {
    if (bar.tail) return []
    const index = ranges.indexOf(bar.range), densities = [bar.density, ...band.map(side => side[index] / (bar.to - bar.from))]
    return [{ bar, lowest: Math.min(...densities), highest: Math.max(...densities) }]
  }) : []
  // How much the user puts behind their shape: the most they can lose.
  const [amount, setAmount] = useState('100')
  const [chosen, setMode] = useState<'take' | 'rest'>('take')
  // Held true while Execute is signing in, waiting on a deposit or sending orders: pauses requotes and freezes the prepared legs.
  const [engaged, setEngaged] = useState(false)
  const [receipt, setReceipt] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(copiedTimer.current), [])
  const shareCurve = () => {
    if (!mine || !sharePath) return
    const url = `${window.location.origin}${sharePath}&v=${encodeURIComponent(encodeCurve(mine))}`
    window.history.replaceState(null, '', `${sharePath}&v=${encodeURIComponent(encodeCurve(mine))}`)
    navigator.clipboard?.writeText(url).catch(() => {})
    setCopied(true)
    clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(() => setCopied(false), 2_000)
  }
  const editMine = (next: Coefficients | null) => { setReceipt(null); if (next) { setRegions([]); setLifts([]) } onMine?.(next) }
  const editAmount = (next: string) => { setReceipt(null); setAmount(next) }
  const editMode = (next: 'take' | 'rest') => { setReceipt(null); setMode(next) }
  // A held position is changed by trading the difference now: selling part of it cannot wait on the book as a buy can.
  const changing = !!holdings?.length, mode = changing ? 'take' : chosen
  // The part of the curve that is bet on. None is the whole curve. A click off the curve selects from that column out to
  // the end of the chart, which one option covers; a drag selects the columns it crosses. The selection's sides resize
  // it and its top raises or lowers the curve there. Not while a held position is being changed.
  const [regions, setRegions] = useState<Region[]>([])
  // The region under a press that has not been let go of yet.
  const [sweep, setSweep] = useState<Region | null>(null)
  const pressedAt = useRef<number | null>(null)
  // A selected region held by its body: dragged, it slides whole from strike to strike. Let go without moving, it is a tap.
  const slide = useRef<{ region: Region; from: Region; at: number; moved: boolean } | null>(null)
  // While a handle is held the side panel stays as it is: if it closed when a region opened out to the whole chart, the
  // chart would resize under the pointer and the region would flip back and forth.
  const [gripping, setGripping] = useState(false)
  const canPick = !!onMine && !changing && !past && !candles
  const ranging = canPick && regions.length > 0
  const mineLine = own?.line ?? line
  // A picked region is bet on, unless the person's curve gives it less chance than the market does: then against it.
  const shareIn = (of: NonNullable<typeof line>) => regions.reduce((sum, region) => sum + shareWithin(of, region.from, region.to), 0)
  const said = regions.length && mineLine && line ? { market: shareIn(line), mine: shareIn(own?.fair ?? line) } : null
  // Each selected region with how it was raised and leant: what its bet pays in proportion to.
  const staked = regions.map(region => { const lift = lifts.find(each => each.from === region.from && each.to === region.to); return { ...region, rise: lift?.rise, tilt: lift?.tilt } })
  // Regions the person raised or lowered say so themselves; ones left alone go by the curve against the market.
  const stance = said && said.mine < said.market - .003 ? 'less' as const : 'more' as const
  const holdKey = holdings?.map(leg => `${leg.option.name}:${leg.amount}`).join() ?? ''
  // A position that changed (a fill, a close) is a new starting point: regions picked before it are gone.
  const [heldAs, setHeldAs] = useState(holdKey)
  if (heldAs !== holdKey) { setHeldAs(holdKey); setRegions([]); setLifts([]) }
  // The amount starts at what the position can lose as it stands, so leaving it alone asks for nothing more.
  const [sizedFor, setSizedFor] = useState('')
  const [baseAmount, setBaseAmount] = useState<string | null>(null)
  if (sizedFor !== holdKey) {
    setSizedFor(holdKey)
    const stands = holdings?.length ? holding(holdings) : null
    const next = stands ? String(Math.max(1, Math.ceil(stands.maxLoss))) : null
    setBaseAmount(next)
    if (next) setAmount(next)
  }
  // Until the curve or amount is moved off the position as it stands, the panel shows the standing position.
  const standing = changing && mine === (base ?? null) && amount === baseAmount ? holding(holdings!) : null
  // The trade is a quote, held still while the book ticks under it: it is prepared again only when the shape, the amount
  // or the mode changes, or when the user asks. Live prices show beside the button, not in the orders. It is never
  // rebuilt on a timer: a small move in the book can pick quite different orders, and the trade must not change unasked.
  const [asked, setAsked] = useState(0)
  const intentKey = ranging ? `range ${staked.map(region => `${region.from ?? ''}:${region.to ?? ''}:${region.rise ?? ''}:${region.tilt ?? ''}`).join()}:${stance}|${amount}|${mode}` : `${mine?.join() ?? ''}|${lifts.map(lift => `${lift.from}:${lift.to}:${lift.rise}`).join()}|${amount}|${mode}|${holdKey}`
  const key = (ranging || ((mine || lifts.length) && market && own?.shares)) && book && specs && now ? `${intentKey}|${asked}` : ''
  const [trade, setTrade] = useState<{ key: string; prepared: Prepared | Refusal; after: number[] | null } | null>(null)
  if ((trade?.key ?? '') !== key && !((shaping || engaged) && trade)) {
    if (ranging && key && book && specs && now) setTrade({ key, after: null, prepared: pickTrade({ regions: staked, against: stance === 'less', strikes: edges, frame: { low, high }, book, specs, spot: now, amount: Number(amount) / (mode === 'take' ? 1 + SLIPPAGE : 1), mode }) })
    else if (!key || !own?.curve || !market || !own.shares || !book || !specs || !now) setTrade(null)
    else {
      const user = own.curve
      // A Take is sized a little under the amount, so the book can move against it before the press and still fit.
      const knots = targetAtStrikes(ranges, shares, own.shares)
      // The market's own shape, selected whole and not yet moved, is nothing to trade.
      const prepared: Prepared | Refusal = !changing && fit && !lifts.length && mine?.join() === fit.join() ? { refused: 'agrees' }
        : changing ? change({ knots, book, specs, spot: now, amount: Number(amount), held: holdings! })
        : worthTaking(dollars => prepare({ knots, book, specs, spot: now, amount: dollars / (mode === 'take' ? 1 + SLIPPAGE : 1), mode, limit: option => restLimit(option, user, market, specs.tick) }), Number(amount), user)
      // Resting buys become the best bids, which is how they move the shape everyone sees. If any bid's vol cannot be
      // found, the moved shape is withheld.
      const bids = mode === 'rest' && 'legs' in prepared && forward && years ? prepared.legs.map(leg => [leg.option.name, volAtPrice(leg.option, leg.price, forward, years)] as const) : []
      const after = bids.length && bids.every(([, vol]) => vol > 0) ? reprice?.(Object.fromEntries(bids)) ?? null : null
      setTrade({ key, prepared, after })
    }
  }
  const live = trade && 'legs' in trade.prepared && mode === 'take' && book && specs && now ? costNow(trade.prepared.legs, book, specs, now) : undefined
  // The user's shape starts as the market's: the first drag or arrow key makes it theirs, with nothing to switch on.
  const shape = onMine && !past ? mine ?? fit : null
  // Every gesture reshapes through here. The shape may be a third as wide as the market's or four times as wide, no
  // further: it stops there like a wall, so it never outgrows the chart or flattens out of sight.
  const NARROWEST = 1 / 3, WIDEST = 4
  const move = (from: Coefficients, times: number, spread: number) => {
    const now = fit && fit[1] > 0 ? from[1] / fit[1] : null
    editMine(reshape(from, times, now ? Math.min(WIDEST / now, Math.max(NARROWEST / now, spread)) : spread))
  }
  // The middle may stand a fifth as tall as the market's or five times as tall.
  const sharpen = (from: Coefficients, times: number) => {
    const tall = fit ? middleSlope(fit) / middleSlope(from) : null
    return sharpened(from, tall ? Math.min(5 / tall, Math.max(.2 / tall, times)) : times)
  }
  useEffect(() => { reshaping.current = { shape, move } })
  // The frame grows to hold the user's curve whole, so its peak is never cut off at the top.
  const peak = Math.max(marketPeak, ...trails.flatMap(old => old.line.map(bucket => bucket.density)), ...bands.map(item => item.highest), ...(own ? own.line.map(bucket => bucket.density) : []))
  const span = high - low
  // Keep tall left-side curves clear of the floating time bar on wide screens.
  const plotTop = !candles && lead && width >= 700 ? 54 : TOP
  const plotLeft = LEFT, plotWidth = width - LEFT - RIGHT, plotHeight = HEIGHT - plotTop - BOTTOM
  const axis = HEIGHT - BOTTOM
  // Rounded so the server's markup and the browser's agree to the last digit.
  const round = (value: number) => Math.round(value * 100) / 100
  const x = (value: number) => round(plotLeft + (value - low) / span * plotWidth)
  const y = (value: number) => round(axis - value / peak * plotHeight)
  const clamp = (value: number) => Math.min(high, Math.max(low, value))
  const describe = (range: RangeBin) => `${range.label}: ${(shares[ranges.indexOf(range)] * 100).toFixed(1)}%`
  // Bar edges are labeled left to right, skipping any that would sit on the label before it; the last edge always shows.
  const LABEL_SPACE = 64
  // Past odds are drawn on the live axis, so a strike of theirs beyond it has no place for a label.
  const within = edges.filter(edge => edge >= low && edge <= high)
  const ticks = within.reduce<number[]>((kept, edge, index) => {
    const last = index === within.length - 1
    if (last) while (kept.length && x(edge) - x(kept[kept.length - 1]) < LABEL_SPACE) kept.pop()
    return last || !kept.length || x(edge) - x(kept[kept.length - 1]) >= LABEL_SPACE ? [...kept, edge] : kept
  }, [])
  // Anchors sit on the line the hand shapes: the person's own once drawn, the market's until then.
  const held_ = own?.line ?? line
  const anchors = shape && held_ ? (() => {
    const curve = priceCurve(shape), topAt = held_.reduce((best, bucket, index) => bucket.density > held_[best].density ? index : best, 0)
    // The line is drawn in short steps, so its tallest step moves a whole step at a time. The peak's place is read
    // between steps, from the tallest and the two beside it, so the dot glides.
    const [a, b, c] = [held_[Math.max(0, topAt - 1)].density, held_[topAt].density, held_[Math.min(held_.length - 1, topAt + 1)].density]
    const wide = held_[topAt].upper - held_[topAt].lower, bend = a - 2 * b + c
    const summit = (held_[topAt].lower + held_[topAt].upper) / 2 + (bend < 0 ? Math.max(-.5, Math.min(.5, (a - c) / (2 * bend))) * wide : 0)
    const on = (price: number) => {
      const index = Math.max(0, held_.findIndex(bucket => bucket.upper >= price)), here = held_[index], next = held_[Math.min(held_.length - 1, index + 3)], before = held_[Math.max(0, index - 3)]
      // The line's direction here on screen, for a tail's handle to lie along.
      const slope = Math.atan2(y(Math.min(next.density, peak)) - y(Math.min(before.density, peak)), x(next.upper) - x(before.lower))
      return { x: x(price), y: y(Math.min(here.density, peak)), slope }
    }
    // A tail's dot stays a little inside the frame when its price runs off the side, so it can still be caught.
    const inside = (price: number) => Math.min(high - span * .03, Math.max(low + span * .03, price))
    return { left: on(inside(curve.quantile(.1))), leftShoulder: on(inside(curve.quantile(.25))), body: { ...on(summit), x: x(summit), slope: 0 }, rightShoulder: on(inside(curve.quantile(.75))), right: on(inside(curve.quantile(.9))) }
  })() : null
  // Where a pointer is on the drawing, in the drawing's own units.
  const spot = (event: { clientX: number; clientY: number }) => {
    const bounds = element.current!.getBoundingClientRect()
    return [(event.clientX - bounds.left) / bounds.width * width, (event.clientY - bounds.top) / bounds.height * HEIGHT] as const
  }
  const anchorNear = (event: { clientX: number; clientY: number }) => {
    if (!anchors) return undefined
    const [sx, sy] = spot(event)
    const near = (['left', 'leftShoulder', 'body', 'rightShoulder', 'right'] as const).map(name => ({ name, far: Math.hypot(anchors[name].x - sx, anchors[name].y - sy) })).sort((a, b) => a.far - b.far)[0]
    return near.far <= 28 ? near.name : undefined
  }
  // Letting go of an anchor, tapped or dragged, shows its handle where the anchor now is. Letting go anywhere else puts it away.
  const tap = () => {
    const start = drag.current
    if (!start || !anchors) return
    // A shoulder has no handle: it is only dragged.
    if (!start.on || start.on === 'leftShoulder' || start.on === 'rightShoulder') return setPicked(null)
    // A long handle is a long lever: the same move of the hand turns it less.
    const reach = start.on === 'body' ? 96 : 68, slope = anchors[start.on].slope, out = start.on === 'left' ? -1 : 1
    setPicked({ anchor: start.on, dx: Math.cos(slope) * reach * out, dy: Math.sin(slope) * reach * out })
  }
  // Pulling a handle's end. Longer or shorter: the middle flatter or sharper, a tail reaching further or pulled in.
  // Turned: the middle leans toward the raised end, a tail draws the centre toward itself.
  const pull = (event: { clientX: number; clientY: number }) => {
    const grab = handling.current
    if (!grab) return
    const [sx, sy] = spot(event), v = [sx - grab.ax, sy - grab.ay] as const, long = Math.hypot(v[0], v[1])
    if (long < 24) return
    const ratio = Math.min(4, Math.max(.25, long / Math.hypot(grab.v0[0], grab.v0[1])))
    let turn = Math.atan2(-v[1], v[0]) - Math.atan2(-grab.v0[1], grab.v0[0])
    turn = Math.max(-1.2, Math.min(1.2, Math.atan2(Math.sin(turn), Math.cos(turn))))
    let next: Coefficients | null
    if (grab.anchor === 'body') {
      // The peak moves toward the raised end: the tail behind it stretches out, and the median stays put. A lean that
      // would not be a valid curve is not drawn: the curve waits where it was, it never drops the lean and hops back.
      next = lean(sharpen(grab.from, ratio ** -.2), turn >= 0 ? 'left' : 'right', Math.exp(-.12 * turn))
    } else {
      const out = grab.anchor === 'right' ? 1 : -1
      const pulled = lean(grab.from, grab.anchor, ratio ** (.03 * out))
      next = pulled && tilt(pulled, grab.anchor, Math.max(.5, 1 + out * turn * .03))
      if (next && fit && next[1] < NARROWEST * fit[1] && next[1] < grab.from[1]) next = null
    }
    if (next) editMine(next)
    // The handle is drawn as long as it was pulled, within reason, so its end stays near the hand.
    const shown = Math.min(190, Math.max(48, long)) / long * (grab.inner ? -1 : 1)
    setPicked({ anchor: grab.anchor, dx: v[0] * shown, dy: v[1] * shown, tip: [sx, sy], inner: grab.inner })
  }
  const handleAt = anchors && picked && shape ? anchors[picked.anchor] : null
  // While pulled, the handle runs from the hand through the anchor wherever the curve has taken it.
  const reach = handleAt && picked ? picked.tip ? [(picked.tip[0] - handleAt.x) * (picked.inner ? -1 : 1), (picked.tip[1] - handleAt.y) * (picked.inner ? -1 : 1)] : [picked.dx, picked.dy] : null
  const handle = handleAt && reach ? { ends: [[handleAt.x + reach[0], handleAt.y + reach[1]], [handleAt.x - reach[0], handleAt.y - reach[1]]] } : null
  const grabKnob = (event: React.PointerEvent<SVGGElement>) => {
    // One finger holds a handle at a time.
    if (event.button !== 0 || !handleAt || !picked || !shape || handling.current) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const inner = event.currentTarget.dataset.inner === '1'
    handling.current = { id: event.pointerId, from: shape, anchor: picked.anchor, ax: handleAt.x, ay: handleAt.y, v0: inner ? [-picked.dx, -picked.dy] : [picked.dx, picked.dy], inner }
    setShaping(true); onShaping(true)
  }
  const dropKnob = (event: React.PointerEvent<SVGGElement>) => { event.stopPropagation(); if (event.pointerId !== handling.current?.id) return; handling.current = null; if (picked) setPicked({ anchor: picked.anchor, dx: picked.dx, dy: picked.dy }); release() }
  // Candles: one slot per saved hour and a last one for now, on a price scale of their own running up the drawing.
  // The top is kept clear for the slider that sits in the corner.
  const sticks = candles ? (() => {
    const all = [...candles.saved, ...(candles.live ? [candles.live] : [])]
    if (!all.length) return null
    const lowest = Math.min(...all.map(candle => Math.min(candle.low, candle.spot || candle.low))), highest = Math.max(...all.map(candle => Math.max(candle.high, candle.spot)))
    // The price labels stand in a gutter at the right, clear of the candles and of the controls in the top left corner.
    const top = TOP + 48, air = (highest - lowest) * .04 || 1, slot = (plotWidth - 62) / all.length, wide = Math.max(1.5, Math.min(26, slot * .62))
    const py = (price: number) => round(top + (highest + air - price) / (highest - lowest + 2 * air) * (axis - top))
    const cx = (index: number) => round(plotLeft + slot * (index + .5))
    const every = Math.max(1, Math.ceil(112 / slot))
    return { all, py, cx, wide, every, slot, rungs: [0, 1, 2, 3].map(step => lowest + (highest - lowest) * step / 3), on: (candle: Candle) => candle === candles.live ? candles.at === null : candle.t === candles.at }
  })() : null
  const slotAt = (event: { clientX: number; clientY: number }) => sticks ? Math.min(sticks.all.length - 1, Math.max(0, Math.floor((spot(event)[0] - plotLeft) / sticks.slot))) : 0
  const pick = (event: { clientX: number; clientY: number }) => {
    if (!sticks || !candles) return
    const index = slotAt(event)
    candles.onAt(candles.live && index === sticks.all.length - 1 ? null : sticks.all[index].t)
  }
  // The candle under a mouse takes over the chart's one bold reading while it is there.
  const hovered = sticks && over !== null ? sticks.all[over] ?? null : null
  const steps = (path: { lower: number; upper: number; density: number }[]) =>
    path.map((bucket, index) => `${index ? 'L' : 'M'}${x(bucket.lower)},${y(Math.min(bucket.density, peak))} L${x(bucket.upper)},${y(Math.min(bucket.density, peak))}`).join(' ')

  // On a wide screen the trade sits beside the chart. Its column is there before a shape is drawn, so the chart
  // does not change width under the hand when the first drag begins.
  // Under the pointer, the chance either side of that price; left alone, either side of the market's middle price.
  const reading = market ? (() => {
    const at = probe ?? middlePrice(ranges, shares, market, low, high)
    return { at, sides: chanceEitherSide(ranges, shares, market, at), mineAbove: own?.above?.(at, 0) }
  })() : null
  // The side panel is a narrow prompt until a first shape is let go of (widening under a dragging hand would move the
  // chart it is drawing on), then stays wide until the shape is reset.
  const [drawn, setDrawn] = useState(false)
  // The key to the marks shows once the pointer has rested on the chart, and goes when it moves again.
  const [dwell, setDwell] = useState(false)
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined)
  if (drawn !== ((!!mine || lifts.length > 0) && (drawn || !shaping))) setDrawn(!drawn)
  const open = (drawn || changing || gripping || ranging) && !candles
  // Where the trade on show stops losing: marked on the chart, with the chance of ending on the winning side.
  const shown = standing ?? ((ranging || mine || lifts.length) && trade ? trade.prepared : null)
  const wins = shown && 'legs' in shown && market ? shown.regions : null
  const chance = wins?.length && market ? chanceWithin(wins, ranges, shares, market, own?.above) : undefined
  // What the trade makes on average if the person's curve is right. Nothing to say until they have one of their own.
  const expected = useMemo(() => own?.curve && shown && 'legs' in shown ? expectedPnl(shown.pnl, own.curve) : undefined, [own, shown])
  const canReset = changing ? (mine !== base || amount !== baseAmount) : ranging || !!own
  const priceAt = (event: { clientX: number; currentTarget: Element }) => { const bounds = event.currentTarget.getBoundingClientRect(); return clamp(low + ((event.clientX - bounds.left) / bounds.width * width - plotLeft) / plotWidth * span) }
  const sameAs = (one: Region) => (other: Region) => other.from === one.from && other.to === one.to
  // A picked region is raised a little on the curve, so the bet on it shows. A region it replaces takes its own rise
  // and lean with it: only the regions on show shape the curve.
  const pickRegion = (next: Region) => {
    const kept = withRegion(regions, next)
    setReceipt(null)
    setRegions(kept)
    setLifts(all => [...all.filter(lift => kept.some(sameAs(lift)) && !sameAs(lift)(next)), all.find(sameAs(next)) ?? { ...next, rise: NUDGE }])
  }
  // Letting go of a press settles the region; a press taken away (a scroll, a lost pointer) leaves the last one standing.
  const endPick = (event: { clientX: number; currentTarget: Element }, settle: boolean) => {
    const from = slide.current?.moved ? null : pressedAt.current
    pressedAt.current = null
    slide.current = null
    setSweep(null)
    const next = settle && from !== null && now ? regionOf(edges, now, from, priceAt(event)) : null
    if (next) pickRegion(next)
  }
  // Each selected region as drawn: it stands on the axis and its top is the person's curve. A press not yet let go of
  // shows beside the regions it would leave standing.
  const zones = (canPick && mineLine && line ? sweep ? withRegion(regions, sweep) : regions : []).flatMap(selected => {
    const from = selected.from ?? low, to = selected.to ?? high, inside = mineLine!.filter(bucket => bucket.upper > from && bucket.lower < to)
    if (!inside.length) return []
    const at = (bucket: { density: number }) => round(Math.max(plotTop, Math.min(axis, y(Math.min(bucket.density, peak)))))
    const xl = x(from), xr = x(to)
    const points = inside.map(bucket => ({ x: x(Math.max(from, Math.min(to, (bucket.lower + bucket.upper) / 2))), y: at(bucket) }))
    // The top's handle sits on the line, halfway across. Found by price, not by pixels, so it holds still as the chart resizes.
    const centre = (from + to) / 2, top = { x: round((xl + xr) / 2), y: at(inside.find(bucket => bucket.upper >= centre) ?? inside[inside.length - 1]) }
    const edge = `M${xl},${points[0].y} ${points.map(point => `L${point.x},${point.y}`).join(' ')} L${xr},${points[points.length - 1].y}`
    // The bar through the top leans the rise: turned, it raises one side of the region over the other.
    const lift = lifts.find(sameAs(selected)), bar = lift ? Math.max(18, Math.min(40, (xr - xl) / 2)) : 0
    const unit = Math.max(axis - top.y, 12) / (1 + (lift?.rise ?? 0)), slant = (lift?.tilt ?? 0) * unit
    return [{ region: selected, xl, xr, top, bar, unit, slant, sides: [round((axis + points[0].y) / 2), round((axis + points[points.length - 1].y) / 2)], edge, area: `${edge} L${xr},${axis} L${xl},${axis} Z` }]
  })
  // A side's dot sits halfway up its edge of the selection, so it moves as the curve there rises and falls. For a drawn
  // curve the selection is the whole chart, and its sides are the chart's ends.
  const ends = own ? [own.line[0], own.line[own.line.length - 1]].map(bucket => round((axis + y(Math.min(bucket.density, peak))) / 2)) : [axis, axis]
  // Which handle of the selection a press lands on: a region's top, or one of its sides. A finger gets more room.
  const gripAt = (event: { clientX: number; clientY: number; pointerType?: string }) => {
    const [sx, sy] = spot(event), reach = event.pointerType === 'touch' ? 22 : 14
    // A drawn curve is the whole chart selected: its two sides sit at the chart's ends, to be drawn in.
    if (!regions.length && !sweep && own && canPick) {
      if (Math.hypot(sx - x(low), sy - ends[0]) <= reach) return { kind: 'from' as const, zone: null, side: 1 }
      if (Math.hypot(sx - x(high), sy - ends[1]) <= reach) return { kind: 'to' as const, zone: null, side: 1 }
    }
    if (sweep) return null
    // The nearest dot within reach is the one held: a region's top, a side, or an end of its bar.
    const dots = zones.flatMap(zone => [
      { kind: 'top' as const, zone, side: 1, far: Math.hypot(sx - zone.top.x, sy - zone.top.y) },
      { kind: 'from' as const, zone, side: 1, far: Math.hypot(sx - zone.xl, sy - zone.sides[0]) },
      { kind: 'to' as const, zone, side: 1, far: Math.hypot(sx - zone.xr, sy - zone.sides[1]) },
      ...(zone.bar ? [1, -1].map(side => ({ kind: 'tilt' as const, zone, side, far: Math.hypot(sx - zone.top.x - side * zone.bar, sy - zone.top.y + side * zone.slant) })) : []),
    ]).filter(dot => dot.far <= reach).sort((a, b) => a.far - b.far)
    if (dots[0]) return dots[0]
    for (const zone of zones) {
      // A side is also held anywhere along its edge, and the top anywhere along its line.
      const edge = (at: number, dot: number) => Math.abs(sx - at) <= reach - 5 && sy >= Math.min(2 * dot - axis, dot) - 12 && sy <= axis + 8
      if (edge(zone.xl, zone.sides[0])) return { kind: 'from' as const, zone, side: 1 }
      if (edge(zone.xr, zone.sides[1])) return { kind: 'to' as const, zone, side: 1 }
      if (sx > zone.xl && sx < zone.xr && Math.abs(sy - zone.top.y) <= 12) return { kind: 'top' as const, zone, side: 1 }
    }
    return null
  }
  const pullGrip = (event: { clientX: number; clientY: number }) => {
    const held = grip.current
    if (!held) return
    const [sx, sy] = spot(event), same = sameAs(held.region)
    if (held.kind === 'top' || held.kind === 'tilt') {
      const next: Partial<Lift> = held.kind === 'top' ? { rise: Math.max(-.95, Math.min(3, held.rise0 + (held.y0 - sy) / held.height)) }
        // A knob moved only a few pixels leaves the bar level.
        : { tilt: Math.abs(held.cy - sy) < 8 ? 0 : levelled(Math.max(-.9, Math.min(.9, held.side * (held.cy - sy) / held.height))) }
      return setLifts(all => [...all.filter(lift => !same(lift)), { ...held.region, rise: 0, ...all.find(same), ...next }])
    }
    // A side snaps to the nearest strike on its own side of the other, or runs off the end of the chart (the outermost
    // strikes are that end). It stops short of the other region.
    const others = regions.filter(each => !same(each)), floor = Math.max(-Infinity, ...others.filter(each => (each.to ?? Infinity) <= (held.region.from ?? -Infinity)).map(each => each.to!))
    const roof = Math.min(Infinity, ...others.filter(each => (each.from ?? -Infinity) >= (held.region.to ?? Infinity)).map(each => each.from!))
    const choices: (number | null)[] = held.kind === 'from'
      ? [...(floor === -Infinity ? [null] : []), ...edges.filter(edge => edge > floor && edge > edges[0] && edge < (held.region.to ?? Infinity))]
      : [...edges.filter(edge => edge < roof && edge < edges[edges.length - 1] && edge > (held.region.from ?? -Infinity)), ...(roof === Infinity ? [null] : [])]
    const at = (choice: number | null) => x(choice ?? (held.kind === 'from' ? low : high))
    const next = choices.reduce((best, choice) => Math.abs(at(choice) - sx) < Math.abs(at(best) - sx) ? choice : best, choices[0])
    if (!choices.length || next === held.region[held.kind]) return
    setReceipt(null)
    const wider = { ...held.region, [held.kind]: next }, whole = wider.from === null && wider.to === null
    // The region's rise and lean are its own: they go where it goes, and go away when it opens out to the whole chart.
    setLifts(all => all.flatMap(lift => !same(lift) ? [lift] : whole ? [] : [{ ...lift, from: wider.from, to: wider.to }]))
    held.region = wider
    // The whole chart selected is the whole curve selected: it stands on the market's own shape, ready to be drawn.
    setRegions(all => whole ? [] : [...all.filter(each => !same(each)), wider])
    if (whole && !mine && !lifts.some(lift => !same(lift)) && fit) onMine?.(fit)
  }
  const edgeNear = (price: number) => edges.reduce((best, edge, index) => Math.abs(edge - price) < Math.abs(edges[best] - price) ? index : best, 0)
  // Sliding keeps the region's width in strikes. It stops at the chart's ends and short of any other region.
  const pullSlide = (price: number) => {
    const held = slide.current, last = edges.length - 1
    if (!held) return
    const first = held.from.from === null ? 0 : edges.indexOf(held.from.from), end = held.from.to === null ? last : edges.indexOf(held.from.to)
    const by = Math.max(-first, Math.min(last - end, edgeNear(price) - held.at))
    const moved: Region = { from: first + by <= 0 ? null : edges[first + by], to: end + by >= last ? null : edges[end + by] }
    const same = sameAs(held.region)
    if (same(moved) || regions.some(each => !same(each) && (each.from ?? -Infinity) < (moved.to ?? Infinity) && (each.to ?? Infinity) > (moved.from ?? -Infinity))) return
    held.moved = true
    setReceipt(null)
    setLifts(all => all.map(lift => same(lift) ? { ...lift, ...moved } : lift))
    setRegions(all => [...all.filter(each => !same(each)), moved])
    held.region = moved
  }
  // Whether a press lands on the curve itself: one of its dots, or close to its line. That is where it is shaped from.
  const onCurve = (event: { clientX: number; clientY: number }) => {
    // With a region picked the curve is the region's to move: its own dots are put away, and Reset brings them back.
    if (ranging) return false
    if (anchorNear(event)) return true
    const [sx, sy] = spot(event), price = low + (sx - plotLeft) / plotWidth * span
    const bucket = held_?.find(each => each.upper >= price)
    return !!bucket && Math.abs(sy - y(Math.min(bucket.density, peak))) <= 14
  }
  return <div className="chart-layout" data-side={onMine ? 'true' : undefined} data-open={open ? 'true' : undefined} data-hidden={hidden ? 'true' : undefined}>
    <div className="chart-main">
    {lead && <div className="chart-lead">{lead}</div>}
    <div className="chart-frame" data-dwell={dwell && !shaping ? 'true' : undefined}
      onPointerMove={() => { setDwell(false); clearTimeout(resting.current); resting.current = setTimeout(() => setDwell(true), 600) }}
      onPointerLeave={() => { setDwell(false); clearTimeout(resting.current) }}>
      <svg ref={element} className="chart" data-editing={shape ? 'true' : undefined} data-held={held ? 'true' : undefined} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={sticks ? 'The odds at each saved hour, as candles' : 'Probability distribution of the price at expiry'} tabIndex={0} aria-describedby={descriptionId}
        onPointerDown={event => {
          // On candles a press or a drag moves through time: the hour under the pointer is the one on show.
          if (sticks) { if (event.button === 0) { event.currentTarget.setPointerCapture(event.pointerId); pick(event) } return }
          // While a handle's end is held, another press does nothing.
          if (handling.current) return
          // A second finger is a pinch on the curve, whatever the first one had started.
          if (event.pointerType === 'touch') {
            fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
            if (fingers.current.size === 2 && shape) { pressedAt.current = null; setSweep(null); grip.current = null; setGripping(false); release(); pinch.current = { apart: apart(), from: shape, upright: upright() }; setShaping(true); onShaping(true); return }
          }
          const hold = canPick && event.button === 0 ? gripAt(event) : null
          if (hold) { event.currentTarget.setPointerCapture(event.pointerId); const region = hold.zone?.region ?? { from: null, to: null }, rise0 = lifts.find(sameAs(region))?.rise ?? 0
            // The top's dot follows the pointer: its height above the axis is what the rise is measured against.
            grip.current = { kind: hold.kind, region, side: hold.side, cy: hold.zone?.top.y ?? 0, y0: spot(event)[1], rise0, height: Math.max(axis - (hold.zone?.top.y ?? axis), 12) / (1 + rise0) }; setGripping(true); return }
          if (canPick && now && event.button === 0 && !onCurve(event)) {
            event.currentTarget.setPointerCapture(event.pointerId)
            pressedAt.current = priceAt(event)
            const [sx] = spot(event), inside = zones.find(zone => sx > zone.xl && sx < zone.xr && regions.some(sameAs(zone.region)))
            if (inside) slide.current = { region: inside.region, from: inside.region, at: edgeNear(pressedAt.current), moved: false }
            else setSweep(regionOf(edges, now, pressedAt.current, pressedAt.current))
            return
          }
          if (!shape || event.button !== 0) return
          const touch = event.pointerType === 'touch'
          // Where the curve is grabbed decides what moves: its middle moves the whole shape, an outer fifth pulls that tail alone.
          const bounds = event.currentTarget.getBoundingClientRect()
          const at = clamp(low + ((event.clientX - bounds.left) / bounds.width * width - plotLeft) / plotWidth * span)
          const below = priceCurve(shape).cdf(at)
          const on = anchorNear(event)
          const grab = on === 'body' ? 'body' as const : on === 'left' ? 'left' as const : on === 'right' ? 'right' as const
            : below < .2 ? 'left' as const : below > .8 ? 'right' as const : 'body' as const
          if (touch) setProbe(null)
          const start = { on, x: event.clientX, y: event.clientY, grab, at, width: event.currentTarget.getBoundingClientRect().width, moved: false, armed: !touch,
            timer: touch ? setTimeout(() => { start.armed = true; setHeld(true); navigator.vibrate?.(8) }, HOLD_MS) : undefined, from: shape, median: priceCurve(shape).quantile(.5) }
          drag.current = start
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerLeave={() => { setProbe(null); setOver(null); setHoveredAnchor(null) }}
        onPointerMove={event => {
          if (sticks) { if (event.currentTarget.hasPointerCapture(event.pointerId)) pick(event); if (event.pointerType !== 'touch') setOver(slotAt(event)); return }
          if (fingers.current.has(event.pointerId)) fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
          if (grip.current) return pullGrip(event)
          if (slide.current) pullSlide(priceAt(event))
          else if (pressedAt.current !== null && now) setSweep(regionOf(edges, now, pressedAt.current, priceAt(event)))
          if (event.pointerType !== 'touch') {
            const bounds = event.currentTarget.getBoundingClientRect()
            setProbe(clamp(low + ((event.clientX - bounds.left) / bounds.width * width - plotLeft) / plotWidth * span))
            if (!drag.current?.moved && !handling.current) setHoveredAnchor(anchorNear(event) ?? null)
          }
          if (pinch.current) {
            // Fingers side by side squeeze the width; one above the other stretch the middle taller or press it flat.
            const by = apart() / pinch.current.apart
            if (!pinch.current.upright) move(pinch.current.from, 1, by)
            else editMine(sharpen(pinch.current.from, by))
            return
          }
          const start = drag.current
          if (!start) return
          // A finger that moves before the hold registers is scrolling or pointing, not shaping.
          if (!start.armed) { if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) release(); return }
          // As in Metalog, a press that barely moves is a tap, not a drag.
          // The drag is measured from where it becomes one, so the curve starts moving from rest, not with a hop.
          if (!start.moved) {
            if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < 6) return
            start.moved = true; start.x = event.clientX; start.y = event.clientY
            // The handle steps aside while the line itself is dragged.
            setPicked(null)
            setShaping(true); onShaping(true)
            return
          }
          // Sideways moves the curve by the same distance on the price axis. Its peak follows the pointer: up makes it
          // taller and narrower, down flatter and wider.
          if (start.on === 'leftShoulder' || start.on === 'rightShoulder') {
            // A shoulder pulled up or outward fills the shoulders and thins the far tails; down or inward, the middle
            // grows pointier and the far tails longer. The median and the two tail dots hold still.
            const outward = (event.clientX - start.x) * (start.on === 'leftShoulder' ? -1 : 1)
            editMine(sharpen(start.from, Math.exp(-(outward + start.y - event.clientY) / 140)))
            return
          }
          const moved = (event.clientX - start.x) / start.width * width / plotWidth * span
          const grab = start.grab
          if (grab !== 'body') {
            // A tail follows the pointer both ways: sideways it reaches further or pulls in, and lifted it draws the
            // centre toward itself with the far side held still, pressed down it sends the centre back. Small
            // vertical wobble is ignored.
            const lift = event.clientY - start.y, rise = Math.sign(lift) * Math.max(0, Math.abs(lift) - 12)
            // The centre travels as far on the price axis as the pointer rises on screen. A shape that would not be
            // valid is not drawn: the curve waits where it was until the pointer comes back into reach.
            const toward = (grab === 'left' ? rise : -rise) / start.width * width / plotWidth * span / start.median
            const pulled = lean(start.from, grab, Math.max(.2, 1 + moved / start.at))
            const next = pulled && tilt(pulled, grab, Math.max(.5, 1 + toward))
            // Pressing a tail down narrows the curve, and it stops at the same narrowest width as every other gesture.
            if (next && !(fit && next[1] < NARROWEST * fit[1] && next[1] < start.from[1])) editMine(next)
            return
          }
          // With Shift held, up and down sharpen or flatten the middle instead of narrowing or widening the whole shape.
          if (event.shiftKey) { editMine(sharpen(start.from, Math.exp((start.y - event.clientY) / 140))); return }
          move(start.from, Math.max(.05, 1 + moved / start.median), Math.exp(Math.max(-2, Math.min(2, (event.clientY - start.y) / 140))))
        }}
        onPointerUp={event => {
          if (grip.current) { grip.current = null; setGripping(false); fingers.current.delete(event.pointerId); return }
          if (pressedAt.current !== null) { fingers.current.delete(event.pointerId); return endPick(event, true) }
          // A press on the curve's line that never became a drag is a click like any other: it picks that price.
          const start = drag.current
          const next = canPick && start && !start.moved && !start.on && now ? regionOf(edges, now, start.at, start.at) : null
          if (next) pickRegion(next)
          tap(); lift(event)
        }} onPointerCancel={event => { grip.current = null; setGripping(false); fingers.current.delete(event.pointerId); return pressedAt.current !== null ? endPick(event, false) : lift(event) }} onLostPointerCapture={event => { grip.current = null; setGripping(false); fingers.current.delete(event.pointerId); return pressedAt.current !== null ? endPick(event, false) : lift(event) }}
        onKeyDown={event => {
          if (event.key === 'Escape' && picked) { setPicked(null); event.preventDefault(); return }
          // Metalog's keys while a shape is drawn: arrows move it, Shift or up and down change its spread.
          if (shape && onMine && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
            event.preventDefault()
            const up = ['ArrowUp', 'ArrowRight'].includes(event.key)
            const wider = event.key === 'ArrowDown' || event.key === 'ArrowRight'
            return event.shiftKey || ['ArrowUp', 'ArrowDown'].includes(event.key) ? move(shape, 1, wider ? 1.05 : 1 / 1.05) : move(shape, up ? 1.015 : 1 / 1.015, 1)
          }
        }}>
        <desc id={descriptionId}>Bars show the chance of each price range divided by its width; the line is a smooth curve through them. The dashed bars at either end are the tails beyond the listed strikes.{shape ? ' Drag to draw your own shape: sideways to move it, up to make it taller and narrower, down to make it flatter and wider. The dots mark where it is held: tap a tail or the peak for a handle, then pull the handle longer or shorter, or turn it. Drag a dot on either shoulder up or outward to fill the shoulders and thin the far tails, down or inward for the reverse. Drag one of its tails sideways to pull that tail alone, or lift it to draw the centre toward that side. Pinch with one finger above the other, or hold Shift and drag up or down, to sharpen or flatten the middle. Pinch to narrow it or spread to widen it. The left and right arrows move it; up and down do the same as dragging.' : ''}</desc>
        <defs><pattern id={dots} width="7" height="7" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.7" className="dot-a" /><circle cx="5.5" cy="5" r="1.5" className="dot-b" /><circle cx="5" cy="1.5" r=".9" className="dot-c" />
        </pattern></defs>
        {!sticks && <>
        {bars.map(bar => {
          const left = x(bar.from), right = x(bar.to), top = y(bar.density), inset = right - left > 3 ? 1 : 0
          return <polygon key={bar.range.tierId} className={bar.tail ? 'chart-crowd-bar chart-tail' : 'chart-crowd-bar'} fill={`url(#${dots})`}
            points={`${left + inset},${axis} ${left + inset},${top} ${right - inset},${top} ${right - inset},${axis}`}
            tabIndex={0} aria-label={describe(bar.range)} />
        })}
        {bands.map(({ bar, lowest, highest }) => <rect key={bar.range.tierId} className="chart-band" pointerEvents="none"
          x={x(bar.from)} width={Math.max(0, round(x(bar.to) - x(bar.from)))} y={y(highest)} height={Math.max(1, round(y(lowest) - y(highest)))} />)}
        {now !== undefined && (() => {
          const at = x(clamp(now))
          const anchor = at < width * .15 ? 'start' : at > width * .85 ? 'end' : 'middle'
          // The slider sits in the top left corner of a wide chart: a price that far left is labelled just past its end.
          const clear = past ? 420 : 330, under = !!lead && width >= 660 && at < clear + 50
          return <g className="chart-now" pointerEvents="none">
            <line x1={at} x2={at} y1={axis} y2={plotTop} />
            <text x={under ? clear : at} y={plotTop - 8} textAnchor={under ? 'start' : anchor}>{past ? 'Then' : 'Now'} {formatPrice(now)}</text>
          </g>
        })()}
        {trails.map(old => <path key={old.age} className="chart-trail" pointerEvents="none" strokeOpacity={trailOpacity(old.age)} d={steps(old.line)} />)}
        {line && <path className="chart-crowd-curve" pointerEvents="none" d={steps(line)} />}
        {/* A drawn curve is a bet on the whole of it: everything under it is selected, the way a picked region is. */}
        {own && !zones.length && mineLine && <path className="chart-pick-area" pointerEvents="none" d={`${steps(mineLine)} L${plotLeft + plotWidth},${axis} L${plotLeft},${axis} Z`} />}
        {own && !zones.length && mineLine && <path className="chart-mine-curve" pointerEvents="none" d={steps(mineLine)} />}
        {zones.length > 0 && <g className="chart-pick" pointerEvents="none">
          {zones.map(zone => <path key={zone.xl} className="chart-pick-area" d={zone.area} />)}
          {/* Only the stretch that is picked is drawn as the person's: the rest of the curve is the market's. */}
          {zones.map(zone => <path key={zone.xl} className="chart-mine-curve" d={zone.edge} />)}
          {!sweep && zones.map(zone => <g key={zone.xl}>
            <circle className="chart-anchor" cx={zone.xl} cy={zone.sides[0]} r="5" />
            <circle className="chart-anchor" cx={zone.xr} cy={zone.sides[1]} r="5" />
            {zone.bar > 0 && <g className="chart-handle">
              <line x1={zone.top.x - zone.bar} y1={zone.top.y + zone.slant} x2={zone.top.x + zone.bar} y2={zone.top.y - zone.slant} />
              <circle className="chart-knob" cx={zone.top.x - zone.bar} cy={zone.top.y + zone.slant} r="5" />
              <circle className="chart-knob" cx={zone.top.x + zone.bar} cy={zone.top.y - zone.slant} r="5" />
            </g>}
            <circle className="chart-anchor" cx={zone.top.x} cy={zone.top.y} r="6" data-hot="true" />
          </g>)}
        </g>}
        {own && !zones.length && canPick && <g pointerEvents="none">
          <circle className="chart-anchor" cx={x(low)} cy={ends[0]} r="5" />
          <circle className="chart-anchor" cx={x(high)} cy={ends[1]} r="5" />
        </g>}
        {anchors && !ranging && (['left', 'leftShoulder', 'body', 'rightShoulder', 'right'] as const).map(name => <circle key={name} className="chart-anchor" pointerEvents="none" cx={anchors[name].x} cy={anchors[name].y} r={hoveredAnchor === name ? 6.5 : 5}
          data-picked={picked?.anchor === name ? 'true' : undefined} data-hot={hoveredAnchor === name ? 'true' : undefined} />)}
        {handle && !ranging && <g className="chart-handle">
          <line x1={handle.ends[0][0]} y1={handle.ends[0][1]} x2={handle.ends[1][0]} y2={handle.ends[1][1]} pointerEvents="none" />
          {handle.ends.map(([cx, cy], index) => <g key={index} data-inner={index} onPointerDown={grabKnob}
            onPointerMove={event => { event.stopPropagation(); if (event.pointerId === handling.current?.id) pull(event) }}
            onPointerUp={dropKnob} onPointerCancel={dropKnob} onLostPointerCapture={event => { if (event.pointerId === handling.current?.id) handling.current = null }}>
            {/* A wide, unseen target around the small knob, for a finger. */}
            <circle className="chart-knob-reach" cx={cx} cy={cy} r="20" />
            <circle className="chart-knob" cx={cx} cy={cy} r="6" pointerEvents="none" />
          </g>)}
        </g>}
        {trade?.after && <path className="chart-after" pointerEvents="none" d={bars.filter(bar => !bar.tail).map((bar, index) => {
          const level = y(Math.min(peak, trade.after![ranges.indexOf(bar.range)] / (bar.to - bar.from)))
          return `${index ? 'L' : 'M'}${x(bar.from)},${level} L${x(bar.to)},${level}`
        }).join(' ')} />}
        </>}
        {sticks && <g pointerEvents="none">
          {sticks.rungs.map(price => <g key={price}><line className="candle-rung" x1={LEFT} x2={width - RIGHT} y1={sticks.py(price)} y2={sticks.py(price)} /><text x={width - RIGHT} y={sticks.py(price) - 5} textAnchor="end">{formatPrice(price)}</text></g>)}
          {sticks.all.map((candle, index) => <g key={candle === candles!.live ? 'now' : candle.t} className="candle" data-on={sticks.on(candle) ? 'true' : undefined} data-over={index === over ? 'true' : undefined}>
            <line className="candle-wick" x1={sticks.cx(index)} x2={sticks.cx(index)} y1={sticks.py(candle.high)} y2={sticks.py(candle.low)} />
            <rect className="candle-body" x={round(sticks.cx(index) - sticks.wide / 2)} width={round(sticks.wide)} y={sticks.py(candle.to)} height={Math.max(1, round(sticks.py(candle.from) - sticks.py(candle.to)))} />
            <line className="candle-middle" x1={round(sticks.cx(index) - sticks.wide / 2)} x2={round(sticks.cx(index) + sticks.wide / 2)} y1={sticks.py(candle.middle)} y2={sticks.py(candle.middle)} />
          </g>)}
          {sticks.all.map((candle, index) => (candle === candles!.live || (sticks.all.length - 1 - index) % sticks.every === 0) && <text key={index} x={sticks.cx(index)} y={HEIGHT - 28} textAnchor={sticks.cx(index) < 40 ? 'start' : sticks.cx(index) > width - 40 ? 'end' : 'middle'}>{candle === candles!.live ? 'Now' : hour.format(candle.t * 1000)}</text>)}
          <path className="candle-spot" d={sticks.all.flatMap((candle, index) => candle.spot > 0 ? [`${sticks.cx(index)},${sticks.py(candle.spot)}`] : []).map((point, index) => `${index ? 'L' : 'M'}${point}`).join(' ')} />
          <text x={plotLeft + plotWidth / 2} y={HEIGHT - 6} textAnchor="middle">Hour saved (UTC)</text>
        </g>}
        <line x1={LEFT} x2={width - RIGHT} y1={axis} y2={axis} className="chart-axis" />
        {!sticks && <>
        {ticks.map(tick => <text key={tick}
          x={x(tick)} y={HEIGHT - 28} textAnchor={x(tick) < 40 ? 'start' : x(tick) > width - 40 ? 'end' : 'middle'}>
          {now ? formatMove(tick, now) : formatPrice(tick)}
        </text>)}
        {probe === null && open && wins?.flatMap(stretch => [stretch.from, stretch.to]).filter((price): price is number => price !== null && price > low && price < high)
          .map(price => <line key={price} className="chart-even" pointerEvents="none" x1={x(price)} x2={x(price)} y1={axis} y2={plotTop} />)}
        {reading ? probe !== null && <line className="chart-probe" pointerEvents="none" x1={x(reading.at)} x2={x(reading.at)} y1={axis} y2={plotTop} />
          : <text x={plotLeft + plotWidth / 2} y={HEIGHT - 6} textAnchor="middle">{now ? 'Move from the price now' : 'Price at expiry (USD)'}</text>}
        </>}
      </svg>
    <div className="distribution-legend">
      {depth && <span className="chart-note">{depth}</span>}
      {hovered ? <b className="chart-read">{hovered === candles?.live ? 'Now' : `${hour.format(hovered.t * 1000)} UTC`}: {hovered.spot > 0 && `price ${formatPrice(hovered.spot)}, `}even odds at {formatPrice(hovered.middle)}</b> : reading && <b className="chart-read">{formatPrice(reading.at)}: {reading.sides.below} below, {reading.sides.above} above{reading.mineAbove !== undefined && `. You say ${formatChance(reading.mineAbove)} above`}</b>}
      {sticks ? <><span className="distribution-body">Middle half of the odds</span><span className="distribution-wick">All but 1 in 10 each way</span><span className="distribution-middle">Even odds</span><span className="distribution-spot">Price then</span></> : <>
      <span className="distribution-crowd">Market</span>
      {trails.length > 0 && <span className="distribution-trail">Market earlier</span>}
      {bars.some(bar => bar.tail) && <span className="distribution-tail">Past the last strike</span>}
      {bands.length > 0 && <span className="distribution-band">Bid to ask</span>}
      {trade?.after && <span className="distribution-after">Market with your orders</span>}
      {(own || zones.length > 0) && <span className="distribution-mine">You</span>}
      {open && wins && wins.length > 0 && <span className="distribution-even">Break-even</span>}
      {/* A tail with no curve to shape it has no bar, so its share is stated here instead of dropped. */}
      {ranges.filter(range => (range.lower === null || range.upper === null) && !bars.some(bar => bar.range === range))
        .map(range => <span key={range.tierId}>{describe(range)}</span>)}
      </>}
    </div>
    </div>
    </div>
    {/* The column stays when a live read leaves the market without a curve: a vanished panel explains nothing. */}
    {/* Stacked, the trade sits below the chart and out of sight: this rides the bottom of the screen until it is reached. */}
    {onMine && open && shown && !hidden && <a className="trade-jump" href="#trade">{'legs' in shown ? `${shown.legs.length} ${shown.legs.length === 1 ? 'order' : 'orders'} ready` : 'No trade yet'} ↓</a>}
    {onMine && <div className="chart-side" id="trade">
      <h2>{changing ? 'Change your position' : 'What do you think?'}</h2>
      <p className="hint">{past ?? (shape ? <>{ranging && said && Math.abs(said.mine - said.market) < .003 ? 'Drag a top up or down, a side to resize' : ranging && said ? `You say ${Math.round(said.mine * 100)}% it ends here. The market says ${Math.round(said.market * 100)}%.` : <><span className="touch-only">Hold and draw the curve or tap</span><span className="mouse-only">Drag the curve or click</span> within it.</>}</> : 'These prices are too uneven to draw a shape on.')}
        {canReset && <button type="button" className="distribution-reset" onClick={() => { editMine(null); setRegions([]); setLifts([]); if (baseAmount) setAmount(baseAmount) }}>Reset</button>}
        {mine && !ranging && !lifts.length && !past && sharePath && <button type="button" className="distribution-reset" onClick={shareCurve}>{copied ? 'Link copied' : 'Share'}</button>}</p>
      {/* The trade form waits for a drawn shape, or a position already held. */}
      {!open && receipt && <p className="trade-live" role="status">{receipt}</p>}
      {(shape || ranging) && open && <Trade probe={probe} onProbe={setProbe} chance={chance} expected={expected} changing={changing} snapshot={changing ? Object.fromEntries(holdings!.map(leg => [leg.option.name, leg.amount])) : undefined} closeLegs={changing ? holdings!.map(leg => ({ instrument: leg.option.name, side: leg.amount > 0 ? 'sell' as const : 'buy' as const, amount: Math.abs(leg.amount), price: leg.option.mark })) : undefined} subaccountId={subaccountId} onTraded={onTraded} prepared={shown} live={live} onRequote={() => setAsked(asked + 1)} amount={amount} onAmount={editAmount} mode={mode} onMode={editMode} engaged={engaged} onEngaged={setEngaged} intentKey={intentKey} balance={balance} restingCount={restingCount} receipt={receipt} onReceipt={setReceipt} settleDate={settleDate}
      tick={specs?.tick ?? .01} x={x} width={width} left={LEFT} right={RIGHT} low={low} high={high} now={now} />}
    </div>}
    {/* After the side panel in the page's order, so a narrow screen shows the panel before the rest; wide, it sits under the chart. */}
    <div className="chart-more">{children}</div>
  </div>
}
