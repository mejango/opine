/* eslint-disable @next/next/no-img-element -- the image renderer draws only plain img elements */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ImageResponse } from 'next/og'
import { drawable, trailOf } from '@/domain/history'
import { impliedDistribution } from '@/domain/implied'
import { chanceEitherSide, decodeCurve, densityLine, formatPrice, middlePrice, plotOf, priceCurve } from '@/domain/ranges'
import { listAssets, readAsset, readTickers } from '@/lib/derive'
import { chooseExpiry, parseChain } from '@/lib/derive-wire'
import { past } from '@/lib/history'

const W = 1200, H = 630, LEFT = 60, RIGHT = W - 60, TOP = 272, AXIS = 552
const INK = '#2a2342', MUTED = '#6f5946', ACCENT = '#c2531a', CTA = '#b24a14'
const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })

// The site's headline face is a system font, which a server does not have: Alegreya stands in for it here.
const face = (file: string) => readFile(join(process.cwd(), 'node_modules/@fontsource/alegreya/files', file))
// The site's tree, cut from its own share picture, so no emoji has to be fetched to draw this.
let tree: Promise<string> | undefined
const loadTree = () => tree ??= readFile(join(process.cwd(), 'src/app/api/og/tree.png')).then(file => `data:image/png;base64,${file.toString('base64')}`)
let fonts: Promise<{ name: string; data: Buffer; weight: 600 | 700; style: 'normal' }[]> | undefined
const loadFonts = () => fonts ??= Promise.all(([600, 700] as const).map(async weight => ({ name: 'Alegreya', data: await face(`alegreya-latin-${weight}-normal.woff`), weight, style: 'normal' as const })))

