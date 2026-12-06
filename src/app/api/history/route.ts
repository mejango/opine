import { past } from '@/lib/history'

/** Saved hourly odds: `?asset=ETH` for all of an asset's dates, `?expiry=20261218` for every asset on a date. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const asset = params.get('asset') ?? undefined, expiry = params.get('expiry') ?? undefined
  if ((!asset && !expiry) || (asset && !/^[A-Z0-9]{1,12}$/.test(asset)) || (expiry && !/^\d{8}$/.test(expiry))) return Response.json({ error: 'Name an asset or a date.' }, { status: 400 })
  return Response.json(await past(asset, expiry), { headers: { 'Cache-Control': 'public, max-age=300' } })
}
