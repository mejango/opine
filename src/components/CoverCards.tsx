'use client'

import Link, { useLinkStatus } from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { impliedDistribution } from '@/domain/implied'
import { movePin, togglePin } from '@/domain/pins'
import { chanceOfMove, encodeCurve, MOVE_ODDS, moveFrame, moveSpan, plotOf, rangeEdges, reshape } from '@/domain/ranges'
import { depth, parseChain, type Tickers } from '@/lib/derive-wire'
import { useLiveTickers } from '@/lib/live'
import { seenAt, usePast, usePastState, useTrail } from '@/lib/past'
import { changePins, usePins } from '@/lib/pins'
import { MiniChart } from './MiniChart'

export type Card = { id: string; title: string; /** A quiet line under the title. */ note?: string; href: string; /** What its options' names start with. */ prefix: string; at: number; tickers: Tickers; /** The one already open on the page. */ current?: boolean; /** Its saved history's name: "ASSET-DATE". */ past?: string }

/** A grid of small charts, kept current by one socket for all of them. Each keeps the strikes of its first read, so its axis does not jump. */
export function CoverCards({ cards, shared, pinned }: { cards: Card[]; /** The cards are one asset: draw them all on one price axis, so their shapes compare at a glance. */ shared?: boolean; /** The cards are the person's pins: shown in their order, and movable. */ pinned?: boolean }) {
  // Option names start with their asset and date, so one map holds every card's tickers.
  const first = useMemo(() => Object.assign({}, ...cards.map(card => card.tickers)) as Tickers, [cards])
  const { tickers } = useLiveTickers(first)
  const { edges, frame, reaches } = useMemo(() => {
    const firsts = cards.map(card => { const chain = parseChain(card.tickers, card.at); return { id: card.id, spot: chain.spot, ...impliedDistribution(chain) } })
    // The shared axis is the middle card's by width: near dates stand narrow in it, far ones run off its sides.
    const frames = firsts.map(first => plotOf(first.ranges, first.shares)).sort((a, b) => (a.high - a.low) - (b.high - b.low))
    const middle = frames[Math.floor(frames.length / 2)]
    // How far from its price now each card's curve still holds a fiftieth of its chance, as a part of that price: what a shared axis of moves is sized from.
    const reaches = Object.fromEntries(firsts.flatMap(first => { const { curve } = plotOf(first.ranges, first.shares); return first.spot && curve ? [[first.id, Math.max(1 - curve.quantile(.02) / first.spot, curve.quantile(.98) / first.spot - 1)]] : [] }))
    return { edges: Object.fromEntries(firsts.map(first => [first.id, rangeEdges(first.ranges)])), frame: shared && middle ? { low: middle.low, high: middle.high } : undefined, reaches }
  }, [cards, shared])
  const pins = usePins(pinned ? cards.map(card => card.past).join('.') : ''), router = useRouter(), dragged = useRef<string>(undefined)
  // A pin shows and moves at once from the cards already here. Only a new pin needs the cover read again, for its card.
  const shown = pinned ? pins.flatMap(key => cards.find(card => card.past === key) ?? []) : cards
  const toggle = (key: string) => { changePins(now => togglePin(now, key)); if (!pins.includes(key) && !new URLSearchParams(location.search).has('asset')) router.refresh() }
  const [overlaid, setOverlaid] = useState(false), many = pinned && shown.length > 1
  const reach = (widest: boolean) => moveSpan(shown.flatMap(card => reaches[card.id] ?? []), widest)
  return <>
    {many && <p className="pin-view"><button type="button" aria-pressed={overlaid} onClick={() => setOverlaid(!overlaid)}>{overlaid ? 'Separate' : 'Overlay'}</button></p>}
    {many && overlaid ? <Overlay cards={shown} tickers={tickers ?? first} edges={edges} span={reach(true)} /> : <ul className="cover-grid">
    {shown.map((card, index) => <li key={card.id} draggable={pinned} onDragStart={() => { dragged.current = card.past }} onDragOver={pinned ? event => event.preventDefault() : undefined}
      onDrop={pinned ? event => { event.preventDefault(); const key = dragged.current; if (key && card.past) changePins(now => movePin(now, key, card.past!)) } : undefined}>
      <LiveCard card={card} tickers={tickers ?? first} edges={edges[card.id]} frame={frame} priced={!shared} span={reach(false)} />
      {card.past && <button type="button" className="cover-pin" aria-label={`${pins.includes(card.past) ? 'Unpin' : 'Pin'} ${card.title}`} aria-pressed={pins.includes(card.past)} onClick={() => toggle(card.past!)}>
        <svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true"><path d="M9.5 1.5l5 5-1.5.5-2.5 2.5.3 3.2-1.3 1.3-3.2-3.2-4 4-.6-.6 4-4L2.5 7l1.3-1.3 3.2.3L9.5 3.5z" /></svg>
      </button>}
      {pinned && shown.length > 1 && <span className="cover-move">
        {[-1, 1].map(step => <button key={step} type="button" aria-label={step < 0 ? `Move ${card.title} earlier` : `Move ${card.title} later`} disabled={!shown[index + step]}
          onClick={() => changePins(now => movePin(now, card.past!, shown[index + step].past!))}>{step < 0 ? '←' : '→'}</button>)}
      </span>}
    </li>)}
  </ul>}
  </>
}

