'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { OrderLeg, Quote } from '@/lib/account'
import { errorText } from '@/lib/errors'
import { CHAIN_LABEL, fullDay } from '@/lib/derive-wire'
import { Choose, client, connect, current, sendUsdc, watch, type Found } from '@/lib/session'
import { Wallets } from './Wallets'

/** A wallet's or Derive's refusal as one plain line. */
export const failure = errorText
export const dollars = (value: number) => `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
type Step = { kind: 'idle' } | { kind: 'busy'; text: string } | { kind: 'done' | 'error'; text: string; held?: boolean } | { kind: 'wallets'; list: Found[] }
  | { kind: 'deposit'; address: string; token: string; decimals: number; least: number; have: number; note?: string }

/** The button that sends the prepared orders from the person's own wallet and Derive account, and what happens after. */
export function Execute({ label, note, asset, mode, legs, needs, ceiling, extra, tick, intentKey, onEngaged, snapshot, onDone }: {
  label: string
  note?: ReactNode
  asset: string
  mode: 'take' | 'rest'
  legs: OrderLeg[]
  /** USDC the account must hold for this. */
  needs: number
  /** Take: the most the whole trade may cost. */
  ceiling: number
  /** Take: Opine's fee on the whole trade, in dollars. */
  extra?: number
  tick: number
  /** Changes when the user edits their curve, amount or mode, so stale results or errors clear. */
  intentKey?: string
  /** Told while a sign-in, a deposit or an order is under way, so the panel keeps this button in place meanwhile. */
  onEngaged?: (engaged: boolean) => void
  /** A change to a held position: the amounts held that the orders were worked out from, by option. Checked again before sending. */
  snapshot?: Record<string, number>
  onDone?: (receipt?: string) => void
}) {
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const [adding, setAdding] = useState('')
  const [seenIntent, setSeenIntent] = useState(intentKey)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const busy = (text: string) => { if (mounted.current) setStep({ kind: 'busy', text }) }
  // The wallet switched account: whatever this was in the middle of belongs to the old one.
  useEffect(() => watch(() => setStep({ kind: 'idle' })), [])
  // Reset non-busy steps when the user edits their curve, amount or mode; keep in-flight sign-in, RFQ or deposit waits intact.
  if (seenIntent !== intentKey) {
    setSeenIntent(intentKey)
    if (step.kind !== 'busy') setStep({ kind: 'idle' })
  }
  const engaged = step.kind === 'busy' || step.kind === 'deposit' || step.kind === 'wallets'
  useEffect(() => { onEngaged?.(engaged); return () => onEngaged?.(false) }, [engaged, onEngaged])

  async function send(pick?: Found) {
    try {
      busy('Connecting your wallet')
      const session = await connect(pick), { lib, signer } = session
      if (!mounted.current) return
      busy('Signing in to Derive')
      const link = await client(session).catch(error => { if (lib.errorCode(error) !== lib.NO_ACCOUNT) throw error })
      if (!mounted.current) return
      const account = link ? await lib.accountFor(link, signer.address, asset) : null
      if (!mounted.current) return
      if (!link || !account || account.available < needs) {
        const deposit = await lib.depositAddress(signer.address, asset, account?.subaccountId)
        if (!mounted.current) return
        const have = account?.available ?? 0
        setAdding(String(Math.max(deposit.least, Math.ceil(needs - have))))
        return setStep({ kind: 'deposit', ...deposit, have })
      }
      if (snapshot) {
        // The orders are the difference from what was held. If that changed since (another tab, a fill), they would build something else.
        const now = new Map((await lib.holdings(link, signer.address)).find(item => item.subaccountId === account.subaccountId)?.positions.filter(leg => leg.instrument.startsWith(`${asset}-${legs[0].instrument.split('-')[1]}-`)).map(leg => [leg.instrument, leg.amount]))
        if (!mounted.current) return
        if (now.size !== Object.keys(snapshot).length || Object.entries(snapshot).some(([name, count]) => now.get(name) !== count)) { onDone?.(); return setStep({ kind: 'error', text: 'Your position changed. Try again.' }) }
      }
      if (mode === 'take') {
        busy('Asking market makers for a price')
        const result = await lib.take(link, account.subaccountId, legs, ceiling, extra, tick)
        const paid = result.filled ? result.cost + result.fee : 0
        const text = result.filled
          ? result.partial
            ? (paid >= 0 ? `Done. Partially filled for ${dollars(paid)}.` : `Done. Partially filled and got ${dollars(-paid)} back.`)
            : (paid >= 0 ? `Done. You paid ${dollars(paid)}.` : `Done. You got ${dollars(-paid)} back.`)
          : `Nothing was traded. ${result.why}`
        if (result.filled) onDone?.(text)
        if (mounted.current) setStep(result.filled ? { kind: 'done', held: true, text } : { kind: 'error', text })
      } else {
        // Orders cannot outlast the trading key. If it would cut them short of settlement and is not fresh, the wallet renews it first.
        const settle = Math.max(...legs.map(leg => lib.settles(leg.instrument)))
        let ends = await lib.keyEnds(link, signer.address, localStorage)
        if (!mounted.current) return
        if (ends < settle && ends < Date.now() / 1000 + 29 * 24 * 3600) {
          busy('Renewing your permission')
          await lib.renewKey(signer, localStorage)
          ends = await lib.keyEnds(link, signer.address, localStorage)
          if (!mounted.current) return
        }
        busy('Posting your orders')
        const result = await lib.rest(link, account.subaccountId, legs, tick, ends)
        const text = result.refused ?? `${result.posted} order${result.posted === 1 ? '' : 's'} posted, waiting until ${fullDay.format(result.until! * 1000)}.`
        if (!result.refused) onDone?.(text)
        if (mounted.current) setStep(result.refused ? { kind: 'error', text } : { kind: 'done', held: true, text })
      }
    } catch (error) {
      if (mounted.current) setStep(error instanceof Choose ? { kind: 'wallets', list: error.wallets } : { kind: 'error', text: failure(error) })
    }
  }

  // Topping up is one wallet prompt: a USDC transfer to the person's own Derive deposit address. Prices have moved by the
  // time it lands, so the trade is not sent on its own: the person presses again on a current price.
  const short = step.kind === 'deposit' ? Math.max(step.least, Math.ceil(needs - step.have)) : 0
  async function add() {
    const session = current()
    if (step.kind !== 'deposit' || !session) return
    const { lib, signer } = session, amount = Number(adding)
    if (!Number.isFinite(amount) || amount < short) return setStep({ ...step, note: `Enter at least ${dollars(short)}.` })
    try {
      busy('Confirm in your wallet')
      if (!await sendUsdc(session, step.token, step.address, amount, step.decimals)) {
        if (mounted.current) setStep({ kind: 'error', text: `Your wallet has less than ${dollars(amount)} of USDC on ${CHAIN_LABEL}.` })
        return
      }
      busy('Waiting for Derive to credit it')
      // Derive credits a deposit in a minute or two. A first deposit also opens the account, so signing in works only after.
      for (const until = Date.now() + 5 * 60_000; Date.now() < until; await new Promise(resolve => setTimeout(resolve, 5_000))) {
        if (!mounted.current || current() !== session) return
        const link = await client(session).catch(error => { if (lib.errorCode(error) !== lib.NO_ACCOUNT) throw error })
        if (!mounted.current || current() !== session) return
        if (link && ((await lib.accountFor(link, signer.address, asset))?.available ?? 0) >= needs) {
          onDone?.()
          if (mounted.current) setStep({ kind: 'done', text: `${dollars(amount)} added. You can trade now.` })
          return
        }
      }
      if (mounted.current) setStep({ kind: 'error', text: 'The money was sent but Derive has not credited it yet. Try again in a minute.' })
    } catch (error) {
      if (mounted.current) setStep({ kind: 'error', text: failure(error) })
    }
  }

  if (step.kind === 'wallets') return <Wallets list={step.list} onPick={send} onCancel={() => setStep({ kind: 'idle' })} />
  if (step.kind === 'deposit') return <>
    <span className="trade-live" role="status">You have <b>{dollars(step.have)}</b> on Derive for {asset} trades. This needs <b>{dollars(needs)}</b>, added as USDC on {CHAIN_LABEL}.</span>
    <label className="trade-amount trade-add">Add $<input aria-label="Dollars to add" type="number" inputMode="decimal" min={short} step="1" value={adding} style={{ width: `${Math.max(2, adding.length) + .4}ch` }} onChange={event => { setAdding(event.target.value); if (step.note) setStep({ ...step, note: undefined }) }} /></label>
    <button type="button" onClick={add}>Add funds</button>
    <button type="button" className="quiet" onClick={() => setStep({ kind: 'idle' })}>Back</button>
    {step.note && <span className="trade-live" role="status">{step.note}</span>}
    <details className="trade-deposit">
      <summary>Or send it yourself</summary>
      USDC on {CHAIN_LABEL} to <code>{step.address}</code>Only this USDC: <code>{step.token}</code>
      <button type="button" className="quiet" onClick={() => send()}>I sent it, continue</button>
    </details>
  </>
  return <>
    <button type="button" disabled={step.kind === 'busy'} onClick={() => send()}>{step.kind === 'busy' ? step.text : label}</button>
    {step.kind === 'done' || step.kind === 'error' ? <span className="trade-live" role="status">{step.text}{step.kind === 'done' && step.held && <> <Link href="/positions">See your positions</Link></>}</span> : <>{note}<span className="hint trade-needs">Needs USDC on {CHAIN_LABEL}. Derive blocks some countries, including the US.</span></>}
  </>
}

/** Inline Close button for a held position on the market page: quotes the reverse legs, confirms, verifies snapshot, and fills. */
export function ClosePosition({ subaccountId, legs, snapshot, onEngaged, onDone }: {
  subaccountId: number
  legs: OrderLeg[]
  snapshot: Record<string, number>
  onEngaged?: (engaged: boolean) => void
  onDone?: (receipt?: string) => void
}) {
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'busy'; text: string } | { kind: 'quoted'; quote: Quote } | { kind: 'error'; text: string }>({ kind: 'idle' })
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => watch(() => setState({ kind: 'idle' })), [])
  const engaged = state.kind === 'busy' || state.kind === 'quoted'
  useEffect(() => { onEngaged?.(engaged); return () => onEngaged?.(false) }, [engaged, onEngaged])

  async function quote() {
    const session = current()
    if (!session) return setState({ kind: 'error', text: 'Reconnect your wallet on Your positions to close.' })
    try {
      setState({ kind: 'busy', text: 'Asking market makers for a price' })
      const answer = await session.lib.ask(await client(session), subaccountId, legs)
      if (!mounted.current) return
      if (!answer) return setState({ kind: 'error', text: 'No market maker quoted this just now.' })
      if ('refused' in answer) return setState({ kind: 'error', text: answer.refused })
      setState({ kind: 'quoted', quote: answer })
    } catch (error) {
      if (mounted.current) setState({ kind: 'error', text: failure(error) })
    }
  }

  async function confirm() {
    const session = current()
    if (!session || state.kind !== 'quoted') return
    const { quote: active } = state
    try {
      setState({ kind: 'busy', text: 'Closing' })
      const link = await client(session)
      const fresh = await session.lib.holdings(link, session.signer.address)
      const now = new Map(fresh.find(account => account.subaccountId === subaccountId)?.positions.map(leg => [leg.instrument, leg.amount]))
      if (Object.entries(snapshot).some(([name, count]) => now.get(name) !== count)) {
        await session.lib.withdraw(link, subaccountId, active.rfqId)
        onDone?.()
        if (mounted.current) setState({ kind: 'error', text: 'Your position changed. Press Close again.' })
        return
      }
      const fee = await session.lib.fill(link, subaccountId, active)
      const back = -(active.cost + fee)
      const receipt = back >= 0 ? `Closed. You got ${dollars(back)}.` : `Closed for ${dollars(-back)}.`
      onDone?.(receipt)
      if (mounted.current) setState({ kind: 'idle' })
    } catch (error) {
      if (mounted.current) setState({ kind: 'error', text: failure(error) })
    }
  }

  async function keep() {
    const session = current()
    const active = state.kind === 'quoted' ? state.quote : null
    setState({ kind: 'idle' })
    if (session && active) await session.lib.withdraw(await client(session), subaccountId, active.rfqId)
  }

  if (state.kind === 'quoted') {
    const back = -state.quote.most
    return <>
      <button type="button" onClick={confirm}>{back >= 0 ? `Close and get at least ${dollars(back)}` : `Close for at most ${dollars(-back)}`}</button>
      <button type="button" className="quiet" onClick={keep}>Keep</button>
      <span className="hint trade-needs">Quotes expire quickly. Press Close to confirm or Keep to drop.</span>
    </>
  }
  return <>
    <button type="button" className="quiet" disabled={state.kind === 'busy'} onClick={quote}>{state.kind === 'busy' ? state.text : 'Close position'}</button>
    {state.kind === 'error' && <span className="trade-live" role="status">{state.text}</span>}
  </>
}
