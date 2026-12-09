/** The cookie holding the person's pinned markets: "ASSET-YYYYMMDD" joined by dots, in their order. */
export const PINS = 'pins'
const MOST = 24

// Derive settles at 08:00 UTC on the date.
const settles = (date: string) => Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8), 8)

/** The pins still to settle, each once, in the saved order. */
export const readPins = (raw: string | undefined, nowMs: number): string[] =>
  [...new Set((raw ?? '').split('.'))].filter(key => { const date = /^[A-Z0-9]{1,12}-(\d{8})$/.exec(key)?.[1]; return !!date && settles(date) > nowMs }).slice(0, MOST)

export const togglePin = (pins: readonly string[], key: string) => pins.includes(key) ? pins.filter(each => each !== key) : [...pins, key].slice(-MOST)

/** Puts a pin where another stands, the rest closing up around it. */
export function movePin(pins: readonly string[], key: string, onto: string) {
  const to = pins.indexOf(onto), rest = pins.filter(each => each !== key)
  if (to < 0 || !pins.includes(key)) return [...pins]
  rest.splice(to, 0, key)
  return rest
}