const read = (card: Card, from: Tickers, edges?: number[]) => {
  const chain = parseChain(Object.fromEntries(Object.entries(from).filter(([name]) => name.startsWith(card.prefix))), card.at)
  return { implied: impliedDistribution(chain, edges), spot: chain.spot || undefined }
}

/** One card. It follows the live prices only while it is on screen; scrolled away, it keeps its last drawing. */
function LiveCard({ card, tickers, edges, frame, priced, span }: { card: Card; tickers: Tickers; edges?: number[]; frame?: { low: number; high: number }; priced: boolean; /** How far the shared axis of moves runs either side of the price now. */ span: number }) {
  const link = useRef<HTMLAnchorElement>(null)
  const [onScreen, setOnScreen] = useState(true)
  useEffect(() => {
    if (!link.current) return
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting), { rootMargin: '100px' })
    observer.observe(link.current)
    return () => observer.disconnect()
  }, [])
  const [seen, setSeen] = useState(tickers)
  if (onScreen && seen !== tickers) setSeen(tickers)
  // ponytail: a tick that cannot be read shows the card's first read again; holding the last good one is the upgrade.
  const { implied, spot } = useMemo(() => {
    try { return read(card, seen, edges) } catch { return read(card, card.tickers) }
  }, [card, seen, edges])
  const size = useMemo(() => depth(card.tickers), [card])
  const old = usePast(card.past), trail = useTrail(card.past)
  const shown = old && old !== 'absent' ? old : { ranges: implied.ranges, shares: implied.shares, now: spot }
  // Every chart runs along moves from its own price now, so the widths and leans of different assets compare.
  const move = !!shown.now
  const moved = useMemo(() => move ? moveFrame(shown.now!, span) : undefined, [move, shown.now, span])
  // A past hour is drawn on the live axis. Its own would move with whichever far strikes had a price that hour.
  const held = useMemo(() => { if (frame || !old || old === 'absent') return frame; const { low, high } = plotOf(implied.ranges, implied.shares); return { low, high } }, [frame, old, implied])
  return <Link ref={link} className="cover-card" data-absent={old === 'absent' ? 'true' : undefined} href={card.href} aria-current={card.current ? 'page' : undefined}>
    <Opening />
    <span className="cover-card-head"><b>{card.title}{card.note && <small>{card.note}</small>}</b><span><i>{size.open} open</i><i>{size.traded} today</i></span></span>
    <MiniChart id={`mini-${card.id}`} ranges={shown.ranges} shares={shown.shares} now={shown.now} priced={priced} frame={moved ?? held} move={move} trail={old === 'absent' ? undefined : trail} />
  </Link>
}

/** Marks its link while the page it leads to is being read, since the page in view stays put until then. */
function Opening() {
  return useLinkStatus().pending ? <span className="cover-opening" role="status" aria-label="Opening" /> : null
}

const INKS = ['var(--cta)', 'var(--blue)', 'var(--win)', 'var(--lose)', '#7a4fa3', 'var(--ink)']
const WIDE = 640, TALL = 250, HEAD = 26, FOOT = 222

