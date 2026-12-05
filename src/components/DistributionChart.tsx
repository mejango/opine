'use client'

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { change, costNow, holding, prepare, restLimit, SLIPPAGE, targetAtStrikes, volAtPrice, type BookOption, type HeldLeg, type Prepared, type Refusal, type Specs } from '@/domain/orders'
import { brush, sharesOfView, densityLine, formatPrice, plotOf, rangeEdges, remap, smoothShareAtOrAbove, viewCurve, viewRatio, type RangeBin, chanceEitherSide, formatChance, middlePrice } from '@/domain/ranges'

import { Trade } from './Trade'

const LEFT = 8, RIGHT = 8, TOP = 24, BOTTOM = 51
// The brush: how wide it is, as a part of the chart's price span, and how far each touch pulls the line toward the hand.
const BRUSH = .05, PULL = .3

/** Metalog's PositionChart over prices: the market's share per range, a curve fitted through it, and the user's own curve. */
type Props = {
  /** Shown under the chart, in its own column. */
  children?: ReactNode
  /** One line of fact about the market, shown first in the legend. */
  note?: string
  /** Folds the chart and its side panel away, leaving what sits under the chart. */
  hidden?: boolean
  /** How much money stands behind these odds, as one line under the note. */
  depth?: string
  ranges: RangeBin[]
  /** Probability per range. */
  shares: number[]
  /** The price now. */
  now?: number
  /** Shares per range for the narrowest and the widest shape the book's bids and asks allow. */
  band?: readonly [number[], number[]]
  /** The user's own shape, as metalog coefficients of log price. */
  /** The person's own view: for each range, how many times the market's chance they give it. */
  mine?: number[] | null
  onMine?: (mine: number[] | null) => void
  /** The live book and the asset's trading rules, for preparing orders. */
  book?: readonly BookOption[]
  specs?: Specs
  /** Shares per range if these options' best bids stood at these vols. */
  reprice?: (bids: Record<string, number>) => number[] | null
  /** What the person already holds on this asset and date, and the curve read back from it. Drawing away from that curve changes the position. */
  held?: HeldLeg[] | null
  base?: number[] | null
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

function Chart({ note, hidden, depth, ranges, shares, now, band, mine, onMine, book, specs, reprice, forward, years, held: holdings, base, onTraded, onShaping, children }: Props & { onShaping: (on: boolean) => void }) {
  const drag = useRef<{ x: number; y: number; moved: boolean; armed: boolean; timer?: ReturnType<typeof setTimeout> } | null>(null)
  // The height scale as it stood when a stroke began: the chart must not rescale under the hand that is drawing on it.
  const [heldPeak, setHeldPeak] = useState<number | null>(null)
  // A finger must rest on the chart for a moment before it shapes the curve, so a swipe still scrolls the page.
  const HOLD_MS = 180
  const [held, setHeld] = useState(false)
  // True while a drag or pinch is reshaping the curve: the trade below waits for the hand to let go.
  const [shaping, setShaping] = useState(false)
  const release = () => { clearTimeout(drag.current?.timer); drag.current = null; setHeld(false); setHeldPeak(null); if (shaping) { setShaping(false); onShaping(false) } }
  // Two fingers pinch the curve narrower or spread it wider, by how far apart they are against where they started.
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ apart: number; from: number[] } | null>(null)
  const apart = () => { const [a, b] = [...fingers.current.values()]; return a && b ? Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)) : 0 }
  const lift = (event: { pointerId: number }) => { fingers.current.delete(event.pointerId); pinch.current = null; release() }
  // What the wheel listener below reshapes: it is attached once, so it reads the latest shape from here.
  const reshaping = useRef<{ shape: number[] | null; move?: (from: number[], times: number, spread: number) => void }>({ shape: null })
  useEffect(() => {
    const chart = element.current
    // Once the hold has registered, the page must not scroll under the finger. React's own touch listeners cannot stop it.
    const stay = (event: TouchEvent) => { if ((drag.current?.armed || pinch.current) && event.cancelable) event.preventDefault() }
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
  const fixed = frame?.strikes === strikes ? frame : undefined
  const { edges, curve, low, high, bars, line, marketPeak } = useMemo(() => plotOf(ranges, shares, fixed), [ranges, shares, fixed])
  if (curve && !fixed) setFrame({ strikes, low, high })
  const market = curve
  // The price under a mouse pointer, to read the chance of ending either side of it.
  const [probe, setProbe] = useState<number | null>(null)
  const own = useMemo(() => {
    if (!mine || !market) return null
    // The line is the market's own curve, raised or lowered at each price by how the view differs from the market there.
    const ratio = viewRatio(ranges, mine), given = sharesOfView(shares, mine)
    const line = densityLine(market, low, high).map(bucket => ({ ...bucket, density: bucket.density * ratio((bucket.lower + bucket.upper) / 2) }))
    const above = (price: number | null, open: number) => price === null ? open : smoothShareAtOrAbove(ranges, given, market.cdf, price)
    return { line, above, shares: given }
  }, [mine, market, ranges, shares, low, high])
  // The band's reach on each bar that has both edges: the lowest and highest density the two shapes and the estimate give it.
  const bands = band ? bars.flatMap(bar => {
    if (bar.tail) return []
    const index = ranges.indexOf(bar.range), densities = [bar.density, ...band.map(side => side[index] / (bar.to - bar.from))]
    return [{ bar, lowest: Math.min(...densities), highest: Math.max(...densities) }]
  }) : []
  // How much the user puts behind their shape: the most they can lose.
  const [amount, setAmount] = useState('100')
  const [chosen, setMode] = useState<'take' | 'rest'>('take')
  // A held position is changed by trading the difference now: selling part of it cannot wait on the book as a buy can.
  const changing = !!holdings?.length, mode = changing ? 'take' : chosen
  const holdKey = holdings?.map(leg => `${leg.option.name}:${leg.amount}`).join() ?? ''
  // The amount starts at what the position can lose as it stands, so leaving it alone asks for nothing more.
  const [sizedFor, setSizedFor] = useState('')
  if (sizedFor !== holdKey) {
    setSizedFor(holdKey)
    const stands = holdings?.length ? holding(holdings) : null
    if (stands) setAmount(String(Math.max(1, Math.ceil(stands.maxLoss))))
  }
  // Until the curve is moved off the one read from the position, the panel shows the position as it stands.
  const standing = changing && mine === (base ?? null) ? holding(holdings!) : null
  // The trade is a quote, held still while the book ticks under it: it is prepared again when the shape, the amount
  // or the mode changes, every ten seconds, or when the user asks. Live prices show beside the button, not in the orders.
  const [asked, setAsked] = useState(0)
  // Left alone, the quote is prepared again every ten seconds, counted from the user's last change.
  const editing = mine != null
  useEffect(() => {
    if (!editing) return
    const again = setInterval(() => setAsked(count => count + 1), 10_000)
    return () => clearInterval(again)
  }, [editing, mine, amount, mode])
  const key = mine && market && own?.shares && book && specs && now ? `${mine.join()}|${amount}|${mode}|${asked}|${holdKey}` : ''
  const [trade, setTrade] = useState<{ key: string; prepared: Prepared | Refusal; after: number[] | null } | null>(null)
  if ((trade?.key ?? '') !== key && !(shaping && trade)) {
    if (!key || !mine || !market || !own?.shares || !book || !specs || !now) setTrade(null)
    else {
      const user = viewCurve(ranges, own.shares, market)
      // A Take is sized a little under the amount, so the book can move against it before the press and still fit.
      const knots = targetAtStrikes(ranges, shares, own.shares)
      const prepared = changing ? change({ knots, book, specs, spot: now, amount: Number(amount), held: holdings! })
        : prepare({ knots, book, specs, spot: now, amount: Number(amount) / (mode === 'take' ? 1 + SLIPPAGE : 1), mode, limit: option => restLimit(option, user, market, specs.tick) })
      // Resting buys become the best bids, which is how they move the shape everyone sees. If any bid's vol cannot be
      // found, the moved shape is withheld.
      const bids = mode === 'rest' && 'legs' in prepared && forward && years ? prepared.legs.map(leg => [leg.option.name, volAtPrice(leg.option, leg.price, forward, years)] as const) : []
      const after = bids.length && bids.every(([, vol]) => vol > 0) ? reprice?.(Object.fromEntries(bids)) ?? null : null
      setTrade({ key, prepared, after })
    }
  }
  const live = trade && 'legs' in trade.prepared && mode === 'take' && book && specs && now ? costNow(trade.prepared.legs, book, specs, now) : undefined
  // The user's shape starts as the market's: the first drag or arrow key makes it theirs, with nothing to switch on.
  const count = shares.length, untouched = useMemo(() => Array<number>(count).fill(1), [count])
  const shape = onMine && market ? mine ?? untouched : null
  // Keys, a pinch and a trackpad squeeze move or stretch the whole view.
  const move = (from: number[], times: number, spread: number) => { if (market) onMine?.(remap(ranges, shares, from, market, times, spread)) }
  useEffect(() => { reshaping.current = { shape, move } })
  // The frame grows to hold the user's curve whole, so its peak is never cut off at the top.
  const peak = heldPeak ?? Math.max(marketPeak, ...bands.map(item => item.highest), ...(own ? own.line.map(bucket => bucket.density) : []))
  const span = high - low
  const plotLeft = LEFT, plotWidth = width - LEFT - RIGHT, plotHeight = HEIGHT - TOP - BOTTOM
  const axis = HEIGHT - BOTTOM
  // Rounded so the server's markup and the browser's agree to the last digit.
  const round = (value: number) => Math.round(value * 100) / 100
  const x = (value: number) => round(plotLeft + (value - low) / span * plotWidth)
  const y = (value: number) => round(axis - value / peak * plotHeight)
  const clamp = (value: number) => Math.min(high, Math.max(low, value))
  const describe = (range: RangeBin) => `${range.label}: ${(shares[ranges.indexOf(range)] * 100).toFixed(1)}%`
  // Bar edges are labeled left to right, skipping any that would sit on the label before it; the last edge always shows.
  const LABEL_SPACE = 64
  const ticks = edges.reduce<number[]>((kept, edge, index) => {
    const last = index === edges.length - 1
    if (last) while (kept.length && x(edge) - x(kept[kept.length - 1]) < LABEL_SPACE) kept.pop()
    return last || !kept.length || x(edge) - x(kept[kept.length - 1]) >= LABEL_SPACE ? [...kept, edge] : kept
  }, [])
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
  if (drawn !== (!!mine && (drawn || !shaping))) setDrawn(!drawn)
  const open = drawn || changing
  return <div className="chart-layout" data-side={onMine ? 'true' : undefined} data-open={open ? 'true' : undefined} data-hidden={hidden ? 'true' : undefined}>
    <div className="chart-main">
    <div className="chart-frame" data-dwell={dwell && !shaping ? 'true' : undefined}
      onPointerMove={() => { setDwell(false); clearTimeout(resting.current); resting.current = setTimeout(() => setDwell(true), 600) }}
      onPointerLeave={() => { setDwell(false); clearTimeout(resting.current) }}>
      <svg ref={element} className="chart" data-editing={shape ? 'true' : undefined} data-held={held ? 'true' : undefined} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label="Probability distribution of the price at expiry" tabIndex={0} aria-describedby={descriptionId}
        onPointerDown={event => {
          if (event.pointerType === 'touch') {
            fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
            if (fingers.current.size === 2 && shape) { release(); pinch.current = { apart: apart(), from: shape }; setShaping(true); onShaping(true); return }
          }
          if (!shape || event.button !== 0) return
          const touch = event.pointerType === 'touch'
          const start = { x: event.clientX, y: event.clientY, moved: false, armed: !touch,
            timer: touch ? setTimeout(() => { start.armed = true; setHeld(true); navigator.vibrate?.(8) }, HOLD_MS) : undefined }
          drag.current = start
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerLeave={() => setProbe(null)}
        onPointerMove={event => {
          if (event.pointerType !== 'touch') {
            const bounds = event.currentTarget.getBoundingClientRect()
            setProbe(clamp(low + ((event.clientX - bounds.left) / bounds.width * width - plotLeft) / plotWidth * span))
          }
          if (fingers.current.has(event.pointerId)) fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
          if (pinch.current) {
            move(pinch.current.from, 1, apart() / pinch.current.apart)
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
            setShaping(true); onShaping(true); setHeldPeak(peak)
          }
          // The line is painted toward the pointer: where the hand is, it rises or sinks to meet it, and its neighbours follow.
          const bounds = event.currentTarget.getBoundingClientRect()
          const at = clamp(low + ((event.clientX - bounds.left) / bounds.width * width - plotLeft) / plotWidth * span)
          const asked = Math.max(0, Math.min(peak, (axis - (event.clientY - bounds.top) / bounds.height * HEIGHT) / plotHeight * peak))
          const height = (price: number) => line?.find(bucket => bucket.upper >= price)?.density ?? 0
          onMine?.(brush(ranges, shares, height, shape!, at, asked, span * BRUSH, PULL))
        }}
        onPointerUp={lift} onPointerCancel={lift} onLostPointerCapture={lift}
        onKeyDown={event => {
          // Metalog's keys while a shape is drawn: arrows move it, Shift or up and down change its spread.
          if (shape && onMine && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
            event.preventDefault()
            const up = ['ArrowUp', 'ArrowRight'].includes(event.key)
            const wider = event.key === 'ArrowDown' || event.key === 'ArrowRight'
            return event.shiftKey || ['ArrowUp', 'ArrowDown'].includes(event.key) ? move(shape, 1, wider ? 1.05 : 1 / 1.05) : move(shape, up ? 1.015 : 1 / 1.015, 1)
          }
        }}>
        <desc id={descriptionId}>Bars show the chance of each price range divided by its width; the line is a smooth curve through them. The dashed bars at either end are the tails beyond the listed strikes.{shape ? ' Draw on the chart to shape your own line: it rises or sinks to meet the pointer. Arrow keys move the whole shape or change its spread.' : ''}</desc>
        <defs><pattern id={dots} width="7" height="7" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.7" className="dot-a" /><circle cx="5.5" cy="5" r="1.5" className="dot-b" /><circle cx="5" cy="1.5" r=".9" className="dot-c" />
        </pattern></defs>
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
          return <g className="chart-now" pointerEvents="none">
            <line x1={at} x2={at} y1={axis} y2={TOP} />
            <text x={at} y={TOP - 8} textAnchor={anchor}>Now {formatPrice(now)}</text>
          </g>
        })()}
        {line && <path className="chart-crowd-curve" pointerEvents="none" d={steps(line)} />}
        {own && <path className="chart-mine-curve" pointerEvents="none" d={steps(own.line)} />}
        {trade?.after && <path className="chart-after" pointerEvents="none" d={bars.filter(bar => !bar.tail).map((bar, index) => {
          const level = y(Math.min(peak, trade.after![ranges.indexOf(bar.range)] / (bar.to - bar.from)))
          return `${index ? 'L' : 'M'}${x(bar.from)},${level} L${x(bar.to)},${level}`
        }).join(' ')} />}
        <line x1={LEFT} x2={width - RIGHT} y1={axis} y2={axis} className="chart-axis" />
        {ticks.map(tick => <text key={tick}
          x={x(tick)} y={HEIGHT - 28} textAnchor={x(tick) < 40 ? 'start' : x(tick) > width - 40 ? 'end' : 'middle'}>
          {formatPrice(tick)}
        </text>)}
        {reading ? probe !== null && <line className="chart-probe" pointerEvents="none" x1={x(reading.at)} x2={x(reading.at)} y1={axis} y2={TOP} />
          : <text x={plotLeft + plotWidth / 2} y={HEIGHT - 6} textAnchor="middle">Price at expiry (USD)</text>}
      </svg>
    <div className="distribution-legend">
      {note && <span className="chart-note">{note}</span>}
      {depth && <span className="chart-note">{depth}</span>}
      {reading && <b className="chart-read">{formatPrice(reading.at)}: {reading.sides.below} below, {reading.sides.above} above{reading.mineAbove !== undefined && `. You say ${formatChance(reading.mineAbove)} above`}</b>}
      <span className="distribution-crowd">Market</span>
      {bars.some(bar => bar.tail) && <span className="distribution-tail">Past the last strike</span>}
      {bands.length > 0 && <span className="distribution-band">Bid to ask</span>}
      {trade?.after && <span className="distribution-after">Market with your orders</span>}
      {own && <span className="distribution-mine">You</span>}
      {/* A tail with no curve to shape it has no bar, so its share is stated here instead of dropped. */}
      {ranges.filter(range => (range.lower === null || range.upper === null) && !bars.some(bar => bar.range === range))
        .map(range => <span key={range.tierId}>{describe(range)}</span>)}
    </div>
    </div>
    </div>
    {/* The column stays when a live read leaves the market without a curve: a vanished panel explains nothing. */}
    {onMine && <div className="chart-side">
      <h2>{changing ? 'Change your position' : 'What do you think?'}</h2>
      <p className="hint">{shape ? <><span className="touch-only">Hold and draw</span><span className="mouse-only">Draw</span> your curve on the chart</> : 'These prices are too uneven to draw a shape on.'}
        {own && onMine && <button type="button" className="distribution-reset" onClick={() => onMine(null)}>Reset</button>}</p>
      {/* The trade form waits for a drawn shape, or a position already held. */}
      {shape && open && <Trade changing={changing} snapshot={changing ? Object.fromEntries(holdings!.map(leg => [leg.option.name, leg.amount])) : undefined} onTraded={onTraded} prepared={standing ?? (mine && trade ? trade.prepared : null)} live={live} onRequote={() => setAsked(asked + 1)} amount={amount} onAmount={setAmount} mode={mode} onMode={setMode}
      tick={specs?.tick ?? .01} x={x} width={width} left={LEFT} right={RIGHT} low={low} high={high} now={now} />}
    </div>}
    {/* After the side panel in the page's order, so a narrow screen shows the panel before the rest; wide, it sits under the chart. */}
    <div className="chart-more">{children}</div>
  </div>
}
