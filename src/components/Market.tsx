'use client'

import { useSearchParams } from 'next/navigation'
import { Pick } from './Pick'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Coefficients } from '@/domain/distribution'
import { impliedDistribution, sharesWithBids } from '@/domain/implied'
import { sharesFromHeld, type HeldLeg, type Specs } from '@/domain/orders'
import { decodeCurve, fitShares, formatPrice, plotOf, rangeEdges } from '@/domain/ranges'
import type { Position } from '@/lib/account'
import { client, current, restore, watch } from '@/lib/session'
import { TRADING, depth, fullDay, parseChain, until, type Expiry, type Tickers } from '@/lib/derive-wire'
import { useLiveTickers } from '@/lib/live'
import { DistributionChart } from './DistributionChart'
import { TimeBar } from './TimeBar'
import { setPast, usePast, usePastState, useCandles, useTrail } from '@/lib/past'
import { candleFrom } from '@/domain/history'

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** The question, its two choices, and the answer: drawn from the server's first read, then kept current by Derive's socket. */
export function Market({ assets, asset, expiries, expiry, tickers: first, specs, error, now, children }: {
  assets: string[]
  asset: string
  expiries: Expiry[]
  expiry?: Expiry
  tickers?: Tickers
  specs?: Specs
  error?: string
  /** The server's clock at the read, so the server and the browser print the same "in X days". */
  now: number
  /** Shown under the chart's notes: the asset's other dates. */
  children?: ReactNode
}) {
  const { tickers, live: connected } = useLiveTickers(first)
  const searchParams = useSearchParams()
  // Hide changes only the address, so nothing is read again: the chart folds away and the dates stay. A date's card brings it back.
  const hidden = searchParams.get('expiry') === 'all'
  // The first read fixes both the strikes the chart spans and its price bounds (used to ignore off-market `?v=` links).
  const initial = useMemo(() => {
    try {
      if (!first || !expiry) return undefined
      const implied = impliedDistribution(parseChain(first, expiry.at))
      const { low, high } = plotOf(implied.ranges, implied.shares)
      return { edges: rangeEdges(implied.ranges), bounds: { low, high } }
    } catch { return undefined }
  }, [first, expiry])
  const edges = initial?.edges
  // The user's own shape, seeded from a shared link (`?v=...`) when its middle sits inside this market's price range.
  const [mine, setMine] = useState<Coefficients | null>(() => initial ? decodeCurve(searchParams.get('v'), initial.bounds) : null)
  const read = useMemo(() => {
    if (!tickers || !expiry) return null
    try {
      const chain = parseChain(tickers, expiry.at)
      const implied = impliedDistribution(chain, edges)
      // The same strikes with every vol moved to the typical bid, then the typical ask: the narrowest and widest shapes.
      const side = (shift: number) => {
        try { const { shares } = impliedDistribution(chain, rangeEdges(implied.ranges), shift); return shares.length === implied.shares.length ? shares : null }
        catch { return null }
      }
      const narrow = side(-implied.slack.below), wide = side(implied.slack.above)
      const reprice = (bids: Record<string, number>) => sharesWithBids(chain, rangeEdges(implied.ranges), bids)
      return { chain, implied, reprice, band: narrow && wide && implied.slack.below + implied.slack.above > 0 ? [narrow, wide] as const : undefined }
    } catch (failure) {
      return { failure: failure instanceof Error ? failure.message : 'These prices could not be read.' }
    }
  }, [tickers, expiry, edges])
  const problem = error ?? read?.failure
  // Pulled back in time, the chart shows the saved odds and nothing can be drawn or traded on them.
  const old = usePast(expiry && `${asset}-${expiry.date}`)
  const then = old && old !== 'absent' ? old : null
  const trail = useTrail(expiry && `${asset}-${expiry.date}`)
  // Asked for candles, the chart draws the saved hours as one each, and the odds as they stand now as the last.
  const saved = useCandles(expiry && `${asset}-${expiry.date}`), { at } = usePastState()
  const live = read?.implied, spot = read?.chain?.spot
  const candles = useMemo(() => saved && { saved, live: live ? candleFrom(0, spot ?? 0, live.ranges, live.shares) : null }, [saved, live, spot])

  // What this wallet already holds on this asset and date, plus its Derive free margin for this market group, when connected. It never prompts.
  const [positions, setPositions] = useState<Position[]>([])
  const [subaccountId, setSubaccountId] = useState<number | undefined>(undefined)
  const [restingCount, setRestingCount] = useState(0)
  const [balance, setBalance] = useState<number | undefined>(undefined)
  const date = expiry?.date
  const reload = useCallback(async () => {
    try {
      const session = current() ?? await restore()
      if (!session || !date) { setPositions([]); setSubaccountId(undefined); setRestingCount(0); setBalance(undefined); return }
      const all = await session.lib.holdings(await client(session), session.signer.address)
      const matchingAccount = all.find(account => account.positions.some(leg => leg.instrument.startsWith(`${asset}-${date}-`)))
      setPositions(matchingAccount ? matchingAccount.positions.filter(leg => leg.instrument.startsWith(`${asset}-${date}-`)) : [])
      setSubaccountId(matchingAccount?.subaccountId)
      setRestingCount(all.flatMap(account => account.orders).filter(order => order.instrument.startsWith(`${asset}-${date}-`)).length)
      const matching = all.filter(account => account.assets.includes(asset))
      setBalance(matching.length ? Math.max(...matching.map(account => account.available)) : 0)
    } catch { /* not connected, or Derive did not answer: the page works without it */ }
  }, [asset, date])
  useEffect(() => {
    if (!TRADING) return
    const first = setTimeout(reload, 0), again = setInterval(reload, 30_000)
    const unwatch = watch(() => { setPositions([]); setSubaccountId(undefined); setRestingCount(0); setBalance(undefined) })
    return () => { clearTimeout(first); clearInterval(again); unwatch() }
  }, [reload])
  const quotes = read?.chain?.quotes
  const held = useMemo(() => {
    const legs = positions.map(leg => ({ option: quotes?.find(option => option.name === leg.instrument), amount: leg.amount, paid: leg.paid }))
    // An option held but not on the chart's book cannot be reasoned about, so the position is left to its own page.
    return legs.length && legs.every(leg => leg.option) ? legs as HeldLeg[] : null
  }, [positions, quotes])
  // The curve read back from the position is where the person's own curve starts, and returns to. It is read again only
  // when the position itself changes, not on every tick of the market.
  const heldKey = held?.map(leg => `${leg.option.name}:${leg.amount}`).join() ?? ''
  const [basedOn, setBasedOn] = useState('')
  const [base, setBase] = useState<Coefficients | null>(null)
  if (basedOn !== heldKey && read?.implied) {
    const firstLoad = basedOn === ''
    setBasedOn(heldKey)
    const view = held && sharesFromHeld(read.implied.ranges, read.implied.shares, held)
    const next = view ? fitShares(read.implied.ranges, view, Infinity) : null
    setBase(next)
    // Preserve a curve opened from a shared link (`?v=...`) on initial position load; otherwise sync to the position.
    if (!firstLoad || !mine) setMine(next)
  }

  return <>
    <h1>
      Where will{' '}
      <Pick label="Asset" value={asset} options={assets.map(item => ({ value: item, text: item, href: expiry && !hidden ? `/?asset=${item}&expiry=${expiry.date}` : `/?asset=${item}` }))} />
      {expiry && !hidden && <>{' '}be in{' '}
        <Pick label="Date" value={expiry.date} options={expiries.map(item => ({ value: item.date, text: until(item.at, now), note: fullDay.format(item.at * 1000), href: `/?asset=${asset}&expiry=${item.date}` }))} />
      </>}{expiry && !hidden ? '?' : ' be?'}
      {expiry && !hidden && <button type="button" className="hide-chart" onClick={() => window.history.pushState(null, '', `/?asset=${asset}&expiry=all`)}>Hide</button>}
    </h1>
    {!(read?.implied && expiry) && <TimeBar query={`asset=${asset}`} live={connected} />}
    {problem && <p className="error" role="alert">{problem}</p>}
    {read?.implied && expiry && <section className="market">
      {/* A shape resting mostly on Derive's model, not on orders, is said up front; the rest waits in the details. */}
      {!hidden && read.implied.quoted * 2 < read.implied.strikes && <p className="facts"><strong>Thin book: {read.implied.quoted} of {read.implied.strikes} strikes have both a bid and an ask.</strong></p>}
      <DistributionChart lead={<><p className="chart-settles">Settles on {fullDay.format(expiry.at * 1000)}, {clock.format(expiry.at * 1000).slice(0, 5)} UTC.</p><TimeBar query={`asset=${asset}`} trail={!hidden} modes={!hidden} live={connected} /></>} trail={old === 'absent' ? undefined : trail} hidden={hidden} depth={first && `${depth(first).open} open interest, ${depth(first).traded} traded today`} past={candles ? <button type="button" onClick={() => setPast({ view: 'curve' })}>Return to curve mode</button> : old ? old === 'absent' ? 'No odds were saved that far back.' : 'These are past odds. Go back to live to draw.' : undefined}
        candles={candles ? { ...candles, at, onAt: next => setPast({ at: next }) } : undefined}
        ranges={then?.ranges ?? read.implied.ranges} shares={then?.shares ?? read.implied.shares} now={then ? then.now : read.chain.spot || undefined} band={old ? undefined : read.band} mine={old ? null : mine} onMine={next => setMine(next ?? base)} held={old ? null : held} base={base} balance={balance} restingCount={restingCount} subaccountId={subaccountId} sharePath={`/?asset=${asset}&expiry=${expiry.date}`} settleDate={fullDay.format(expiry.at * 1000)} onTraded={() => setTimeout(reload, 3_000)} book={read.chain.quotes} specs={specs} reprice={read.reprice} forward={read.chain.forward} years={read.chain.years}>
      {children}
      <details className="method">
        <summary>How it works</summary>
        <ul>
          <li>These are the odds that option prices on <a href="https://derive.xyz" target="_blank" rel="noreferrer">Derive</a> imply, not a forecast.</li>
          <li>Each bar is a price range. The taller the bar, the more likely the market thinks it is.</li>
          <li>{read.implied.quoted} of {read.implied.strikes} prices have a buyer and a seller. The rest use Derive&apos;s estimate.</li>
          {read.band && <li>The grey band is the gap between what buyers offer and sellers ask.</li>}
          {read.implied.repaired > 0 && <li>{read.implied.repaired} price{read.implied.repaired === 1 ? '' : 's'} disagreed with {read.implied.repaired === 1 ? 'its' : 'their'} neighbours and {read.implied.repaired === 1 ? 'was' : 'were'} smoothed.</li>}
          <li>The market&apos;s price for {asset} on that date is {formatPrice(read.chain.forward)}.</li>
        </ul>
      </details>
      </DistributionChart>
    </section>}
  </>
}
