import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { rebuilt, snapOf, thin, type PastTrade, type Snap } from '@/domain/history'
import { impliedDistribution } from '@/domain/implied'
import { listAssets, readAsset, readTickers, readTrades } from './derive'
import { NETWORK, parseChain } from './derive-wire'

// ponytail: one file per asset and date, a line per hour, on the server's own disk. Nothing is pruned and one server
// writes; a database when there is more than one server or the files grow past what a request should read.
const DIR = join(process.env.HISTORY_DIR ?? '.history', NETWORK)
const HOUR = 3600
/** The most readings sent per market: hourly for a week, coarser beyond. */
const MOST = 168
let last: number | undefined, busy = false

/** Saves every market's odds once per hour. Called often; does nothing until a new hour has begun. */
export async function recordDue(nowMs = Date.now()): Promise<void> {
  const slot = Math.floor(nowMs / 1000 / HOUR) * HOUR
  if (busy) return
  busy = true
  try {
    await mkdir(DIR, { recursive: true })
    last ??= Number(await readFile(join(DIR, 'last'), 'utf8').catch(() => 0))
    if (last >= slot) return
    for (const asset of await listAssets()) {
      for (const expiry of await readAsset(asset).then(read => read.expiries, () => [])) {
        try {
          const chain = parseChain(await readTickers(asset, expiry), expiry.at), implied = impliedDistribution(chain)
          await appendFile(join(DIR, `${asset}-${expiry.date}.jsonl`), `${JSON.stringify(snapOf(slot, chain.spot, implied.ranges, implied.shares))}\n`)
        } catch { /* a book that cannot be read this hour has no reading for it */ }
        // Spread out, so the hourly sweep never crowds out a visitor's own reads.
        await new Promise(resolve => setTimeout(resolve, 250))
      }
    }
    last = slot
    await writeFile(join(DIR, 'last'), String(slot))
    await backfill(slot).catch(error => console.error('history backfill:', error))
  } finally { busy = false }
}

/** How many days before recording began are rebuilt from Derive's public trades, one rough reading a day. */
const DAYS = 7
/**
 * Once per history folder: fills the days before recording began. Each reading stands at the end of a day and is
 * rebuilt from that day's trades, so it is rougher than a recorded hour and absent where too little traded.
 */
async function backfill(slot: number): Promise<void> {
  const marker = join(DIR, 'backfilled')
  if (await readFile(marker, 'utf8').then(() => true, () => false)) return
  for (const asset of await listAssets()) {
    const expiries = await readAsset(asset).then(read => read.expiries, () => [])
    for (let day = DAYS; day >= 1; day--) {
      const t = slot - (day - 1) * 24 * HOUR - HOUR, from = t - 24 * HOUR
      const byDate = new Map<string, PastTrade[]>()
      try {
        // ponytail: at most 20,000 trades a day per asset are read; the busiest asset sees about 3,500.
        for (let page = 1, pages = 1; page <= Math.min(pages, 20); page++) {
          const read = await readTrades(asset, from * 1000, t * 1000, page)
          pages = read.pages
          for (const trade of read.trades) {
            const [, date, strike, type] = trade.instrument_name.split('-')
            if (type !== 'C' && type !== 'P') continue
            byDate.set(date, [...byDate.get(date) ?? [], { at: trade.timestamp / 1000, strike: Number(strike?.replace('_', '.')), type, mark: Number(trade.mark_price), index: Number(trade.index_price) }])
          }
        }
      } catch { continue }
      for (const expiry of expiries) {
        const snap = rebuilt(byDate.get(expiry.date) ?? [], expiry.at, t)
        if (snap) await appendFile(join(DIR, `${asset}-${expiry.date}.jsonl`), `${JSON.stringify(snap)}\n`)
      }
    }
  }
  await writeFile(marker, String(slot))
}

/** The saved readings for one asset's dates, or one date's assets, by "ASSET-DATE". */
export async function past(asset?: string, expiry?: string): Promise<Record<string, Snap[]>> {
  const wanted = new RegExp(`^(${asset ?? '[A-Z0-9]+'})-(${expiry ?? '\\d{8}'})\\.jsonl$`)
  const files = (await readdir(DIR).catch(() => [] as string[])).filter(name => wanted.test(name))
  return Object.fromEntries(await Promise.all(files.map(async name => {
    const lines = (await readFile(join(DIR, name), 'utf8')).split('\n').filter(Boolean)
    const snaps = lines.flatMap(line => { try { return [JSON.parse(line) as Snap] } catch { return [] } })
    return [name.slice(0, -6), thin(snaps.sort((a, b) => a.t - b.t), MOST)] as const
  })))
}