/**
 * The picture a shared link to a market shows: `?asset=BTC&expiry=20261218`. The question, the market's curve over its
 * dotted bars, the last day's earlier curves faint behind it, the price now and the price with even odds either side.
 * It asks the question and shows the odds; it does not call them a forecast.
 * A market that cannot be read is never drawn: the link shows the site's own picture instead.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams, asset = params.get('asset') ?? ''
  try {
    if (!(await listAssets()).includes(asset)) throw new Error('Unknown asset.')
    const expiry = chooseExpiry((await readAsset(asset)).expiries, params.get('expiry') ?? undefined, Date.now())
    if (!expiry) throw new Error('No dates.')
    const chain = parseChain(await readTickers(asset, expiry), expiry.at), implied = impliedDistribution(chain)
    const { ranges, shares } = implied, plot = plotOf(ranges, shares)
    if (!plot.curve || !plot.line) throw new Error('No curve fits these prices.')
    const { low, high, bars, line, edges, curve } = plot

    const saved = (await past(asset, expiry.date).catch(() => ({} as Awaited<ReturnType<typeof past>>)))[`${asset}-${expiry.date}`] ?? []
    const trails = (saved.length ? trailOf(saved, Math.max(...saved.map(snap => snap.t)) + 1, 24) : []).flatMap(({ snap, age }) => {
      const old = drawable(snap), earlier = plotOf(old.ranges, old.shares, { low, high }).line
      return earlier ? [{ line: earlier, age }] : []
    })
    const sharedFit = decodeCurve(params.get('v'), { low, high })
    const sharedCurve = sharedFit ? priceCurve(sharedFit) : null
    const sharedLine = sharedCurve ? densityLine(sharedCurve, low, high) : null

    const peak = Math.max(plot.marketPeak, ...trails.flatMap(old => old.line.map(bucket => bucket.density)), ...(sharedLine ?? []).map(bucket => bucket.density))
    const round = (value: number) => Math.round(value * 10) / 10
    const x = (price: number) => round(LEFT + (price - low) / (high - low) * (RIGHT - LEFT))
    const y = (density: number) => round(AXIS - Math.min(density, peak) / peak * (AXIS - TOP))
    const path = (points: readonly { lower: number; upper: number; density: number }[]) => points.map((bucket, index) => `${index ? 'L' : 'M'}${x((bucket.lower + bucket.upper) / 2)},${y(bucket.density)}`).join(' ')
    const now = chain.spot > low && chain.spot < high ? chain.spot : undefined

    // Everything drawn, with no text in it: the paper, the bars, the curves. The words are laid over it below.
    const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
<radialGradient id="glow" cx="50%" cy="0%" r="75%"><stop offset="0" stop-color="#f2b97a" stop-opacity=".55"/><stop offset="1" stop-color="#f2b97a" stop-opacity="0"/></radialGradient>
<pattern id="p1" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1.1" fill="#d2702a" fill-opacity=".15"/></pattern>
<pattern id="p2" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="6" cy="7" r="1.1" fill="#33407f" fill-opacity=".09"/></pattern>
<pattern id="p3" width="11" height="11" patternUnits="userSpaceOnUse"><circle cx="8" cy="4" r="1" fill="#7d8e4f" fill-opacity=".11"/></pattern>
<pattern id="dots" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.7" fill="${ACCENT}"/><circle cx="5.5" cy="5" r="1.5" fill="#e7a14a"/><circle cx="5" cy="1.5" r=".9" fill="#33407f" fill-opacity=".5"/></pattern>
</defs>
<rect width="${W}" height="${H}" fill="#f4e2c6"/><rect width="${W}" height="${H}" fill="url(#glow)"/>
<rect width="${W}" height="${H}" fill="url(#p1)"/><rect width="${W}" height="${H}" fill="url(#p2)"/><rect width="${W}" height="${H}" fill="url(#p3)"/>
${bars.map(bar => `<rect x="${x(bar.from) + 1}" y="${y(bar.density)}" width="${Math.max(0, round(x(bar.to) - x(bar.from) - 2))}" height="${round(AXIS - y(bar.density))}" fill="url(#dots)"${bar.tail ? ' fill-opacity=".45"' : ''}/>`).join('')}
${trails.map(old => `<path d="${path(old.line)}" fill="none" stroke="${CTA}" stroke-width="2.4" stroke-opacity="${round(.5 + 3 * (1 - old.age)) / 10}"/>`).join('')}
${now === undefined ? '' : `<line x1="${x(now)}" x2="${x(now)}" y1="${AXIS}" y2="${TOP - 14}" stroke="${ACCENT}" stroke-width="3"/>`}
<path d="${path(line)}" fill="none" stroke="${CTA}" stroke-width="4.5" stroke-linejoin="round"/>
${sharedLine ? `<path d="${path(sharedLine)}" fill="none" stroke="#33407f" stroke-width="5" stroke-linejoin="round"/>` : ''}
<line x1="${LEFT}" x2="${RIGHT}" y1="${AXIS}" y2="${AXIS}" stroke="#b98a5a" stroke-width="1.5"/>
</svg>`

    // Bar edges labelled left to right, skipping any that would crowd the one before, as on the page.
    const ticks = edges.reduce<number[]>((kept, edge) => !kept.length || x(edge) - x(kept[kept.length - 1]) >= 118 ? [...kept, edge] : kept, [])
    const middle = middlePrice(ranges, shares, curve, low, high), sides = chanceEitherSide(ranges, shares, curve, middle)
    const year = new Date(expiry.at * 1000).getUTCFullYear()
    const when = `${day.format(expiry.at * 1000)}${year === new Date().getUTCFullYear() ? '' : ` ${year}`}`
    const label = (at: number, top: number, text: string, style: object) => <div style={{ position: 'absolute', left: at - 150, top, width: 300, display: 'flex', justifyContent: 'center', ...style }}>{text}</div>

    return new ImageResponse(<div style={{ width: W, height: H, display: 'flex', position: 'relative', fontFamily: 'Alegreya', fontWeight: 600, color: INK }}>
      <img alt="" width={W} height={H} src={`data:image/svg+xml;base64,${Buffer.from(drawing).toString('base64')}`} style={{ position: 'absolute', left: 0, top: 0 }} />
      <div style={{ position: 'absolute', left: LEFT, top: 28, display: 'flex', alignItems: 'center', fontWeight: 700, fontSize: 34 }}><img alt="" width={36} height={43} src={await loadTree()} style={{ marginRight: 10 }} />Opine</div>
      <div style={{ position: 'absolute', right: W - RIGHT, top: 42, display: 'flex', fontSize: 22, color: MUTED }}>opine.money</div>
      <div style={{ position: 'absolute', left: LEFT, top: 82, display: 'flex', fontSize: 72, letterSpacing: -1 }}>{`Where will ${asset} be on ${when}?`}</div>
      <div style={{ position: 'absolute', left: LEFT, top: 180, display: 'flex', fontSize: 28 }}>{sharedCurve ? `Market middle ${formatPrice(middle)}, shared view ${formatPrice(sharedCurve.quantile(.5))}` : `${formatPrice(middle)}: ${sides.below} below, ${sides.above} above`}</div>
      {now !== undefined && label(Math.min(RIGHT - 110, Math.max(LEFT + 110, x(now))), TOP - 50, `Now ${formatPrice(now)}`, { fontSize: 24, color: ACCENT })}
      {ticks.map(tick => label(x(tick), AXIS + 10, formatPrice(tick), { fontSize: 20, color: MUTED }))}
    </div>, { width: W, height: H, fonts: await loadFonts(), headers: { 'Cache-Control': 'public, max-age=300' } })
  } catch {
    // A path, not a full address: behind the host's proxy this request's own address is not the site's.
    return new Response(null, { status: 302, headers: { Location: '/opengraph-image.png' } })
  }
}
