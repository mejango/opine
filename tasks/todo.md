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