/** The pinned charts as one: every curve over the same moves from its own price now, on one height, so their areas compare. */
function Overlay({ cards, tickers, edges, span }: { cards: Card[]; tickers: Tickers; edges: Record<string, number[]>; span: number }) {
  const { at, series } = usePastState()
  const lines = useMemo(() => cards.flatMap((card, index) => {
    const old = seenAt({ at, series }, card.past)
    if (old === 'absent') return []
    let live: ReturnType<typeof read>
    try { live = read(card, tickers, edges[card.id]) } catch { live = read(card, card.tickers) }
    const seen = old ?? { ranges: live.implied.ranges, shares: live.implied.shares, now: live.spot }
    if (!seen.now) return []
    const { line, curve, fit } = plotOf(seen.ranges, seen.shares, moveFrame(seen.now, span))
    if (!line || !curve || !fit) return []
    // Chance per dollar becomes chance per part of the price, so a dear asset and a cheap one stand on the same footing.
    return [{ card, fit, now: seen.now, ink: INKS[index % INKS.length], odds: chanceOfMove(seen.ranges, seen.shares, curve, seen.now), points: line.map(bucket => [((bucket.lower + bucket.upper) / 2 / seen.now! - 1), bucket.density * seen.now!]) }]
  }), [cards, tickers, edges, at, series, span])
  const peak = Math.max(...lines.flatMap(line => line.points.map(point => point[1]))) || 1
  const x = (move: number) => Math.round((move + span) / (2 * span) * WIDE * 10) / 10
  // Each curve is named at its top; the leftmost name hangs left of its peak and the rightmost right, so close peaks do not share a spot.
  const tops = lines.map(line => ({ line, top: line.points.reduce((best, point) => point[1] > best[1] ? point : best) })).sort((a, b) => a.top[0] - b.top[0])
  const y = (density: number) => Math.round((FOOT - density / peak * (FOOT - HEAD)) * 10) / 10
  return <div className="pin-overlay">
    <svg viewBox={`0 0 ${WIDE} ${TALL}`} role="img" aria-label="The pinned charts on one axis of moves from the price now">
      <line className="mini-now" x1={x(0)} x2={x(0)} y1={FOOT} y2={HEAD} />
      {/* Each curve is filled with dots of its own ink, set off from the next curve's so both show where they overlap. */}
      <defs>{lines.map((line, index) => <pattern key={line.card.id} id={`over-${line.card.id}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform={`translate(${index * 3.5} ${index * 2.5})`}>
        <circle cx="2" cy="2" r="1.6" fill={line.ink} /><circle cx="5.5" cy="5" r="1.1" fill={line.ink} opacity=".6" />
      </pattern>)}</defs>
      {lines.map(line => <path key={line.card.id} fill={`url(#over-${line.card.id})`} fillOpacity=".55" stroke="none" d={`M${x(line.points[0][0])},${FOOT} ${line.points.map(([move, density]) => `L${x(move)},${y(density)}`).join(' ')} L${x(line.points[line.points.length - 1][0])},${FOOT} Z`} />)}
      {lines.map(line => <path key={line.card.id} fill="none" stroke={line.ink} strokeWidth="2.2" strokeLinejoin="round" d={line.points.map(([move, density], index) => `${index ? 'L' : 'M'}${x(move)},${y(density)}`).join(' ')} />)}
      {tops.map(({ line, top }, index) => <text key={line.card.id} className="pin-name" style={{ fill: line.ink }} x={x(top[0]) + (tops.length < 2 ? 0 : index === 0 ? -8 : index === tops.length - 1 ? 8 : 0)} y={y(top[1]) - 7}
        textAnchor={tops.length < 2 ? 'middle' : index === 0 ? 'end' : index === tops.length - 1 ? 'start' : 'middle'}>{line.card.title}</text>)}
      <line className="chart-axis" x1="0" x2={WIDE} y1={FOOT} y2={FOOT} />
      {[-span, -span / 2, 0, span / 2, span].map(move => <text key={move} x={x(move)} y={TALL - 8} textAnchor={move === -span ? 'start' : move === span ? 'end' : 'middle'}>{move ? `${move > 0 ? '+' : ''}${Math.round(move * 1000) / 10}%` : 'Now'}</text>)}
    </svg>
    <ul>
      {lines.map(line => <li key={line.card.id}><i style={{ background: line.ink }} /><Link href={line.card.href}><b>{line.card.title}</b>{line.card.note && <>, {line.card.note.replace(/^In /, 'in ')}</>}</Link><span>{line.odds.fall} chance of {MOVE_ODDS * 100}% fall, {line.odds.rise} of {MOVE_ODDS * 100}% rise.</span>
        {/* Another curve for the same date, moved onto this one's prices, opens this chart as the person's own view: the trade that pays where the two differ. */}
        {at === null && (others => others.length === 1
          ? <Link className="pin-trade" href={others[0].href}>Trade difference as {line.card.title}</Link>
          : others.length > 1 && <span className="pin-trades">Trade difference with {others.map((other, index) => <span key={other.title}>{index > 0 && ', '}<Link className="pin-trade" href={other.href}>{other.title}</Link></span>)}</span>
        )(lines.filter(other => other !== line && other.card.at === line.card.at).map(other => ({ title: other.card.title, href: `${line.card.href}&v=${encodeURIComponent(encodeCurve(reshape(other.fit, line.now / other.now, 1)))}` })))}
      </li>)}
    </ul>
  </div>
}
