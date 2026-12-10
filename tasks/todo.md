# Probility step 1: implied distribution from the Derive options book

Design: [docs/DESIGN.md](../docs/DESIGN.md).

## Plan refinement

- **Objective:** A new local repo, Probility, whose landing page lets a user pick an asset and an expiry and shows the probability distribution of the price on that date as implied by Derive's options book, in Metalog's chart; success is a live chart for ETH, BTC, SOL and HYPE with the at-or-above question answering correctly, and Metalog's repos untouched. Step 2 (user shape to orders) is out of scope and gets its own design.
- **System fit:** Outcome (see the implied distribution) → capability (`src/domain/implied.ts`) → evidence (Derive public tickers via `src/lib/derive.ts`, strike quote coverage shown on the page) → display (`DistributionChart`); there is no prepared action, authority or execution link in step 1 because nothing is signed or sent, and no existing consumer is affected because the repo is new.
- **Reuse and simplicity:** Metalog's `distribution.ts` is copied verbatim and `PositionChart` is cut down rather than rewritten; no wallet, SDK, wagmi, react-query, API routes or deploy files; pickers were native selects (replaced by a styled menu of links at jango's request), the server reads once and the browser socket keeps it current; the copy is recorded in the design with the shared-package path if the experiment graduates.
- **Evidence and unknowns:** Verified live on 2026-12-04: `api.derive.xyz/v3` public endpoints answer without auth, send no CORS allow-origin, and return bid, ask and vols per strike (fixture saved from ETH 25 Dec); unverified: quote quality on SOL and HYPE wings, and Next 16 fetch caching for POST, which is why the cache is a small in-memory map.
- **Verification:** `npm run check` (lint, typecheck, vitest, build); vitest covers flat-vol shares against the lognormal closed form, the live fixture (shares sum to 1, non-decreasing cumulative chance, quoted-strike count) and Derive response parsing; the running page is loaded in a browser for each asset and a failed read is shown as an error; Codex reviews the plan and the result.
- **Resource budget:** One session, one new repo, about ten source files; live Derive reads are bounded to one instruments call per asset and one tickers call per expiry viewed; replan if the fitted curve misrepresents the bars or Derive's data is too sparse to show honestly.

## Plan

- [x] Recon: Metalog chart and math, noop-c Derive patterns, live Derive probe
- [x] Design written
- [x] Codex review of the plan and design (verdict "fix first"; findings folded in, see Review)
- [x] Scaffold: package.json, Next config, styles, layout
- [x] `src/domain/implied.ts` with tests
- [x] `src/lib/derive.ts` and `src/lib/derive-wire.ts` with parsing tests
- [x] `DistributionChart` adapted from Metalog's `PositionChart`
- [x] Landing page: asset and date selects in the headline, chart, facts line
- [x] jango, mid-build: continuous tails instead of overflow columns
- [x] jango, mid-build: live spot and distribution over Derive's socket
- [x] jango, mid-build: asset and date as dropdowns in the headline
- [x] jango, mid-build: every Derive option asset
- [x] `npm run check` green
- [x] Browser check on every asset, desktop and phone width
- [x] Codex review of the result, fixes applied

## Review

Built 2026-12-04. `npm run check` is green (12 tests). Checked in a browser against live Derive data: every one of the 18 option assets renders at its default date, all 39 dates of BTC, ETH, SOL and HYPE render, the dropdowns navigate, the socket goes live within a few seconds, and the axis holds still while live. Desktop and phone width.

Codex (gpt-6.1-sol, read-only), two reviews:

