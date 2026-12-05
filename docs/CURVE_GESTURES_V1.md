# Curve gestures, first version (kept: the brush that replaced them on 2026-12-05 was rejected the same day)

The code is kept whole at the git tag `curve-gestures-v1`. To go back: `git checkout curve-gestures-v1 -- src test`.

## What it was

The person's view was one smooth curve: a four-term metalog fitted to the logarithm of price, held as four numbers
(`Coefficients`). It started as the market's own fitted curve, and every gesture changed those four numbers.

| Gesture | What it did | Function in `src/domain/ranges.ts` |
|---|---|---|
| Drag the middle sideways | Moved the whole curve along the price axis | `reshape(fit, times, 1)` |
| Drag the middle up or down | Narrower and taller, or wider and flatter | `reshape(fit, 1, spread)` |
| Drag an outer fifth sideways | Pulled that tail alone; median and far tail held still | `lean` |
| Lift or press an outer fifth | Drew the centre toward that side, or sent it back | `tilt` |
| Shift and drag, or a two-finger pinch one above the other | Sharpened or flattened the middle; median and the 10% and 90% prices held | `peak` |
| Two-finger pinch side by side, trackpad pinch | Narrower or wider | `reshape` |
| Arrow keys | Moved the curve, or changed its spread | `reshape` |

The view's share per range came from `movedShareAtOrAbove`: one monotone map of the market's own distribution, so an
untouched view agreed with the market exactly and the book's noise never read as a disagreement.

## What worked

- One drag did the common thing ("I think it ends higher") in one motion.
- On a phone, hold for 180 ms and then draw: a swipe still scrolled the page. A tester called it "surprisingly good".
- Limits that stop like a wall (a third as wide to four times as wide; a fifth as tall to five times) kept the curve on the chart.
- Measuring a drag from the point it becomes one, so the curve starts from rest and does not hop.
- Holding the market still under the hand while it draws, so a tick does not rescale the chart mid-gesture.

## Why it was replaced

Four numbers cannot say two peaks, a shelf or a dip. Shaping the profit chart needs a view that can follow any payoff
the strikes allow, so the view became one number per strike range (see `DESIGN.md`).

## Worth keeping in mind

- Whole-shape moves are still what most people want first. The new view keeps them on the arrow keys and the pinch
  (`remap`); a one-finger whole-shape drag could come back as a second mode if the brush alone feels slow.
- The validity search in `peak` (go as far as is valid, then hold) is the pattern for any gesture with a hard limit.
