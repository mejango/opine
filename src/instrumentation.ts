/**
 * Keeps the home page's reads warm: the server asks itself for the home page every 30 seconds, which refreshes what
 * that page holds from Derive, so a visitor never waits for a cold read.
 * ponytail: a request to itself, so it warms exactly what the page reads; a refresher of its own if the page list grows.
 */
export function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  // Every market's odds are saved once an hour, so the page can show how a curve has moved. Asked every five minutes; a no-op until the hour turns.
  // The import sits inside this check so the build leaves the file-writing code out of the edge runtime.
  const record = async () => { if (process.env.NEXT_RUNTIME === 'nodejs') await import('./lib/history').then(history => history.recordDue()).catch(error => console.error('history:', error)) }
  setTimeout(record, 20_000)
  setInterval(record, 300_000).unref()
  if (process.env.NODE_ENV !== 'production') return
  const warm = () => fetch(`http://127.0.0.1:${process.env.PORT ?? 8080}/`, { signal: AbortSignal.timeout(25_000) }).then(response => response.text()).catch(() => {})
  setTimeout(warm, 3_000)
  setInterval(warm, 30_000).unref()
}
