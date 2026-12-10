'use client'

import Link from 'next/link'
import { TRADING } from '@/lib/derive-wire'
import { ClosePosition, Execute } from './Execute'
import type { OrderLeg } from '@/lib/account'
import { useId, useState } from 'react'
import { Pick } from './Pick'
import { partOf, SLIPPAGE, type Prepared, type Refusal } from '@/domain/orders'
import { formatPrice } from '@/domain/ranges'

const dollars = (value: number) => `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const round = (value: number) => `${value < 0 ? '-' : ''}$${Math.round(Math.abs(value)).toLocaleString('en-US')}`
const REFUSALS: Record<Refusal['refused'], string> = {
  small: 'Too small to trade here. Try a larger amount.',
  unpriced: 'The book has no prices to build this trade right now.',
  fruitless: 'This bet costs more than it can pay right now.',
  narrow: 'Too small a region to bet against after fees. Widen it.',
  agrees: 'Your shape matches the market, so there is nothing to trade.',
  'needs-selling': 'This view needs options sold, so it can only be taken now.',
  losing: 'Even if your odds are right, this loses on average after fees.',
}

/**
 * The trade behind a drawn shape: the amount, take or rest, what the prepared orders win or lose at each price, the
 * orders themselves, and the button that would send them. Drawn on the chart's own price axis.
 */
export function Trade({ probe, onProbe: setProbe, chance, expected, prepared, live, onRequote, amount, onAmount, mode, onMode, tick, x, width, left, right, low, high, now, changing, snapshot, closeLegs, subaccountId, onTraded, engaged, onEngaged, intentKey, balance, restingCount, receipt, onReceipt, settleDate }: {
  /** The price pointed at, shared with the chart above so both read the same place. */
  probe: number | null
  onProbe: (price: number | null) => void
  /** How likely the profitable prices are. */
  chance?: { market: string; mine?: string }
  /** Expected profit or loss at expiry under the user's drawn curve. */
  expected?: number
  /** The person already holds a position here: the orders are the difference, and the numbers are the whole position's. */
  changing?: boolean
  snapshot?: Record<string, number>
  /** Reverse of the held position's legs, for closing inline without leaving the chart. */
  closeLegs?: OrderLeg[]
  subaccountId?: number
  onTraded?: () => void
  /** Held true while a sign-in, deposit or order is under way, so quotes and the button stay put. */
  engaged: boolean
  onEngaged: (engaged: boolean) => void
  /** Identifies the user's current shape, amount and mode, so finished Execute messages clear on edit. */
  intentKey: string
  /** Available Derive USDC balance for this asset's market group, when already connected. */
  balance?: number
  /** Open resting orders on this asset and date, when already connected. */
  restingCount?: number
  /** Preserved completion notice across a post-trade position reload. */
  receipt?: string | null
  onReceipt?: (text: string | null) => void
  /** Formatted settlement date for resting-order guidance. */
  settleDate?: string
  /** Null until a shape has been drawn: the form is there from the start, with nothing to send yet. */
  prepared: Prepared | Refusal | null
  /** Take: what the held orders would cost on the book this second; null when the book cannot fill them. */
  live?: number | null
  onRequote: () => void
  amount: string
  onAmount: (amount: string) => void
  mode: 'take' | 'rest'
  onMode: (mode: 'take' | 'rest') => void
  /** The option's price step, which sets how many decimals a limit price needs. */
  tick: number
  /** The chart's price scale and frame. */
  x: (price: number) => number
  width: number
  left: number
  right: number
  low: number
  high: number
  now?: number
}) {
  const clip = `pnl${useId().replace(/\W/g, '')}`
  const [pressed, setPressed] = useState(false)
  const ready = prepared && 'legs' in prepared ? prepared : null
  const point = (event: React.PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    const across = ((event.clientX - bounds.left) / bounds.width * width - left) / (width - left - right)
    setProbe(low + Math.min(1, Math.max(0, across)) * (high - low))
  }
  // The order pointed at in the list: its own line is drawn on the profit drawing.
  const [pointed, setPointed] = useState<string | null>(null)
  // Orders switched off to see the trade without them. A look only: what is sent is always every prepared order.
  const [off, setOff] = useState<readonly string[]>([])
  const flip = (name: string) => setOff(off.includes(name) ? off.filter(each => each !== name) : [...off, name])
  const part = ready?.legs.find(leg => leg.option.name === pointed)
  // A Take is sent with this ceiling on its total cost: the quote plus the allowed slip. The loss cannot pass it.
  const limit = ready ? ready.cost + (ready.slip ?? ready.cost * SLIPPAGE) : 0
  const slip = mode === 'take' ? limit - (ready?.cost ?? 0) : 0
  const emptyAmount = amount.trim() === ''
  const maxUsable = balance !== undefined ? Math.floor(balance) : 0
  return <section className="trade" aria-label="Your trade">
    <div className="trade-row trade-setup">
      <span className="trade-mode">{changing ? 'Take' : <Pick label="How to trade" value={mode} onPick={next => { setPressed(false); onMode(next as 'take' | 'rest') }}
        options={[{ value: 'take', text: 'Take' }, { value: 'rest', text: 'Rest' }]} />}</span>
      <label><span className="trade-amount">$<input aria-label="Amount in dollars" type="number" inputMode="decimal" min="1" step="1" value={amount} style={{ width: `${Math.max(1, amount.length) + .2}ch` }} onChange={event => { setPressed(false); onAmount(event.target.value) }} /></span> {mode === 'take' ? 'now' : 'on the book'}</label>
      <span className="hint">{mode === 'take' ? 'Fills at the book\'s prices when you press, within your limit.' : 'Posts your own prices. You pay if someone sells to you.'}</span>
      {balance !== undefined && <span className="hint trade-balance">Derive balance: <b>{dollars(balance)}</b>{!engaged && maxUsable >= 1 && Number(amount) !== maxUsable && <> <button type="button" className="distribution-reset" onClick={() => { setPressed(false); onAmount(String(maxUsable)) }}>Use all</button></>}</span>}
      {!!restingCount && <span className="hint trade-balance">{restingCount} resting order{restingCount === 1 ? '' : 's'} waiting on the book. <Link href="/positions">Manage</Link></span>}
    </div>
    {!prepared && <>
      <div className="trade-view">
        <dl className="trade-stats">
          <div><dt>Max loss</dt><dd className="loss">{round(Math.max(0, Number(amount) || 0))}</dd></div>
          <div><dt>Max profit</dt><dd className="trade-unknown">?</dd></div>
        </dl>
        <svg className="trade-chart" viewBox={`0 0 ${width} 150`} aria-hidden="true"><line className="trade-zero" x1={left} x2={width - right} y1="100" y2="100" /></svg>
        <p className="trade-where">Draw your shape to see where you profit</p>
      </div>
      <div className="trade-row trade-idle"><button type="button" disabled>{mode === 'take' ? 'Take now' : 'Post resting orders'}</button></div>
    </>}
    {prepared && !ready && <div className="trade-row trade-refused" role="status">
      <span>{emptyAmount ? 'Enter an amount to price this trade.'
        : changing && (prepared as Refusal).refused === 'agrees' ? 'Your shape matches the market.'
          : REFUSALS[(prepared as Refusal).refused]}</span>
      {!emptyAmount && (prepared as Refusal).refused === 'needs-selling' && <button type="button" className="quiet" onClick={() => { setPressed(false); onMode('take') }}>Switch to Take</button>}
      {!emptyAmount && (more => more && <button type="button" className="quiet" onClick={() => { setPressed(false); onAmount(String(more)) }}>Or try {dollars(more).replace(/\.00$/, '')}</button>)('refused' in prepared && prepared.refused === 'losing' ? prepared.more : undefined)}
      {!emptyAmount && (prepared as Refusal).refused === 'unpriced' && <button type="button" className="quiet" onClick={onRequote}>Try again</button>}
      {!emptyAmount && changing && (prepared as Refusal).refused === 'agrees' && TRADING && subaccountId !== undefined && closeLegs?.length && snapshot
        && <ClosePosition subaccountId={subaccountId} legs={closeLegs} snapshot={snapshot} onEngaged={onEngaged} onDone={text => { onReceipt?.(text ?? null); onTraded?.() }} />}
    </div>}
    {ready && (() => {
      // Straight between strikes, so these prices are every corner of the line.
      const prices = [low, ...new Set((ready.strikes ?? ready.legs.map(leg => leg.option.strike)).filter(strike => strike > low && strike < high).sort((a, b) => a - b)), high]
      const values = prices.map(ready.pnl)
      // The trade with the switched-off orders left out: its line, and how far it can lose or win, from zero on to twice the top price.
      const dropped = ready.legs.filter(leg => off.includes(leg.option.name)).map(partOf)
      const without = dropped.length ? (price: number) => ready.pnl(price) - dropped.reduce((sum, own) => sum + own(price), 0) : null
      const spread = without && [0, ...prices, high * 2].map(without)
      // While such a look is on, the drawing makes room for its line too, within the same eight times the cost either way.
      const seen = without ? [...values, ...prices.map(without)] : values, most = Math.max(ready.cost, ready.maxLoss) * 8
      const PANEL = 150, top = 12, bottom = PANEL - 12
      // A long shot's profit is cut off at eight times the cost, so the loss stays visible.
      const ceiling = Math.max(1, Math.min(Math.max(...seen), most)), floor = Math.max(Math.min(0, ...seen), Math.min(0, ...values, -most))
      const y = (value: number) => Math.round((top + (ceiling - Math.min(ceiling, value)) / (ceiling - floor) * (bottom - top)) * 100) / 100
      // One order's bend: its line with what it costs or pays up front left out, so it sits on zero where the option is worth nothing.
      const whole = part && partOf(part), side = part && (part.option.type === 'C' ? 'above' : 'below')
      const bend = whole && ((price: number) => whole(price) - whole(part.option.strike))
      // Drawn smaller when it would leave the drawing: the sentence gives its size, the line its place and direction.
      const far = bend ? bend(part.option.type === 'C' ? high : low) : 0
      const fit = Math.min(1, (far > 0 ? ceiling : -floor) * .9 / Math.abs(far || 1))
      const own = bend && ((price: number) => bend(price) * fit)
      const partLine = own && [low, part.option.strike, high].filter(price => price >= low && price <= high)
        .map(price => `${x(price)},${top + (ceiling - own(price)) / (ceiling - floor) * (bottom - top)}`).join(' ')
      const line = prices.map((price, index) => `${x(price)},${y(values[index])}`).join(' ')
      const withoutLine = without && prices.map(price => `${x(price)},${top + (ceiling - without(price)) / (ceiling - floor) * (bottom - top)}`).join(' ')
      const open = (values: number[], sign: number) => (values[values.length - 1] - values[values.length - 2]) * sign > 1e-6
      // The shading follows the look while orders are switched off, so the filled area is the trade being read.
      const area = `${x(low)},${y(0)} ${without ? prices.map(price => `${x(price)},${y(Math.max(floor, without(price)))}`).join(' ') : line} ${x(high)},${y(0)}`
      const regions = ready.regions.map(region => region.from === null ? `below ${formatPrice(region.to!)}` : region.to === null ? `above ${formatPrice(region.from)}`
        : `${formatPrice(region.from)} to ${formatPrice(region.to)}`).join(', ')
      // What is sent is exactly the prepared orders, as they stand when the button is pressed. Live price ticks must not restart a sign-in or a deposit under way.
      const sendingLegs = ready.legs.map(leg => ({ instrument: leg.option.name, side: leg.side, amount: leg.amount, price: leg.price, extra: leg.ours }))
      const asset = ready.legs[0]?.option.name.split('-')[0] ?? ''
      const sells = ready.legs.filter(leg => leg.side === 'sell'), buys = ready.legs.length - sells.length
      const hasThin = mode === 'take' && ready.legs.some(leg => leg.thin)
      // What taking now pays over the market's middle prices: the gap between each order's price and its mark.
      const crossing = mode === 'take' ? ready.legs.reduce((sum, leg) => sum + leg.amount * (leg.side === 'buy' ? leg.price - leg.option.mark : leg.option.mark - leg.price), 0) : 0
      return <>
        <div className="trade-view">
        <dl className="trade-stats">
          <div><dt>Max profit</dt><dd className={ready.maxProfit < 0 ? 'loss' : 'profit'}>{Number.isFinite(ready.maxProfit) ? round(ready.maxProfit) : 'No limit'}</dd></div>
        </dl>
        <svg className="trade-chart" viewBox={`0 0 ${width} ${PANEL}`} role="img"
          onPointerDown={point} onPointerMove={point}
          // A finger leaves as soon as it lifts: its line stays where it was put, so the odds there can be read.
          onPointerLeave={event => { if (event.pointerType !== 'touch') setProbe(null) }}
          aria-label={`Profit or loss by price at expiry: lose up to ${round(ready.maxLoss + slip)}, win ${Number.isFinite(ready.maxProfit) ? `up to ${round(ready.maxProfit)}` : 'without limit'}`}>
          <defs>
            <clipPath id={`${clip}a`}><rect x="0" y="0" width={width} height={y(0)} /></clipPath>
            <clipPath id={`${clip}c`}><rect x={left} y={top} width={width - left - right} height={bottom - top} /></clipPath>
            <clipPath id={`${clip}b`}><rect x="0" y={y(0)} width={width} height={PANEL - y(0)} /></clipPath>
            {/* The big chart's printed dots, twice the size because this drawing is shown at about half scale. */}
            {(['win', 'lose'] as const).map(tone => <pattern key={tone} id={`${clip}${tone}`} className={tone} width="14" height="14" patternUnits="userSpaceOnUse">
              <circle cx="4" cy="4" r="3.4" /><circle cx="11" cy="10" r="3" /><circle cx="10" cy="3" r="1.8" />
            </pattern>)}
          </defs>
          <polygon fill={`url(#${clip}win)`} points={area} clipPath={`url(#${clip}a)`} />
          <polygon fill={`url(#${clip}lose)`} points={area} clipPath={`url(#${clip}b)`} />
          <line className="trade-zero" x1={left} x2={width - right} y1={y(0)} y2={y(0)} />
          {now !== undefined && now > low && now < high && <line className="trade-now" x1={x(now)} x2={x(now)} y1={top} y2={bottom} />}
          <polyline className="trade-line" points={line} />
          {withoutLine && <polyline className="trade-without" points={withoutLine} clipPath={`url(#${clip}c)`} />}
          {partLine && !without && <polyline className="trade-part" points={partLine} clipPath={`url(#${clip}c)`} />}
          {probe !== null && <g className="trade-probe" pointerEvents="none">
            <line x1={x(probe)} x2={x(probe)} y1={top} y2={bottom} />
            <circle cx={x(probe)} cy={y(ready.pnl(probe))} r="7" />
          </g>}
          <text x={left + 6} y={top + 20}>{round(ceiling)}{ceiling < Math.max(...seen) || !Number.isFinite(ready.maxProfit) ? ' or more' : ''}</text>
          <text x={left + 6} y={y(0) - 6}>$0</text>
          {/* The loss is stated above; its label is drawn only where it has room under the zero line. */}
          {bottom - y(0) > 28 && <text x={left + 6} y={bottom - 5}>{round(floor)}</text>}
        </svg>
        {/* Profit is stated over the drawing and loss under it, each beside the side of the zero line it fills. */}
        <dl className="trade-stats trade-stats-under">
          <div><dt>{mode === 'take' ? 'Max loss' : 'Max loss if all fill'}</dt><dd className="loss">{round(ready.maxLoss + slip)}</dd></div>
        </dl>
        <p className="trade-where" aria-live="off">{probe === null ? <>Profit if it ends <b>{regions || 'nowhere'}</b>.{regions && chance && (chance.mine ? ` You give that ${chance.mine}, the market ${chance.market}.` : ` The market gives that ${chance.market}.`)}</>
          : <>At {formatPrice(probe)} you {ready.pnl(probe) >= 0 ? 'make' : 'lose'} <b className={ready.pnl(probe) >= 0 ? 'profit' : 'loss'}>{round(Math.abs(ready.pnl(probe)))}</b></>}</p>
        {probe === null && expected !== undefined && Number.isFinite(expected) && <p className="trade-where">Average if your odds are right: <b className={expected >= 0 ? 'profit' : 'loss'}>{expected >= 0 ? '+' : '-'}{round(Math.abs(expected))}</b>{expected < 0 && crossing >= 1 && <>. Taking now costs <b>{round(crossing)}</b> over mid prices; resting names your own.</>}</p>}
        </div>
        {ready.legs.length === 0 ? <div className="trade-row trade-idle">
          <button type="button" disabled>Change now</button>
          {TRADING && subaccountId !== undefined && closeLegs?.length && snapshot && <ClosePosition subaccountId={subaccountId} legs={closeLegs} snapshot={snapshot} onEngaged={onEngaged} onDone={text => { onReceipt?.(text ?? null); onTraded?.() }} />}
          {receipt ? <span className="trade-live" role="status">{receipt} <Link href="/positions">See your positions</Link></span>
            : <span className="hint trade-needs">Drag the curve or change the amount to adjust, or <Link href="/positions">manage on Your positions</Link>.</span>}
        </div> : <>
        <details className="trade-orders">
          <summary>{ready.legs.length} order{ready.legs.length === 1 ? '' : 's'}, {dollars(ready.fees + ready.ours)} in fees</summary>
          <p className="hint">{!part ? 'Point at an order to see its part. Click it to see the trade without it.' : part.side === 'buy'
            ? <>Makes <b>{dollars(part.amount)}</b> per $1 {side} {formatPrice(part.option.strike)}. Costs {dollars(part.amount * part.price)}.</>
            : <>Loses <b>{dollars(part.amount)}</b> per $1 {side} {formatPrice(part.option.strike)}. Pays you {dollars(part.amount * part.price)} now.</>}</p>
          <table>
            <thead><tr><th scope="col">Side</th><th scope="col">Option</th><th scope="col">Amount</th><th scope="col">Price</th></tr></thead>
            <tbody>{ready.legs.map(leg => <tr key={leg.option.name} tabIndex={0} aria-current={pointed === leg.option.name || undefined} data-off={off.includes(leg.option.name) || undefined}
              onClick={() => flip(leg.option.name)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); flip(leg.option.name) } }}
              onPointerMove={() => setPointed(leg.option.name)} onPointerLeave={event => event.pointerType === 'mouse' && setPointed(null)}
              onFocus={() => setPointed(leg.option.name)} onBlur={() => setPointed(null)}>
              <td className={leg.side}>{leg.side === 'buy' ? 'Buy' : 'Sell'}</td>
              <td>{formatPrice(leg.option.strike)} {leg.option.type === 'C' ? 'call' : 'put'}</td>
              <td>{leg.amount}{leg.thin && <small>More than the book shows</small>}{mode === 'rest' && leg.option.bid > 0 && leg.price <= leg.option.bid && <small className="trade-behind">Behind best bid</small>}</td>
              <td>${leg.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.max(2, Math.ceil(-Math.log10(tick))) })}</td>
            </tr>)}</tbody>
          </table>
          {spread && <p className="hint trade-sum" role="status">Without {dropped.length === 1 ? 'that order' : `those ${dropped.length} orders`}: max loss <b>{open(spread, -1) ? 'no limit' : round(Math.max(0, -Math.min(...spread)))}</b>, max profit <b>{open(spread, 1) ? 'no limit' : round(Math.max(...spread))}</b>, drawn as the dashed line. All {ready.legs.length} orders are still sent.</p>}
          <p className="hint trade-sum">{changing ? 'Together these orders turn your position into the line above.' : <>
            {buys === 1 ? 'The buy pays' : `The ${buys} buys pay`} where you see more chance than the market.{' '}
            {sells.length > 0 && <>{sells.length === 1 ? 'The sell brings' : `The ${sells.length} sells bring`} in {dollars(sells.reduce((sum, leg) => sum + leg.amount * leg.price, 0))} now by giving up profit where you see less.{' '}</>}
            Together: profit if it ends {regions}, and never lose more than {round(ready.maxLoss + slip)}.
          </>}</p>
        </details>
        {hasThin && <p className="trade-warn" role="status">Larger than the top of the book. Market makers may quote a different price.</p>}
        {mode === 'rest' ? <div className="trade-row">
          {TRADING ? <Execute key={mode} label={`Post ${ready.legs.length} resting order${ready.legs.length === 1 ? '' : 's'}`} asset={asset} mode="rest" legs={sendingLegs} needs={ready.maxLoss} ceiling={ready.maxLoss} tick={tick} intentKey={intentKey} onEngaged={onEngaged} onDone={text => { onReceipt?.(text ?? null); onTraded?.() }}
            note={<span className="trade-live">Up to <b>{dollars(ready.maxLoss)}</b> if all fill{settleDate ? `, waiting up to ${settleDate}` : ''}.</span>} /> : <>
            <button type="button" onClick={() => setPressed(true)}>Post {ready.legs.length} resting order{ready.legs.length === 1 ? '' : 's'}</button>
            <span className="trade-live" role={pressed ? 'status' : undefined}>{pressed ? 'Trading is not connected yet. Nothing was sent.' : <>Up to <b>{dollars(ready.maxLoss)}</b> if all fill{settleDate ? `, waiting up to ${settleDate}` : ''}.</>}</span>
          </>}
        </div> : engaged || (live != null && live <= limit) ? <div className="trade-row">
          {/* One price: what these orders cost this second. The line under it is the promise that goes with it. */}
          {TRADING ? <Execute key={mode} label={!changing ? `Take now for ${dollars(live ?? ready.cost)}` : (live ?? ready.cost) >= 0 ? `Change now for ${dollars(live ?? ready.cost)}` : `Change now and get ${dollars(-(live ?? ready.cost))}`}
            asset={asset} mode="take" legs={sendingLegs} needs={Math.max(0, limit)} ceiling={limit} extra={ready.ours} tick={tick} intentKey={intentKey} onEngaged={onEngaged} snapshot={changing ? snapshot : undefined} onDone={text => { onReceipt?.(text ?? null); onTraded?.() }}
            note={<span className="trade-live">The price moves with the market. {limit >= 0 ? <>You never pay more than <b>{dollars(limit)}</b>.</> : <>You never get less than <b>{dollars(-limit)}</b>.</>}</span>} /> : <>
            <button type="button" onClick={() => setPressed(true)}>Take now for {dollars(live ?? ready.cost)}</button>
            <span className="trade-live" role={pressed ? 'status' : undefined}>{pressed ? 'Trading is not connected yet. Nothing was sent.' : <>The price moves with the market. You never pay more than <b>{dollars(limit)}</b>.</>}</span>
          </>}
        </div> : <div className="trade-row">
          <button type="button" className="quiet" onClick={() => { setPressed(false); onRequote() }}>Update prices</button>
          <span role="status">{live == null ? 'The book has thinned out under these orders.' : `The book moved past your ${dollars(limit)} limit.`}</span>
        </div>}
        </>}
      </>
    })()}
  </section>
}
