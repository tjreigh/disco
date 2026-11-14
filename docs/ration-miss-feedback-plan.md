# Ration: explain why entropy rose

**Status: commit 1 landed (`f56a9ba`). Commit 2 (segmented bar) implemented in the working tree,
uncommitted (the user handles commits).** Scope: Ration solo only.

Where it lives: `BonusStep.miss` / `'imbalance'` in `src/game/events.ts`; `rationWindowDiscs` in
`state.ts` and `engine.ts` (`windowDiscsOnBoard`, `cellOfDisc`); `rationWindowCells` in `save.ts`;
popup and `DiscFlash` in `local-board-session.ts`, `animation-queue.ts`, `renderer.ts`.

## Problem
A missed checkpoint adds entropy, but nothing on screen says why. The cause is the sum of
breaks over the last 12 drops falling outside the band; no single disc is "the offender".

## Split into two commits (user's decision)
1. **This plan — additions only:** a miss popup, and a board flash on a low miss.
2. **Later, separate — replaces the HUD bar:** the BALANCE fill becomes 12 per-drop segments
   (data already exists in `rationBreakHistory`), with the largest segments pulsing on a high miss.

## Commit 1 design

### Miss popup
- New bonus kind `'imbalance'` (a `BonusStep` paying 0), emitted at a missed checkpoint, so it
  needs no frame (steps/frames invariant applies to non-Bonus steps only).
- `BonusStep` gains an optional `miss?: { total, min, max, direction: 'low' | 'high', entropyGain }`.
- `local-board-session.ts` maps it to a popup: `TOO FEW` / `TOO MANY`, then `total / min–max · +N ENTROPY`.
- Kept off the multiplayer wire: `WIRE_BONUS_KINDS` stays `['level', 'board-clear']`.

### Low-miss board flash
- New state `rationWindowDiscs`: the id of the disc dropped on each ledger entry, parallel to
  `rationBreakHistory` and trimmed with it. An entry is `null` once that disc is gone.
- At a low miss the step carries the ids still on the board; the presentation pulses those discs.
- **Disc ids are not saved** (`deserializeDisc` mints fresh ones), so a save stores each window
  disc as its `[row, col]` cell, or `null`, and load maps the cells back to the new ids.
- Save format: optional field, so old saves load with an empty list and simply get no flash.
  No `rulesVersion` bump, because nothing about future disc sequences or outcomes changes.

## Verification
- Engine: miss direction and numbers on the step for both directions; no step on a pass.
- Window discs: a dropped disc that is cleared becomes `null`; entries trim with the window.
- Save round trip: export mid-window, load into a fresh engine, identical next turns, and the
  restored window discs resolve to the same cells.
- Browser: both popups and the flash at 390px and 1280px.

## Verified
- `ration.test.ts` (new "Ration miss explanation" block): low and high miss numbers, no step on a
  pass, window ids trail the ledger, save maps cells back onto fresh ids, mismatched save rejected.
- `local-board-session.test.ts`: the first Ration check surfaces the popup text and, for a low miss,
  the flash ids. `animation-queue.test.ts`: the flash's two pulses and expiry.
- `npm run typecheck`, `npx vitest run` (all pass), `npm --prefix api run typecheck` and `npm --prefix api test`.
- Browser, 1000px wide, seeded Ration run: after drop 24 the popup read
  `TOO FEW BREAKS · 7 / 12–19 · +1 ENTROPY` and the surviving window discs were ringed. NOT yet
  checked: a high miss in the browser, 390px width, a reloaded save mid-window.

## Open
- Existing e2e failures unrelated to this work: `home.spec.ts` and `pwa.spec.ts` still expect 4
  mode cards (Ration made it 5).

## Commit 2: segmented bar (implemented)

### The bug it also fixes (reproduced with the real `rationForecast`)
The bar's colour and readout judge only `locked`, the newest drops that are still in the window at
the next check. Right after a check, 6 drops are locked and 6 roll off. A window of
`[1,0,1,1,0,1,3,4,3,3,2,3]` (22 breaks, a high miss against 12-19) shows `18 + 4 / 12-19`: 18 is
inside the band, so the bar went green straight after a miss. The fix is a held miss (below), not
the segments themselves.

### Design (chosen by the user)
- Each drop is a segment as wide as its breaks, so the band still reads against total breaks. Drops
  that broke nothing have no width. Locked drops come first, then the hatched leaving drops.
- `GameState.rationLastCheck` (`{ result: 'balanced' | 'low' | 'high', total }`) holds what the last
  check decided until the next one. Saved as optional `rationLastCheck`; old saves load as null.
- While the last check was a miss the fill is red, the card border is red, and the label reads
  `LAST CHECK · TOO MANY` / `TOO FEW` (the label is hidden at 420px and below by the existing rule;
  the red fill and the spoken summary still carry it). The marker keeps the status colour of the
  locked part on purpose: it is the current standing, not the last result.
- After a too-many miss the largest segments flash white for about 1.5s, and the card-wide red glow
  (which fires on every other entropy rise) is skipped so it cannot drown the flash. A too-few miss
  keeps the card glow and pulses no segment (its board rings are commit 1).
- The readout number is rose while a miss is held; the status colour would otherwise show it green.
- `RationForecast.leavingDrops` says how many of the oldest ledger entries roll off.

### Known timing quirk (existing, not introduced here)
The HUD reads engine state, which is already final when the drop is accepted, so the bar's red tint
and the segment pulse appear at the drop, about a second before the popup and board rings reach the
check step in the animation.

### Verified
- `game-hud.test.ts`: segments per group, held-miss tint on the exact 22-break window above, label
  and spoken summary, pulse on the largest segments only on a high miss and only when entropy rises.
- `ration.test.ts`: last-check values for low, high, balanced and between checks, save round trip,
  malformed save rejected, restart clears it, forecast drop split.
- Browser, seeded run, after the first check at 1000px and 390px: red segmented bar, held after the
  next drop.
- Follow-up fix after the user saw the pulse "do the whole card": the first version of the segment
  pulse was invisible (the segments have no fill of their own, so a brightness filter did nothing),
  and only the existing card glow showed. Now checked frame by frame with the real HUD and CSS in a
  browser (the 4-break drop flashes, the card glow is skipped, the readout is rose). A unit test
  could not have caught the invisible filter; only the rendered frames did.
