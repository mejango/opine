import Link from 'next/link'
import { cookies } from 'next/headers'
import { byOrderliness, impliedDistribution } from '@/domain/implied'
import { PINS, readPins } from '@/domain/pins'
import { fitShares } from '@/domain/ranges'
import { listAssets, readAsset, readTickers } from '@/lib/derive'
import { depthOf, fullDay, parseChain, serverNow, until, type Expiry } from '@/lib/derive-wire'
import { CoverCards } from './CoverCards'
import { Pick } from './Pick'
import { AxisSwitch, TimeBar } from './TimeBar'

const WEEK = 7 * 24 * 60 * 60
const LEAD = ['ETH', 'BTC']
const message = (error: unknown) => error instanceof Error ? error.message : 'Derive could not be read.'

async function load(wanted: string | undefined, saved: string | undefined) {
  let listed: { asset: string; expiries: Expiry[] }[]
  try {
    listed = await Promise.all((await listAssets()).map(async asset => ({ asset, expiries: await readAsset(asset).then(read => read.expiries, () => []) })))
  } catch (error) {
    return { error: message(error) }
  }
  // No date is listed for every asset, so the cover opens on the one most assets share, at least a week out.
  const dates = new Map<string, Expiry & { assets: number }>()
  for (const { expiries } of listed) for (const expiry of expiries) dates.set(expiry.date, { ...expiry, assets: (dates.get(expiry.date)?.assets ?? 0) + 1 })
  const choices = [...dates.values()].sort((a, b) => a.at - b.at)
  const far = choices.filter(item => item.at - Date.now() / 1000 >= WEEK)
  const expiry = dates.get(wanted ?? '') ?? (far.length ? far : choices).reduce<typeof choices[number] | undefined>((best, item) => best && best.assets >= item.assets ? best : item, undefined)
  if (!expiry) return { error: 'Derive lists no option markets right now.' }

  const cards = await Promise.all(listed.filter(item => item.expiries.some(each => each.date === expiry.date)).map(async ({ asset }) => {
    try {
      const tickers = await readTickers(asset, expiry), implied = impliedDistribution(parseChain(tickers, expiry.at))
      return { asset, tickers, implied, open: depthOf(tickers).open, smooth: !!fitShares(implied.ranges, implied.shares) }
    } catch (error) {
      return { asset, error: message(error) }
    }
  }))
  // Only books a curve fits are shown, because only those can be drawn on. ETH and BTC lead, then the most money held
  // in this date's options (the figure each card prints), the more orderly book first between equals.
  const lead = (asset: string) => (LEAD.indexOf(asset) + 1) || LEAD.length + 1
  const shown = cards.flatMap(card => card.implied && card.smooth ? [{ ...card, implied: card.implied }] : [])
    .sort((a, b) => lead(a.asset) - lead(b.asset) || b.open - a.open || byOrderliness(a.implied, b.implied))
  // The person's pins, in their order: only those Derive still lists, with a curve that fits.
  const pinned = (await Promise.all(readPins(saved, Date.now()).map(async key => {
    const [asset, date] = key.split('-'), at = listed.find(item => item.asset === asset)?.expiries.find(each => each.date === date)
    try {
      if (!at) return []
      const tickers = await readTickers(asset, at), implied = impliedDistribution(parseChain(tickers, at.at))
      return fitShares(implied.ranges, implied.shares) ? [{ asset, expiry: at, tickers }] : []
    } catch {
      return []
    }
  }))).flat()
  return { choices, expiry, cards: shown, pinned, absent: listed.map(item => item.asset).filter(asset => !shown.some(card => card.asset === asset)) }
}


