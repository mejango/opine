'use client'

import Link, { useLinkStatus } from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { impliedDistribution } from '@/domain/implied'
import { movePin, togglePin } from '@/domain/pins'
import { plotOf, rangeEdges } from '@/domain/ranges'
import { depth, parseChain, type Tickers } from '@/lib/derive-wire'
import { useLiveTickers } from '@/lib/live'
import { usePast, useTrail } from '@/lib/past'
import { changePins, usePins } from '@/lib/pins'
import { MiniChart } from './MiniChart'

export type Card = { id: string; title: string; /** A quiet line under the title. */ note?: string; href: string; /** What its options' names start with. */ prefix: string; at: number; tickers: Tickers; /** The one already open on the page. */ current?: boolean; /** Its saved history's name: "ASSET-DATE". */ past?: string }

/** A grid of small charts, kept current by one socket for all of them. Each keeps the strikes of its first read, so its axis does not jump. */
export function CoverCards({ cards, shared, pinned }: { cards: Card[]; /** The cards are one asset: draw them all on one price axis, so their shapes compare at a glance. */ shared?: boolean; /** The cards are the person's pins: shown in their order, and movable. */ pinned?: boolean }) {
  // Option names start with their asset and date, so one map holds every card's tickers.
  const first = useMemo(() => Object.assign({}, ...cards.map(card => card.tickers)) as Tickers, [cards])
  const { tickers } = useLiveTickers(first)
  const { edges, frame } = useMemo(() => {
    const firsts = cards.map(card => ({ id: card.id, ...impliedDistribution(parseChain(card.tickers, card.at)) }))
    // The shared axis is the middle card's by width: near dates stand narrow in it, far ones run off its sides.
    const frames = firsts.map(first => plotOf(first.ranges, first.shares)).sort((a, b) => (a.high - a.low) - (b.high - b.low))
    const middle = frames[Math.floor(frames.length / 2)]
    return { edges: Object.fromEntries(firsts.map(first => [first.id, rangeEdges(first.ranges)])), frame: shared && middle ? { low: middle.low, high: middle.high } : undefined }
  }, [cards, shared])
  const pins = usePins(pinned ? cards.map(card => card.past).join('.') : ''), router = useRouter(), dragged = useRef<string>(undefined)
  // A pin shows and moves at once from the cards already here. Only a new pin needs the cover read again, for its card.
  const shown = pinned ? pins.flatMap(key => cards.find(card => card.past === key) ?? []) : cards
  const toggle = (key: string) => { changePins(now => togglePin(now, key)); if (!pins.includes(key) && !new URLSearchParams(location.search).has('asset')) router.refresh() }
  return <ul className="cover-grid">
    {shown.map((card, index) => <li key={card.id} draggable={pinned} onDragStart={() => { dragged.current = card.past }} onDragOver={pinned ? event => event.preventDefault() : undefined}
      onDrop={pinned ? event => { event.preventDefault(); const key = dragged.current; if (key && card.past) changePins(now => movePin(now, key, card.past!)) } : undefined}>
      <LiveCard card={card} tickers={tickers ?? first} edges={edges[card.id]} frame={frame} priced={!shared} />
      {card.past && <span className="cover-pin" data-noted={card.note ? '' : undefined}>
        <button type="button" aria-label={`${pins.includes(card.past) ? 'Unpin' : 'Pin'} ${card.title}`} aria-pressed={pins.includes(card.past)} onClick={() => toggle(card.past!)}>
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M9.5 1.5l5 5-1.5.5-2.5 2.5.3 3.2-1.3 1.3-3.2-3.2-4 4-.6-.6 4-4L2.5 7l1.3-1.3 3.2.3L9.5 3.5z" /></svg>
        </button>
        {pinned && shown.length > 1 && [-1, 1].map(step => <button key={step} type="button" aria-label={step < 0 ? `Move ${card.title} earlier` : `Move ${card.title} later`} disabled={!shown[index + step]}
          onClick={() => changePins(now => movePin(now, card.past!, shown[index + step].past!))}>{step < 0 ? '←' : '→'}</button>)}
      </span>}
    </li>)}
  </ul>
}

const read = (card: Card, from: Tickers, edges?: number[]) => {
  const chain = parseChain(Object.fromEntries(Object.entries(from).filter(([name]) => name.startsWith(card.prefix))), card.at)
  return { implied: impliedDistribution(chain, edges), spot: chain.spot || undefined }
}

/** One card. It follows the live prices only while it is on screen; scrolled away, it keeps its last drawing. */
function LiveCard({ card, tickers, edges, frame, priced }: { card: Card; tickers: Tickers; edges?: number[]; frame?: { low: number; high: number }; priced: boolean }) {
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
  // A past hour is drawn on the live axis. Its own would move with whichever far strikes had a price that hour.
  const held = useMemo(() => { if (frame || !old || old === 'absent') return frame; const { low, high } = plotOf(implied.ranges, implied.shares); return { low, high } }, [frame, old, implied])
  return <Link ref={link} className="cover-card" data-absent={old === 'absent' ? 'true' : undefined} href={card.href} aria-current={card.current ? 'page' : undefined}>
    <Opening />
    <span className="cover-card-head"><b>{card.title}{card.note && <small>{card.note}</small>}</b><span><i>{size.open} open</i><i>{size.traded} today</i></span></span>
    <MiniChart id={`mini-${card.id}`} ranges={shown.ranges} shares={shown.shares} now={shown.now} priced={priced} frame={held} trail={old === 'absent' ? undefined : trail} />
  </Link>
}

/** Marks its link while the page it leads to is being read, since the page in view stays put until then. */
function Opening() {
  return useLinkStatus().pending ? <span className="cover-opening" role="status" aria-label="Opening" /> : null
}
