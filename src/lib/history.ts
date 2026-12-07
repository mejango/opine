import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { snapOf, thin, type Snap } from '@/domain/history'
import { impliedDistribution } from '@/domain/implied'
import { listAssets, readAsset, readTickers } from './derive'
import { NETWORK, parseChain } from './derive-wire'

// ponytail: one file per asset and date, a line per hour, on the server's own disk. Nothing is pruned and one server
// writes; a database when there is more than one server or the files grow past what a request should read.
// The container's own disk is replaced on every deploy, so on Railway the record goes on the attached volume, whose
// path Railway names. HISTORY_DIR overrides; with neither (local runs) it sits beside the code.
const VOLUME = process.env.RAILWAY_VOLUME_MOUNT_PATH
const DIR = join(process.env.HISTORY_DIR ?? (VOLUME ? join(VOLUME, 'history') : '.history'), NETWORK)
if (process.env.RAILWAY_ENVIRONMENT && !VOLUME && !process.env.HISTORY_DIR) console.error('History is being saved inside the container and the next deploy will erase it: attach a Railway volume to this service.')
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
  } finally { busy = false }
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
