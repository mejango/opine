import { Suspense, type ReactNode } from 'react'
import { AssetDates, Cover, Dates } from '@/components/Cover'
import { CoverGhost, MarketGhost } from '@/components/Ghosts'
import { Market } from '@/components/Market'
import { listAssets, readAsset, readTickers } from '@/lib/derive'
import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { claim, sayDate } from '@/domain/claims'
import { impliedDistribution } from '@/domain/implied'
import { decodeCurve, encodeCurve, plotOf, priceCurve } from '@/domain/ranges'
import { chooseExpiry, parseChain, serverNow } from '@/lib/derive-wire'

const message = (error: unknown) => error instanceof Error ? error.message : 'Derive could not be read.'

/** Reads as far as it can: a failure part way still leaves the choices already read on the page. */
async function load(wanted: { asset?: string; expiry?: string }) {
  try {
    const assets = await listAssets()
    if (!assets.length) throw new Error('Derive lists no option markets right now.')
    const asset = assets.find(item => item === wanted.asset) ?? assets[0]
    try {
      const { expiries, specs } = await readAsset(asset)
      if (!expiries.length) throw new Error(`Derive lists no ${asset} option dates right now.`)
      const expiry = chooseExpiry(expiries, wanted.expiry, Date.now())!
      try {
        return { assets, asset, expiries, expiry, specs, tickers: await readTickers(asset, expiry) }
      } catch (error) {
        return { assets, asset, expiries, expiry, error: message(error) }
      }
    } catch (error) {
      return { assets, asset, expiries: [], error: message(error) }
    }
  } catch (error) {
    return { error: message(error) }
  }
}

async function sentence(asset: string, expiry: string | undefined, shared: ReturnType<typeof decodeCurve>) {
  const read = await load({ asset, expiry })
  if (!read.tickers || !read.expiry || read.asset !== asset) return null
  const chain = parseChain(read.tickers, read.expiry.at), { ranges, shares } = impliedDistribution(chain), { curve, low, high } = plotOf(ranges, shares)
  if (!curve) return null
  const view = shared && decodeCurve(encodeCurve(shared), { low, high })
  return claim({ asset, when: sayDate(read.expiry.at, Date.now()), ranges, shares, curve, now: chain.spot || undefined }, view ? priceCurve(view) : null)
}

/** A market's link previews as that market's own picture; the cover and an asset's dates keep the site's. */
export async function generateMetadata({ searchParams }: { searchParams: Promise<{ asset?: string; expiry?: string; v?: string }> }): Promise<Metadata> {
  const { asset, expiry, v } = await searchParams
  if (!asset || !/^[A-Z0-9]{1,12}$/.test(asset) || expiry === 'all') return {}
  const date = expiry && /^\d{8}$/.test(expiry) ? `&expiry=${expiry}` : ''
  const shared = decodeCurve(v), view = shared ? `&v=${encodeURIComponent(encodeCurve(shared))}` : ''
  // The hour is part of the address, so a link shared later is drawn again and not served from a preview kept since.
  const image = { url: `/api/og?asset=${asset}${date}${view}&h=${Math.floor(Date.now() / 3_600_000)}`, width: 1200, height: 630, alt: `Where option prices say ${asset} will be` }
  const title = `Where will ${asset} be? Opine`
  // The link's own text is the market as one sentence, the same one its picture leads with. Unreadable, it keeps the question.
  const said = await sentence(asset, expiry, shared).catch(() => null)
  const link = said ? { title: said.headline, description: said.detail } : { title }
  return { title, openGraph: { ...link, siteName: 'Opine', type: 'website', images: [image] }, twitter: { card: 'summary_large_image', ...link, images: [image] } }
}

export default async function HomePage({ searchParams }: { searchParams: Promise<{ asset?: string; expiry?: string }> }) {
  const asked = await searchParams
  const wanted = { ...asked, expiry: asked.expiry ?? (await cookies()).get('expiry')?.value }
  const { asset, expiry } = wanted
  // One boundary, with no key, for every view: the first load shows the view's outline, and a move from one view to
  // another keeps what is on screen until the next has been read, with no outline in between.
  return <Suspense fallback={!asset ? <Shell><CoverGhost /></Shell> : expiry === 'all' ? <CoverGhost asset={asset} /> : <MarketGhost asset={asset} expiry={expiry} />}>
    {!asset ? <Shell><Cover wanted={expiry} /></Shell> : expiry === 'all' ? <AssetDates wanted={asset} /> : <MarketPage wanted={wanted} />}
  </Suspense>
}

/** The cover: its title, then every asset's odds for one date. */
function Shell({ children }: { children: ReactNode }) {
  return <div className="cover">
    <div className="cover-title">
      <span className="cover-pine" aria-hidden="true">🌲</span>
      <h1>Opine</h1>
      <p className="cover-tagline">What do we think?</p>
    </div>
    {children}
  </div>
}

async function MarketPage({ wanted }: { wanted: { asset?: string; expiry?: string } }) {
  const { assets, asset, expiries, expiry, specs, tickers, error } = await load(wanted)
  if (!assets) return <><h1>Where will it be?</h1><p className="error" role="alert">{error}</p></>
  return <Market key={`${asset}-${expiry?.date}`} assets={assets} asset={asset} expiries={expiries} expiry={expiry} tickers={tickers} specs={specs ?? undefined} error={error} now={serverNow()}>
    {/* The dates arrive on their own, so the chart never waits for them. */}
    <Suspense fallback={null}><Dates asset={asset} expiries={expiries} current={expiry?.date} /></Suspense>
  </Market>

}