- Plan review, verdict "fix first". Taken: fit in positive price space with a tolerance and hide a bad fit, keep answers on the strike shares, a skewed-vol regression test, forward from `option_pricing.f`, paging the instrument list, softer wording than "exact" and "not a model", settlement wording.
- Result review, verdict "fix before accepting". Taken: "Live" now needs a ticker in the last 5 s on an open socket; a tail with no bar states its share in the legend; the skew uses the three-point derivative for uneven strikes (Codex's case, 44.0382% above 1000, is now a test); middots removed and gated by a test. Not taken: resetting state when the server prop changes for the same market, because nothing re-requests the same market and a read error and tickers never arrive together.

What changed from the first plan, and why:

- Vol per strike is the mark held inside bid and ask, not the bid/ask midpoint. The midpoint made 24 of 34 strikes negative on ETH June 2027.
- Repair is isotonic regression, not a running maximum, which let one stray quote flatten every later strike.
- The curve is fitted to log price. Tails are drawn on the axis.

Limits to know:

- Between quotes the shape is Derive's own mark, which follows its pricing feed. Thin books (ADA and CC had no strike quoted on both sides) show Derive's model, and the page says how many strikes are quoted.
- No browser test is checked in; the browser pass above was by hand.
- Not deployed. No remote.

# Step 2a: the band and the user's curve on the chart

No orders, no account, nothing signed. This puts on the chart the two things both Take and Rest need: how firmly the book holds its shape, and the user's own shape.

## Plan refinement

- **Objective:** Show the band around the market's shape and let the user add and drag their own curve, with the at-or-above answer reading "market, you say"; success is both visible and usable on the live page, with no order code and Metalog untouched.
- **System fit:** Outcome (see how firm the market's belief is, state your own) → capability (`implied.ts` band, `ranges.ts` price curve) → evidence (the same live Derive tickers) → display (`DistributionChart`); prepared action, authority and execution stay absent, and the user's curve is held in `Market` because the order engine will read it there.
- **Reuse and simplicity:** The drag is Metalog's `PositionChart` pointer and keyboard handling (shift the location, scale the spread) applied to the log-price metalog the market curve already uses; the band reuses `impliedDistribution` with a vol shift rather than a second estimator; no new dependency.
- **Evidence and unknowns:** Bids and asks strike by strike are too ragged to difference (a lone low bid makes garbage), so the band is the estimate shifted by the median distance to bid and to ask over two-sided strikes, a summary and labelled as one; how Derive builds its marks is being checked against its docs and is unconfirmed until that returns.
- **Verification:** `npm run check` with new tests (band shares sum to 1 on the same ranges and the wide shape puts more chance in the tails than the narrow one, a dragged curve stays a valid distribution); browser pass on desktop and phone for drawing, dragging, keyboard and reset while live; Codex reviews the diff.
- **Resource budget:** Three source files touched (`implied.ts`, `ranges.ts`, `DistributionChart.tsx`) plus `Market.tsx` and styles; replan if the stepped band reads as noise on far dates or dragging fights the hover question.

## Plan

- [x] `implied.ts`: median distance to bid and ask, and a vol shift
- [x] `ranges.ts`: price curve from coefficients, shared by the market fit and the user's curve
- [x] Chart: stepped band on the bars, user's curve, drag and keys, "you say" in the answer line
- [x] `Market.tsx`: hold the user's curve, add and reset controls, band in the facts line
- [x] Tests, `npm run check`, browser pass
- [x] Codex review of the diff, fixes applied (verdict 'fix before accepting'; both findings taken: the user's numbers are now one monotone map of the market's distribution, and a lost market fit withholds the comparison and keeps Remove)

# Step 2b: prepared orders, up to the Execute button

Nothing is signed or sent. The page turns the drawn shape and the amount into the real Derive orders it would place, priced off the live book, and stops at the button.

## Plan refinement

- **Objective:** After drawing a shape and entering an amount, the user sees the exact orders (instrument, side, size, limit price, fees), what they cost, the profit or loss at every price computed from those orders, a Take or Rest choice, and a final button; success is those numbers being reproducible from the live book by hand, with no account code and nothing sent.
- **System fit:** Outcome (know exactly what pressing the button would do) → capability (`src/domain/orders.ts`, pure) → evidence (live bid, ask and sizes per option from the tickers already subscribed, tick, step, minimum and fee rates from Derive's instrument list) → prepared action (the order list) → display (`Trade` panel under the chart); authority and execution stay absent, and the button says so when pressed.
- **Reuse and simplicity:** A payoff that is straight between strikes is exactly a set of calls above and puts below its lowest point, so the engine is a slope-change decomposition, not an optimiser; it replaces the stand-in `bet.ts` payout for display; Rest reuses `impliedDistribution` for the resulting shape; no new dependency, no depth subscription.
- **Evidence and unknowns:** Top-of-book only: an order larger than the size shown at the best price is flagged, not repriced; fees follow the instrument's own `base_fee`, `taker_fee_rate`, `maker_fee_rate` and `mark_price_fee_rate_cap` and are not checked against a real fill; margin for sold legs is not modelled (the position's payoff never goes below zero at expiry, so the premium is the worst case at expiry only if every leg fills, which is why Take is meant for an all-or-nothing route and Rest only buys).
- **Verification:** `npm run check` with tests (legs reproduce the target payoff at every strike, cost plus fees equals the amount within rounding, worst case equals the stated max loss, Rest has no sells, a narrower shape has no Rest); browser pass on ETH and a thin asset for both modes; Codex reviews the engine.
- **Resource budget:** One new domain file, one new component, wire specs and prices through `derive-wire.ts`; replan if the decomposition needs more than about a dozen orders for ordinary shapes or fees eat small stakes.

## Plan

- [x] Wire: bid, ask, sizes and mark per option; tick, step, minimum and fee rates per asset
- [x] `orders.ts`: target payoff at strikes, legs, pricing, sizing to the amount, summary; tests
- [x] Rest: buy-only (convex) version at the user's own fair price, and the resulting shape
- [x] `Trade` panel: amount, Take or Rest, stats, profit and loss from the legs, order list, final button
- [x] `npm run check`, browser pass
- [x] Codex review, fixes applied (verdict 'fix before accepting', six findings, all taken: worst case of the rounded orders held to the amount, prices chosen after final sides, quotes checked per order, break-even past the last strike, a real vol inversion for resting bids, limit prices at tick precision; pricing rules moved into the domain)

# Cover page

- **Objective:** `/` is a cover: the title, the tagline "Show me the odds", one date, and every asset's implied distribution for it, three to a row, each linking to its market page (`/?asset=X&expiry=D`, unchanged).
- **System fit and reuse:** Same evidence (Derive tickers) and the same capability (`impliedDistribution`); the bar and curve geometry moved from the chart into `ranges.ts` (`plotOf`) first, unchanged, so the big chart and the small ones share it. Read once on the server, no sockets on the cover.
- **Known limits:** No date is listed for every asset, so the cover opens on the date most assets share at least a week out and names the assets with no options that day. A cold cover makes about 35 Derive reads; `derive.ts` now paces every read to 20 per 5 s.
- **Verification:** `npm run check`; browser at 1280 and 390 wide: 15 cards on 18 Dec, date menu changes the date, a card opens its market page.

- [x] Refactor: `plotOf` and `densityLine` in `ranges.ts`
- [x] `Cover`, `MiniChart`, request pacing, styles
- [x] `npm run check`, browser pass

# Placing orders (started 2026-12-04)

- **Objective:** The final button sends the prepared orders from the person's own wallet and Derive account. Take fills whole or not at all within the stated ceiling; Rest posts the buy-only orders on the book.
- **System fit:** Prepared action (the order list, unchanged) → authority (the owner's wallet signs a login and a 30-day trade-only key held in the browser; no server holds keys or funds) → execution (`src/lib/account.ts` over Derive's socket) → display (`Execute.tsx` in the trade panel). Off unless `NEXT_PUBLIC_TRADING=1`.
- **Reuse:** Ported from the earlier app at tag `opine-v1` (login, deposit address, session key), minus Privy (jango: direct wallet, self custody). Take uses Derive's quote requests with `max_total_cost`, so several legs fill as one.
- **Evidence:** Derive's public margin simulator needs no collateral beyond cost for a buy 1, sell 2, buy 1 call structure under standard margin. Accounts are per market group (BTC and ETH share one, HYPE has its own, and so on), so deposits are per group. On testnet a throwaway key gets as far as the deposit address.
- **Unknowns:** whether market makers answer small multi-leg quote requests; the shape of `private/get_subaccount` (the `manager_id` match is unverified); fee wiring (needs a Derive referral code).
- **Verification:** `scripts/testnet-walk.ts` end to end with a funded throwaway key, then the browser flow with a real wallet on testnet, then one small mainnet trade by jango before the flag goes on in production.

- [x] Account layer and testnet walk script
- [x] Send button with connect, deposit and result states, behind the flag
- [x] Funded throwaway key walked on testnet 2026-12-04: account found by `manager_id`, trading key allowed (numeric scope codes, options only), a two-leg Take filled whole by quote request (0.1 ETH call spread, paid $1.93 with fees), a Rest order posted; positions and open order confirmed on the account
- [x] Browser flow on testnet 2026-12-04, driven with a stand-in wallet that signs with the throwaway key: a four-order $100 Take filled from the page ("Done. You paid $94.52."). A real browser wallet and the "Add funds" prompt are still untried.
- [x] "Your positions" page (`/positions`, linked in the header where trading is on): each asset and date as one trade with its orders, worth and profit; Close asks for one quote for the reverse of every order, shows what you get, and fills on confirm; resting orders listed with Cancel. Checked on testnet in the page: cancel, quote ("Close and get $0.39"), close, funds updated.
- [x] Resting orders are signed to last until the option settles (the SDK default was five minutes).
- [x] Hardening pass 2026-12-04 (jango: "fix these"), each checked on testnet in the page with a stand-in wallet unless noted:
  - Withdraw to the owner's wallet from "Your funds on Derive", signed by the wallet over a wallet-logged-in connection (Derive refuses it from the trading key's connection: "missing required scope: withdraw"). Accepted by Derive; arrival on Sepolia not yet seen.
  - Funds shown per market group ("BTC, ETH  $9.99"), named as on Derive.
  - Wallet choice when the browser announces several (EIP-6963), remembered; no mobile wallet link (needs a WalletConnect project id).
  - A wallet account switch ends the connection everywhere on the page.
  - A reload reconnects with no prompt when the browser holds the key.
  - Rest is all or nothing: one label per set, cancelled by label if any order is refused (script-checked path only for the success case).
  - "Add funds" seen and pressed: a brand-new wallet went deposit, credit (about 100 s), sign-in, trade. Two bugs found and fixed: live ticks reset the step, and a stale quote swapped the button out mid-wait. After a deposit the person presses again on a current price; nothing trades on its own.
  - Trading key: Derive allows six per wallet and expired ones keep their place, so the key is one per wallet, made from the wallet's signature of a fixed text, allowed for 30 days, options only. Disconnect ends it at Derive.
  - Script policy (`src/proxy.ts`): per-request nonce, connections only to this site and Derive.
  - Mainnet USDC guard: the deposit token must be Ethereum's USDC (matches what Derive's mainnet API names today).
