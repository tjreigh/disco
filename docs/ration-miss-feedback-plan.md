# Ration: explain why entropy rose

**Status: commit 1 implemented in the working tree, uncommitted (the user handles commits).
Commit 2 (segmented bar) not started.** Scope: Ration solo only.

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
- Reported by the user, not yet reproduced: after an entropy miss the BALANCE bar's overlay still
  looks healthy. Look at it before or during commit 2; do not assume the segmented bar fixes it.
- Existing e2e failures unrelated to this work: `home.spec.ts` and `pwa.spec.ts` still expect 4
  mode cards (Ration made it 5).