/** One date, and every asset's odds for it. The server reads them and chooses which to show; the cards then follow Derive live. */
export async function Cover({ wanted }: { wanted?: string }) {
  const { choices, expiry, cards, pinned, absent, error } = await load(wanted, (await cookies()).get(PINS)?.value)
  if (!expiry) return <p className="error" role="alert">{error}</p>
  const now = serverNow()
  return <>
    {pinned.length > 0 && <section className="pinned" aria-label="Pinned">
      <CoverCards pinned cards={pinned.map(({ asset, expiry, tickers }) => ({ past: `${asset}-${expiry.date}`, id: `pin-${asset}-${expiry.date}`, title: asset, note: `In ${until(expiry.at, now)}, ${fullDay.format(expiry.at * 1000)}`, href: `/?asset=${asset}&expiry=${expiry.date}`, prefix: `${asset}-${expiry.date}-`, at: expiry.at, tickers }))} />
    </section>}
    <h2 className="cover-date">Where will prices be in{' '}
      <Pick key={expiry.date} label="Date" value={expiry.date} options={choices.map(item => ({ value: item.date, text: until(item.at, now), note: fullDay.format(item.at * 1000), href: `/?expiry=${item.date}` }))} />?
      <small>{fullDay.format(expiry.at * 1000)}</small>
    </h2>
    <TimeBar query={`expiry=${expiry.date}`} trail axes />
    <CoverCards cards={cards.map(({ asset, tickers }) => ({ past: `${asset}-${expiry.date}`, id: asset, title: asset, href: `/?asset=${asset}&expiry=${expiry.date}`, prefix: `${asset}-`, at: expiry.at, tickers }))} />
    {cards.length === 0 && <p className="error" role="alert">No market can be drawn that day.</p>}
    {absent.length > 0 && <p className="cover-absent">Not shown that day:{' '}
      {absent.map((asset, index) => <span key={asset}>{index ? ', ' : ''}<Link href={`/?asset=${asset}`}>{asset}</Link></span>)}
    </p>}
  </>
}

/** An asset with no date in focus: just its gallery of dates. */
export async function AssetDates({ wanted }: { wanted: string }) {
  let assets: string[]
  try { assets = await listAssets() } catch (error) { return <><h1>Where will it be?</h1><p className="error" role="alert">{message(error)}</p></> }
  const asset = assets.find(item => item === wanted) ?? assets[0]
  const expiries = await readAsset(asset).then(read => read.expiries, () => [])
  return <>
    <h1>Where will{' '}
      <Pick key={asset} label="Asset" value={asset} options={assets.map(item => ({ value: item, text: item, href: `/?asset=${item}&expiry=all` }))} /> be?
    </h1>
    <TimeBar query={`asset=${asset}`} trail axes />
    {expiries.length ? <Dates asset={asset} expiries={expiries} /> : <p className="error" role="alert">Derive lists no {asset} option dates right now.</p>}
  </>
}

/** Under an asset's chart: its odds for every date it trades, the one on the chart marked. Each card opens that date's chart. */
export async function Dates({ asset, expiries, current }: { asset: string; expiries: Expiry[]; current?: string }) {
  const cards = (await Promise.all(expiries.map(async expiry => {
    try {
      const tickers = await readTickers(asset, expiry), implied = impliedDistribution(parseChain(tickers, expiry.at))
      return fitShares(implied.ranges, implied.shares) ? [{ expiry, tickers }] : []
    } catch {
      return []
    }
  }))).flat()
  if (!cards.length) return null
  const now = serverNow()
  return <section className="other-dates">
    {current && <div className="other-head"><h2 className="cover-date"><span className="stacked-only">What will {asset} be</span><span className="beside-only">How about {asset}</span> on other dates?</h2><AxisSwitch /></div>}
    <CoverCards shared cards={cards.map(({ expiry, tickers }) => ({ past: `${asset}-${expiry.date}`, id: expiry.date, title: `In ${until(expiry.at, now)}`, note: fullDay.format(expiry.at * 1000), href: `/?asset=${asset}&expiry=${expiry.date}`, prefix: `${asset}-${expiry.date}-`, at: expiry.at, tickers, current: expiry.date === current }))} />
  </section>
}