- [x] Codex gpt-6.1-sol, two adversarial passes on the money code (2026-12-04). Fixed: fee allowance held inside the Take ceiling; close fee held to 1.5 times the estimate so "at least" is a floor; account-switch guard on the connection; no trade sent on its own after a deposit; close checks holdings against the quoted snapshot; options-only holdings; fractional strikes; key renewed when under a day is left; Disconnect does not bring back an ended key; withdrawal uses the account's own manager; the charged fee is reported. Tried and dropped: a tighter fee cap on resting orders and a short execution signature (Derive refuses both).
- [ ] Accepted for now, jango to rule: the trading key cannot be rotated (one fixed key per wallet because of Derive's six-key cap), so a copy stolen from a browser works again whenever the owner next allows the key. Two tabs can still race a close between the re-check and the fill.
- [x] Hover on both charts reads the chance of ending below and above the pointed price (`chanceEitherSide` in `src/domain/ranges.ts`); tagline "What do we think?".
- [x] Referral code `opine` (jango, 2026-12-08; registered on mainnet only) sent with resting orders, quote requests and fills in `src/lib/account.ts`. Not yet seen on a real trade: testnet has no such code and the throwaway testnet key is gone.
- [x] Fee 2.5% (jango, 2026-12-08: "do the 2.5% fee thing"): `OPINE_RATE` in `src/domain/orders.ts`, taken on the orders' net premium when that is positive, shared among the buys, inside the cost and so inside the amount; sent as Derive's `extra_fee` on quote requests and resting orders (mainnet only, where the code exists); shown as "Fees: $x to Derive, $y to Opine". A close carries none. Tests cover the amount, the shares and the cost; the panel was read in the browser.
- [ ] Pushed on jango's word 2026-12-08, untested on a real trade. Still to confirm with one small mainnet Take and one Rest: that Derive accepts `extra_fee` under our code, that its fee estimate and suggested allowance count it, and that "You paid" does not count it twice (the fill's `fee` and `extra_fee` are added)
- [ ] jango: real wallet on testnet at port 3022, then one small mainnet trade before the flag goes on

## Change a held position from the chart (2026-12-04)

- [x] Refactor: profit and loss summary shared (`outcome`), no behaviour change
- [x] Domain: `sharesFromHeld` (curve read back from a position), `change` (trade only the difference, amount is the whole position's worst case), `holding`; tests
- [x] Page: holdings read silently on the asset page, curve overlaid, panel "Change your position", Take only
- [x] Execute re-reads holdings against the snapshot before sending
- [x] Testnet walk in the page: ETH 18 Dec, 10 orders, filled, panel returned to the new position

Review: the rebuilt curve's strength is a guess (`CONVICTION`), its shape is not. The fill paid back more than the book estimate ($31.31 against $11.60), since market makers quoted inside the book.

## Past curves behind the live one (2026-12-07)

## Plan refinement

- **Objective:** On an asset and date page the chart shows the market's curve at earlier hours behind the current one, dimmer the older, over the last 24 hours by default; the person can pick 3 days or 7 days, turn it off, scrub with the existing slider (the trail follows the time on show) and press Play to watch the span run forward to live. Cover cards are unchanged.
- **System fit:** Evidence (the hourly record in `src/lib/history.ts`, served by `/api/history`, already loaded by `TimeBar`) → rule (`trailOf` in `src/domain/history.ts` picks the readings) → page state (`src/lib/past.ts` holds the span next to the time on show) → display (`DistributionChart` draws each reading through `plotOf` on the live axis). Nothing in orders, account or execution is touched.
- **Reuse and simplicity:** Reuses the loaded series, `thin`, `drawable`, `plotOf` and the chart's own step path; no new fetch, route or dependency. The span choice is four plain buttons, not a dropdown. The existing drawing gestures are untouched.
- **Evidence and unknowns:** Local `.history` holds 24 hourly BTC readings; production answered with 5 on 2026-12-07, so the server's record looks to restart on each deploy (to report, not fixed here). Cost of fitting eight extra curves per slider step is measured in the browser.
- **Verification:** A vitest case for `trailOf`; `npm run check`; the page loaded locally with the saved hours: trail drawn, span buttons, Off, scrub, Play, a drag on the curve still shaping it, phone width.
- **Resource budget:** One session, five files. Replan if fitting the past curves makes the slider or a drag stutter.

- [x] `trailOf` and test
- [x] Span in the page's time state, remembered in the browser
- [x] Chart draws the trail; legend entry
- [x] Play and span buttons on the time bar
- [x] `npm run check`, browser check

Review: `npm run check` green. In the browser on the 24 locally saved BTC hours: eight earlier curves drawn at 0.16 to 0.6 opacity, the trail follows the slider, Play ran 24 hours and ended live, Off removed the curves and stayed off after a reload, a drag still drew the person's own curve, phone width laid out. A slider step costs about 15 ms more with the trail on (dev build), so the fits are not cached. Not checked: a touch device. Live on opine.money 2026-12-07.

## The hourly record must survive a deploy (2026-12-07)

Found: production's first saved hour is 15:00 UTC on 7 Dec, and the last deploy was pushed at 15:06 UTC. The record is written to `.history` inside the container, which every deploy replaces.

- [x] `src/lib/history.ts` writes to the Railway volume when one is attached (`RAILWAY_VOLUME_MOUNT_PATH`), and logs an error on Railway when none is
- [x] jango attached a volume to the service in Railway
- [x] Pushed `2b14f48`; the 19:00 and 20:00 UTC readings were still served after the next deploy (`d7ba4ef`, the trail)

## A share image per market (2026-12-08)

## Plan refinement

- **Objective:** A link to an asset and date page previews as that market's own picture: the question, the curve with its dotted bars, the earlier curves faint behind it, the price now and the even-odds price. The cover and the all-dates page keep the present static picture. jango sees a preview before anything is pushed.
- **System fit:** Evidence (Derive tickers through `src/lib/derive.ts`, the hourly record through `src/lib/history.ts`) → rule (`impliedDistribution`, `plotOf`, `trailOf`, all existing) → display (a new image route, `src/app/api/og/route.tsx`, and `generateMetadata` on the page pointing at it). Orders, account and the page's own chart are untouched.
- **Reuse and simplicity:** Next's bundled `ImageResponse`; the chart is the same `plotOf` output drawn as one SVG, with text laid over it. The rule that picks a date when none is named moves to one shared function used by the page and the image. One new dependency, the Alegreya font files (OFL), because the site's headline face is a system font a server does not have.
- **Evidence and unknowns:** Unknown until tried: whether the renderer draws SVG patterns inside an embedded SVG, whether the static `opengraph-image.png` beside the page overrides the page's own image, and how the tree emoji is drawn without a network fetch.
- **Verification:** The image fetched locally for BTC and for a small-priced asset and looked at; the page's `og:image` tag read from the served HTML for a market, the cover and the all-dates page; an unknown asset falls back to the static picture; `npm run check`.
- **Resource budget:** One session, one route, a few lines in the page. Replan if the renderer cannot draw the dotted bars.

- [x] Shared date choice, no behaviour change
- [x] Image route
- [x] Page metadata
- [x] Checks and preview to jango, who asked for the footer line to go and for the site's own tree in place of the fetched emoji; both done, and nothing is fetched to draw the picture

Review so far: the renderer draws the dotted bars from an embedded SVG; the static picture beside the page does not override the page's own; a market page serves `og:image` and `twitter:image` at `/api/og`, the cover and all-dates page keep the static one; an unknown asset redirects to the static picture. Looked at for BTC and HYPE.

## The time slider drawn as candles (2026-12-08)

## Plan refinement

- **Objective:** On a market page the time slider's track becomes a strip of candles under the chart, one per saved hour: body the middle half of the odds, wicks 10% to 90%, a tick at even odds, a line for the asset's price. Press, drag and keys move through time as they do now; no control is added. Cover pages keep the plain slider. Tried locally by jango before anything ships.
- **System fit:** Evidence (the saved hours already loaded by `TimeBar`) → rule (`candleOf` in `src/domain/history.ts`, from the same fitted curve the chart draws) → page state (`src/lib/past.ts`, unchanged) → display (`TimeBar` draws the strip; `DistributionChart` gives it a place under the drawing). Orders and the fee branch are untouched.
- **Reuse and simplicity:** The native range input stays and does the scrubbing, laid unseen over the strip, so keyboard and screen readers keep working. The 24h, 3d, 7d choice sets the strip's span as well as the trail. The top-left slot in the chart and the price label's dodge around it are removed.
- **Evidence and unknowns:** jango placed the slider in the top left on purpose two days ago; this moves it, so it is his to accept or reject by feel. Unknown: how 168 candles read at phone width.
- **Verification:** A vitest case for `candleOf`; `npm run check`; in the browser: strip drawn, press and drag move the time, the hour on show is marked, Play walks the strip, span buttons resize it, a drag on the curve still draws, phone width, the hidden-chart view still has a time control.
- **Resource budget:** One session, five files, local only. Replan if the native input cannot be made to map one slot per candle.

- [x] `candleOf` and test
- [x] Strip in `TimeBar`, placed under the chart
- [x] Browser: press, drag, keys to live, Play, span buttons, drawing, hidden view keeps a slider, phone width. Local only, for jango to try

Changed course the same day (jango: "the thinner the view is the less value it has", then "do option 2"): the strip is dropped and the slider is back where it was. The candles are a second drawing of the main chart, switched by a `Candles` button beside the trail's spans: a candle per saved hour over the chosen span plus one for now, a press or drag on them moves the time, the slider and Play still work, and the curve cannot be drawn until switching back. Checked in the browser at desktop and phone width. Local only.
Shipped form (jango's rulings while trying it, 2026-12-08): the top line is `Mode: curve`, the underlined word toggling to `candles`. The slider and `Live` show in curve mode only; candles keep `24h 3d 7d`. Play is removed. The word "Trail" is removed, its buttons kept. A hovered candle takes over the bold reading with its time, price then and even-odds price.

# UX and trading audit fixes (2026-12-08)

## Plan refinement

- **Objective:** Fix verified UX, mobile, and money-path state bugs across the market chart, trade panel, execution flow, and `/positions`, and add high-signal trader clarity (expected profit under your curve, Derive USDC balance and resting-order visibility on the market page, actionable refusals, and held-position resizing) without altering Opine's chosen layout, curve gestures, or wire-level Derive order signing.
- **System fit:** Evidence (`useLiveTickers` live state, existing `holdings()` fetch for USDC balance and open orders) → capability (`expectedPnl` in `src/domain/orders.ts`, best-funded subaccount choice in `src/lib/account.ts`) → prepared action & authority (`Trade.tsx`, `Execute.tsx` freeze requotes while engaged and preserve receipts) → display (`DistributionChart.tsx`, `Market.tsx`, `TimeBar.tsx`, `Pick.tsx`, `MiniChart.tsx`, `Positions.tsx`, `globals.css`). Server API routes, OG image, and Derive wire signing/RFQ execution payloads stay unchanged.
- **Reuse and simplicity:** Reuses `expectedPayoff`'s 400-point quantile quadrature for `expectedPnl`, the existing 30s `holdings()` call in `Market.tsx` (zero extra Derive requests) for balance and resting orders, `Pick.tsx` for dropdowns, and existing CSS variables and `.quiet`/`.trade-live` classes. No new dependencies or layout restructures.
- **Evidence and unknowns:** All defects were verified directly in source at `1f3cf37` (mobile `.positions` CSS hiding Withdraw/resting columns, 10s requote unmounting `<Execute>`, 3s fill receipt erasure, deposit input Backspace fight, held-position resize no-op, discarded `live` flag, stale `Pick` state, unmemoized `MiniChart`). Live Derive order execution (`account.ts` RFQ/book routing and mainnet `extra_fee`) cannot be exercised in this sandbox without network/funded keys, so wire execution stays untouched.
- **Verification:** `eslint . --max-warnings=0`, `next typegen && tsc --noEmit`, `vitest run` (including new tests for `expectedPnl` and subaccount selection, plus the existing no-middot gate), `next build --webpack`, and rendered desktop/mobile checks.
- **Resource budget:** Single focused pass touching ~10 files in `probility/src`, `test/implied.test.ts`, and `tasks/todo.md`. Replan only if a type/build issue or layout regression surfaces during verification.

- [x] Domain & account: `expectedPnl` in `src/domain/orders.ts`, best-funded subaccount selection in `src/lib/account.ts`
- [x] Trade & execute reliability: freeze requotes while engaged, preserve fill receipt across `reload`, fix deposit input/cancel/auto-exit, reset stale status on edit, actionable refusals, thin-book warning, Rest summary, expected profit, balance & resting-order summary, held-position resize and close link
- [x] Chart, navigation & polish: sync `Pick`, restore `live` status in `TimeBar`, hide `trail` controls when chart hidden, collapse empty sidebar in candles mode, peak-anchor grab fix, anchor hover + `Escape`, break-even legend, memoize `MiniChart`, preserve expiry on asset switch
- [x] Positions fixes: scope mobile hidden columns to `.positions-legs` (restoring Withdraw and resting-order columns), busy state on `Cancel`/`Disconnect`, `Cancel all`, exact-cent `Withdraw` pre-fill and validation
- [x] Tests, full checks (`eslint`, `typecheck`, `vitest`, `build`), and review summary in `tasks/todo.md`

Review (2026-12-08): `eslint . --max-warnings=0`, `next typegen && tsc --noEmit`, `vitest run` (43/43 passing, including new tests for `expectedPnl`, best-funded subaccount selection, and wallet-rejection copy, plus the no-middot check), and `next build --webpack` are all green. Not run: live browser session against Derive (sandbox has no network/funded wallet); live Derive wire execution (orderbook fallback / `enableTakerProtection`) was intentionally left untouched for a separate testnet-verified pass.

# Order builder, Take routing, shareable curves, and inline close (2026-12-08)

## Plan refinement

- **Objective:** Deliver the four next-wave UX and trading upgrades requested by jango: (1) fix knot pruning in `prepare()` so small/moderate bets stop building backwards or fee-heavy tail spreads, (2) upgrade `take()` to let market makers compete briefly and fall back to IOC book orders on safe 1-leg or buy-only trades when the book is cheaper or no MM answers, (3) make drawn curves shareable via a validated `?v=` URL parameter rendered on both the market page and its `/api/og` card, and (4) allow closing a held position inline from the market page plus surfacing free margin when Derive reports it.
- **System fit:** Domain (`weakestKnot` in `src/domain/orders.ts`, `encodeCurve`/`decodeCurve` in `src/domain/ranges.ts`) → execution (`ask`/`take` competition + safe IOC book fallback and free-margin reading in `src/lib/account.ts`) → UI (`Market.tsx`, `DistributionChart.tsx`, `Trade.tsx`, `Execute.tsx`, `src/app/page.tsx`, `src/app/api/og/route.tsx`). Mainnet `extra_fee` remains wired through the same `REFERRAL`/`extraFee` helpers and still awaits a single live mainnet trade check.
- **Reuse and simplicity:** Replaces `orders.ts`'s broken slope-change sort with an 8-line vertical-error knot drop (`weakestKnot`) rather than adding a new optimizer or arbitrary ratio caps; reuses `validateCoefficients` for URL curve decoding so malformed links are rejected safely; reuses `ask`/`fill`/`withdraw` for inline Close on the market page; reuses `plotOf`/`densityLine` in `/api/og/route.tsx` to overlay the shared blue curve.
- **Evidence and unknowns:** Benchmarked `weakestKnot` offline on the real ETH 25 Dec fixture (`test/fixtures/eth-20261225-tickers.json`) across 10 views at `$25`/`$100`/`$1000`: negative-EV trades dropped from 4 to 0, `-10% bearish $25` stopped buying a backwards bullish call spread (`-$18.9` EV), `left tail lean` stopped refusing, and `+10% bullish $100` EV rose from `+$20.9` to `+$72.5` with zero Rest regression. Wire fields (`orderbook_total_cost`, `OrderCreatedWireResponse`, `initial_margin`) were verified against `@derivexyz/derive-ts/dist/generated-B_XXcIA9.d.ts`; live Derive IOC fallback and `initial_margin` sign behavior still require a live testnet walk (`scripts/testnet-walk.ts`) before production trading reliance.
- **Verification:** Unit tests in `test/implied.test.ts` covering `weakestKnot` (including `-10% bearish $25` and `left tail lean` regressions), `encodeCurve`/`decodeCurve` roundtrip and invalid-input rejection, `ask()` quote competition and `take()` IOC book fallback + partial-fill accounting with a mock `DeriveClient`, and `initial_margin` balance capping; full gate (`eslint`, `next typegen`, `tsc --noEmit`, `vitest run`, `next build --webpack`).
- **Resource budget:** Single focused pass touching ~10 files with no new dependencies. Replan if `orders.ts` pruning breaks any existing order invariant or if `/api/og` hits layout/clipping issues with two curves.

- [x] `orders.ts`: replace slope-change pruning with geometric `weakestKnot` simplification and add regression tests on the ETH fixture
- [x] `account.ts` & `Execute.tsx`: brief MM quote competition in `ask()`, safe 1-leg/buy-only IOC book fallback and `orderbook_total_cost` check in `take()`, free-margin (`initial_margin`) balance capping, unit tests with mocked `DeriveClient`
- [x] `ranges.ts`, `Market.tsx`, `DistributionChart.tsx`, `page.tsx`, `api/og/route.tsx`: `?v=` curve encoding/decoding, `"Share"` button copying link, shared blue curve rendered on `/api/og` preview
- [x] `Trade.tsx` & `Execute.tsx`: inline `"Close position"` flow inside `"Change your position"` with snapshot check and Keep/Confirm controls
- [x] Full checks (`eslint`, `typecheck`, `vitest`, `build`) and review summary in `tasks/todo.md`

Review (2026-12-08): All four upgrades implemented and verified locally (`eslint . --max-warnings=0`, `next typegen && tsc --noEmit`, `vitest run` 46/46 passing, `next build --webpack`). Still requires live testnet/mainnet verification for the new IOC book fallback and `initial_margin` balance capping (`scripts/testnet-walk.ts`) plus the existing mainnet `extra_fee` check.

## Losing trades refused (2026-12-08)

## Plan refinement

- **Objective:** A new trade that loses on average by the user's own curve is refused, with a way forward (jango: "refusal too for these. with a call to action").
- **System fit:** The rule lives in `src/domain/orders.ts` (`worthTaking`, on `expectedPnl`); the chart calls it where it prepares, `Trade.tsx` only words it.
- **Reuse and simplicity:** One wrapper around `prepare`, one new `Refusal` kind. Changing a held position is left alone.
- **Evidence and unknowns:** On the saved ETH book, 3% shifts, a 10% wider curve and a slight lean all lost by their own curve at $100 in 40 of 40 jittered books; 10% shifts won. Unknown how often a larger amount rescues a mild curve.
- **Verification:** Fixture test (mild refused, bold kept, the suggested amount wins), full check, browser.
- **Resource budget:** One pass, four files.

- [x] `worthTaking` and test
- [x] Refusal line and "Or try $x" button

## Picking a region of the chart to bet on (2026-12-09)

## Plan refinement

- **Objective:** Beside drawing a whole curve, the user can pick a region of the chart: a click bets past that price with one option, a drag across several columns bets on that range (jango: "build B. we want single options. then allow the user to drag to create a range").
- **System fit:** The rules live in `src/domain/orders.ts`: `regionOf` snaps a click or drag to strikes, `pickTrade` turns the region into orders (one bought call or put, or `prepare` on a payoff that is level across the range). The chart only gathers the gesture and shows the region; `Trade.tsx` and `Execute.tsx` are reused unchanged.
- **Reuse and simplicity:** No new panel, no new execution path. Buying only: a sold single option has no capped loss. Not offered while a position is held on the market, where the panel changes that position.
- **Evidence and unknowns:** `prepare` already builds a level payoff between strikes from knots, and `outcome` already reports a profit that keeps rising. Unknown: how often a narrow range is refused on thin books, and whether a one-order Take fills as well as the multi-order ones (still untested on mainnet).
- **Verification:** Unit tests for `regionOf` and `pickTrade` on the ETH fixture, full check, browser at desktop and phone width. Local only until jango says push.
- **Resource budget:** One pass over `orders.ts`, `DistributionChart.tsx`, `globals.css` and the test. Replan if the curve gestures cannot be kept apart from the pick gesture cleanly.

- [x] `regionOf`, `pickTrade` and tests
- [x] Chart: the pick gesture, the region drawn, the panel's switch
- [x] Checks and a browser pass (desktop: click above, click below, dragged range, reset, back to a curve; phone width with a mouse, not touch)
Reworked the same day on jango's word ("best option is a natural engagement pattern"): no switch. The curve is shaped from its dots and its line; a click anywhere else picks one option past that price, a drag anywhere else picks the range. Whichever was done last replaces the other. Found on the way: the floating time bar's rows ran the chart's full width and swallowed presses on the curve's peak beneath them (live too); only its controls take presses now.
Reworked again the same day on jango's word: a click is one narrow column, not an open-ended range. The region stands up to the curve with a handle on each side (drag to widen, snapping to strikes) and one on its top. Dragging the top up says the market underprices the region (bet on it), down says it overprices it (bet against it); no trade is proposed until the top is moved.
One column is one option (jango: "i wanted just one"): the call at its lower strike above the price now, the put at its upper strike below it; dragged down, the opposite option at that strike. Two or more columns stay a range.
Dragging a region's top now moves the whole curve (jango: "the full curve should move alongside my drag, but the bet should only pertain to the selected region"): the region scales up or down and the rest gives way in proportion so the chances still add to one. The hint states the person's chance for the region against the market's. The orders are unchanged.
Streamlined on jango's word ("remove the exception"): one option is only ever a region that runs to an end of the chart; a column is a range like any other. A bet that cannot profit is refused as such, not as a missing price.
Click ruling (jango): a click selects from the clicked column out to the chart's end away from the price now, which is one option; the person narrows it from there.
With a region picked, the curve's own dots are hidden and cannot be grabbed (jango); only the region's top and sides move. Reset brings the curve's dots back. The curve's shoulders, not its peak, absorb a region's change so the top no longer flattens.
Curve and selection separated (jango: "when i grow/shrink the selected area under the curve, the curve changes on me"): raised and lowered stretches are stored on the curve (domain `lifted`, `liftedCurve`), the selection only chooses what is bet on, and the direction of the bet comes from the curve against the market inside the selection. Whole-curve and regional trades now come from the same curve.
Cleanup and ten trader journeys walked in the browser (2026-12-09), eight with a mouse at 1440 wide and the rest with real touch events at 390 wide. Fixed from them: no "Average by your curve" before the person has a view; the rest of the curve gives way in proportion; the page no longer scrolls under a finger dragging a selection handle. Open: "it will not get past X" buys an in-the-money option whose break-even is far from X; a calm (narrower) curve is refused as "too close to the market"; two separate regions cannot be selected at once.
Rulings 2026-12-09 (jango agreed to the three open journey items): a bet against a region that runs to an end is a payoff level everywhere else (was the opposite option); the losing refusal says "By your curve this loses on average after fees."; the selection holds up to two regions (`withRegion`: a new one replaces any it overlaps, the last two stand), and regions that each run to an end are one bought option each with the amount split. Stacked screens get a jump to the trade and bigger handle dots; a finger gets a wider reach on handles.
Later the same day (jango): a picked region is raised by NUDGE on the curve so the bet on it shows; each region's top carries a bar whose length sets how far the rise fades and whose lean tilts the rise across the region; a raised stretch no longer takes chance from another raised stretch; a region's top dot follows the pointer. Fifteen journeys walked (thirteen mouse, two touch). Open: a narrow "won't fall below X" bet pays about $1 on $100 at the market's 80%; the amount box, Take/Rest switch and placing an order were not exercised.
Ruling 2026-12-09 (jango: "build the first version"): every region handle changes the orders. A region's bet pays in proportion to how far each part of it was raised (`Stake` rise and tilt in `pickTrade`): the top sets for or against and, with two regions, the split of the amount; turning the bar leans the payoff toward one end; the bar's length control is removed. A level region that runs to an end is still one bought option. Also added: columns that are costly to enter are hatched (`entryCosts`).
Rulings 2026-12-09, later (jango): a region does not move the rest of the curve ("this is so ugly"), nothing outside it is raised, and the rise steps at the region's edge with no easing. The drawn line is unscaled; the numbers come from the same line scaled back to a whole. Fifteen journeys rerun: a press takes the nearest dot, a region's rise and lean follow it when resized, a region opened to the whole chart falls back to the whole curve.
Codex review before push (2026-12-09, gpt-6.1-sol, four passes). Fixed: `movedAt` in `ranges.ts` is the one rule the drawn line and the orders read (a lean only adds toward the end it points to; under `LEVEL` it is level); a replaced region takes its lift with it, and a changed position or a whole-curve edit clears them; the bet's direction comes from what the curve says, not the rise's sign; a range reaching an outermost strike is open there; `entryCosts` splits the column holding the price; an outright that cannot profit, a non-finite size and an amount over 1e9 are refused; Share only for a drawn curve with no region; a second finger pinches before it picks.
Copy 2026-12-10 (jango): the first click raises a region by 10% (`NUDGE`), not 25%. "Average by your curve" reads "Average if your odds are right", and the losing refusal "Even if your odds are right, this loses on average after fees.", so raising a top that leaves the orders unchanged is seen to move the odds and the average.
Removed 2026-12-10 (jango: "i dont understand what it is"): the "Costly to enter" hatching and `entryCosts`.

## Remember the last date (2026-12-09)
- [x] `src/proxy.ts` saves an explicit `expiry=YYYYMMDD` in a cookie; `src/app/page.tsx` starts there when the address names no date. A date that has since settled falls back to the usual default.

## Pinned charts (2026-12-09)
- [x] `src/domain/pins.ts` owns the cookie's format ("ASSET-YYYYMMDD" joined by dots, in the person's order), drops settled dates, toggles and moves.
- [x] Every gallery card has Pin / Unpin; the cover shows a Pinned section above the date heading, omitted when empty.
- [x] Pinned cards reorder by arrows (any device) and by drag (desktop).
- [x] The server draws only pins Derive still lists with a curve that fits; a settled date leaves the cookie at the next change.

## Compare assets at a glance (2026-12-09)
- [x] Cover cards can share an axis of percent move from the price now (`Axis: dollars / percent` beside the time options, saved per browser). `moveFrame` in `src/domain/ranges.ts` owns the span.
- [x] Every card states the market's odds of a 20% fall and a 20% rise (`chanceOfMove`).
- [x] Two or more pinned charts can be overlaid on one percent axis with one height scale, so areas compare.
- [x] Percent is the default axis (jango: "why not always default to percent?"). The span is no longer a fixed 50%: `moveSpan` takes the middle card's reach for a gallery and the widest for the overlay, so near dates are not spikes and far ones are not cut off.
- [x] The Axis switch is gone: every chart reads in percent only (jango, 2026-12-09: "always do percent and only percent").
- [x] Overlay: each curve offers "Trade as X" for every other pin on the same date. It opens that chart with X's curve, moved onto its prices by `reshape`, as the person's view (`?v=`), so the existing panel prepares the trade. Live only, same date only.

## A market as one sentence (2026-12-10)
- [x] `src/domain/claims.ts` owns the sentence: the market's 90% span and even-odds price read by the chart's own rule (`priceWithAbove`), or a shared view's biggest difference from the market at a strike.
- [x] It leads the market's share card (`/api/og`) and is the link's `og:title` and description. The browser tab title keeps the question.
- [x] Candles: price labels moved to a right-hand gutter, hour labels spaced wider, "Even odds" (the pale line across each body) added to the legend.

## Switch an order off to see its effect (2026-12-10, kmac88's ask)
- [x] Clicking an order row in the trade panel strikes it out and draws the trade without it as a dashed line, with its max loss and profit. A look only: every prepared order is still sent, so no order can be dropped into a bare sale.
