// @vitest-environment happy-dom

import { beforeEach, describe, expect, test, vi } from 'vitest';
import { GameHud } from '../../ui/game-hud.js';
import { GamePhase } from '../../game/state.js';
import { DiscKind } from '../../game/model.js';

const disc = (value: number, kind = DiscKind.Numbered) => ({ id: value, value, kind });

describe('GameHud', () => {
  beforeEach(() => document.body.replaceChildren());

  test('falls back to body and renders score, turns, level, queue, and hint', () => {
    const hud = new GameHud();
    expect(hud.root.hidden).toBe(true);

    hud.render({
      phase: GamePhase.WaitingForDrop, score: 12345, highScore: 15000, bestRecord: 4,
      currentDisc: disc(3, DiscKind.Numbered), nextDisc: disc(4, DiscKind.DoubleCracked),
      level: 2, initialTurnsPerLevel: 30, turnsPerLevel: 20, turnsRemaining: 17, hasGravity: false,
    });

    expect(hud.root.parentElement).toBe(document.body);
    expect(hud.root.querySelector('.game-hud__top')).toBeTruthy();
    expect(hud.root.querySelector('.game-hud__bottom')).toBeTruthy();
    expect(hud.root.textContent).toContain('12,345');
    expect(hud.root.querySelector('.game-hud__records')?.textContent)
      .toBe('High 15,000 · Best chain 4 waves');
    expect(hud.root.textContent).toContain('Level 2');
    expect(hud.root.textContent).toContain('Turn 17 / 20');
    expect(hud.root.querySelectorAll('.game-hud__pip--remaining')).toHaveLength(17);
    expect(hud.root.querySelectorAll('.game-hud__pip')).toHaveLength(30);
    expect(hud.root.querySelectorAll('.game-hud__pip--placeholder')).toHaveLength(10);
    expect(hud.root.querySelector('[data-value="3"]')).toBeTruthy();
    expect(hud.root.querySelector('[data-kind="double-cracked"]')).toBeTruthy();
    expect(hud.root.querySelector('.game-hud__disc-slot--current [data-value="3"]')).toBeTruthy();
    expect(hud.root.querySelector('.game-hud__disc-slot--next [data-kind="double-cracked"]')).toBeTruthy();
    expect(hud.root.querySelector('[data-kind="double-cracked"]')!.textContent).toBe('');
    expect(hud.root.querySelector('[data-kind="double-cracked"]')!.querySelectorAll('.game-hud__disc-crack')).toHaveLength(2);
    const controls = Array.from(hud.root.querySelectorAll('.game-hud__hint-action'));
    expect(controls.map((control) => control.getAttribute('aria-label'))).toEqual([
      '← →: Move', '↓ / Click: Drop', 'R: New game',
    ]);
  });

  test('renders cracked queue discs with board-style crack marks', () => {
    const hud = new GameHud();
    hud.render({
      phase: GamePhase.WaitingForDrop, score: 0,
      currentDisc: disc(3, DiscKind.SingleCracked), nextDisc: disc(4, DiscKind.DoubleCracked),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30, hasGravity: false,
    });

    const singleCracked = hud.root.querySelector('[data-kind="single-cracked"]')!;
    const doubleCracked = hud.root.querySelector('[data-kind="double-cracked"]')!;
    expect(singleCracked.textContent).toBe('');
    expect(singleCracked.querySelectorAll('.game-hud__disc-crack')).toHaveLength(1);
    expect(doubleCracked.textContent).toBe('');
    expect(doubleCracked.querySelectorAll('.game-hud__disc-crack')).toHaveLength(2);
  });

  test('renders opt-in advanced run stats in the bottom HUD and hides them when omitted', () => {
    const hud = new GameHud();
    const state = {
      phase: GamePhase.WaitingForDrop, score: 0,
      currentDisc: disc(3), nextDisc: disc(4),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30,
      hasGravity: false,
    };

    hud.render({
      ...state,
      advancedStats: { playTimeMs: 3_723_900, discsDropped: 1234, discsBroken: 56 },
    });
    const advanced = hud.root.querySelector<HTMLElement>('.game-hud__advanced')!;
    const timer = advanced.querySelector<HTMLTimeElement>('[data-advanced-stat="time"]')!;
    expect(advanced.closest('.game-hud__bottom')).not.toBeNull();
    expect(advanced.hidden).toBe(false);
    expect(hud.root.dataset.advancedHud).toBe('true');
    expect(timer.textContent).toBe('1:02:03');
    expect(timer.dateTime).toBe('PT3723S');
    expect(timer.getAttribute('aria-label'))
      .toBe('Active play time 1 hour 2 minutes 3 seconds');
    expect(advanced.querySelector('[data-advanced-stat="drops"]')?.textContent).toBe('1,234');
    expect(advanced.querySelector('[data-advanced-stat="broken"]')?.textContent).toBe('56');

    hud.render(state);
    expect(advanced.hidden).toBe(true);
    expect(hud.root.dataset.advancedHud).toBe('false');
    expect(timer.textContent).toBe('');
  });

  test('can omit the solo restart shortcut for multiplayer sessions', () => {
    const hud = new GameHud();
    hud.render({
      phase: GamePhase.WaitingForDrop, score: 0,
      currentDisc: disc(3), nextDisc: disc(4),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30,
      hasGravity: false, hasRestart: false,
    });

    expect(Array.from(hud.root.querySelectorAll('.game-hud__hint-action'))
      .map(control => control.getAttribute('aria-label'))).toEqual([
        '← →: Move', '↓ / Click: Drop',
      ]);
  });

  test('shows Paradox records and instability, and marks its critical tier', () => {
    const hud = new GameHud();
    const base = {
      phase: GamePhase.WaitingForDrop, score: 0, highScore: 900, bestRecord: 1,
      currentDisc: disc(3), nextDisc: disc(4),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30,
      hasGravity: false, hasRewind: true, criticalInstability: 5, turnCost: 2,
    };
    hud.render({ ...base, instability: 4 });
    const indicator = hud.root.querySelector<HTMLElement>('.game-hud__instability')!;
    expect(hud.root.dataset.rewindMode).toBe('true');
    expect(hud.root.querySelector('.game-hud__records')?.textContent)
      .toBe('High 900 · Best chain 1 wave');
    expect(indicator.querySelector('.game-hud__instability-value')?.textContent)
      .toBe('INSTABILITY 4');
    expect(indicator.querySelector('.game-hud__pressure')?.textContent)
      .toBe('PRESSURE ×2');
    expect(indicator.dataset.turnCost).toBe('2');
    expect(indicator.classList).toContain('game-hud__instability--pressured');
    expect(indicator.classList).not.toContain('game-hud__instability--critical');
    expect(hud.root.querySelector('.game-hud__hint')?.classList).toContain('game-hud__hint--controls');
    expect(Array.from(hud.root.querySelectorAll('.game-hud__hint-action'))
      .map((control) => control.getAttribute('aria-label'))).toContain('Z: Rewind');

    hud.render({ ...base, instability: 5 });
    expect(indicator.classList).toContain('game-hud__instability--critical');
  });

  test('marks rewind inspection so the ordinary bottom HUD can be replaced by the tray', () => {
    const hud = new GameHud();
    hud.render({
      phase: GamePhase.WaitingForDrop, score: 0,
      currentDisc: disc(3), nextDisc: disc(4),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 29,
      hasGravity: false, hasRewind: true, isRewindPreview: true,
    });
    expect(hud.root.dataset.rewindPreview).toBe('true');
  });

  test('renders the Ration balance and entropy meters and hides them otherwise', () => {
    const hud = new GameHud();
    const base = {
      phase: GamePhase.WaitingForDrop, score: 0,
      currentDisc: disc(3), nextDisc: disc(4),
      level: 2, initialTurnsPerLevel: 30, turnsPerLevel: 29, turnsRemaining: 10,
      hasGravity: false,
    };
    // A full 29-drop window, band 23-27, 3 drops to the next check.
    const ration = {
      locked: 17, leaving: 6,
      lockedDrops: [5, 0, 4, 3, 5], leavingDrops: [2, 0, 4], lastCheck: null,
      minBreaks: 23, maxBreaks: 27, needMin: 6, needMax: 10,
      windowDrops: 29, windowProgress: 29, warmupLeft: 0, dropsUntilCheck: 3, doomed: false,
      laneHints: true,
      streak: 0,
      laneResult: null,
      entropy: 1, entropyThreshold: 4,
      entropyRecoveryPerLevel: 1, entropyMissBase: 1, maxEntropyGainPerLevel: 3,
    };
    hud.render({ ...base, ration });

    const rationEl = hud.root.querySelector<HTMLElement>('.game-hud__ration')!;
    const line = (): string | null | undefined =>
      rationEl.querySelector('[data-ui-ref="ration-checkpoint"]')?.textContent;
    expect(rationEl.hidden).toBe(false);
    expect(rationEl.dataset.status).toBe('under');
    expect(rationEl.querySelector('[data-ui-ref="ration-readout"]')?.textContent).toBe('17 + 6 / 23–27');
    expect(line()).toBe('CHECK IN 3 · NEED 6–10 · ENTROPY HOLDS');
    expect(rationEl.querySelector('[data-ui-ref="entropy-value"]')?.textContent).toBe('1/4');
    expect(rationEl.querySelector('.game-hud__ration-label')?.textContent).toBe('BALANCE · 29');
    expect(rationEl.querySelectorAll('.game-hud__entropy-pip')).toHaveLength(4);
    expect(rationEl.querySelectorAll('.game-hud__entropy-pip--filled')).toHaveLength(1);
    expect(rationEl.getAttribute('aria-label')).toContain('target 23 to 27');
    expect(rationEl.getAttribute('aria-label')).toContain('17 breaks stay and 6 roll off');
    expect(rationEl.getAttribute('aria-label')).toContain('must break 6 to 10 discs');
    expect(rationEl.getAttribute('aria-label')).toContain('Entropy 1 of 4');
    expect(rationEl.getAttribute('aria-label'))
      .toContain('A balanced checkpoint recovers 1; a missed checkpoint adds 1 to 3 entropy.');
    expect(rationEl.classList.contains('game-hud__ration--imbalanced')).toBe(false);

    // The track is scaled to max + headroom (ceil(27 * 1.25) = 34), so the
    // band is visible, and splits the window into locked and leaving parts.
    const style = (ref: string): CSSStyleDeclaration =>
      rationEl.querySelector<HTMLElement>(`[data-ui-ref="${ref}"]`)!.style;
    expect(parseFloat(style('ration-band').left)).toBeCloseTo((23 / 34) * 100, 3);
    expect(parseFloat(style('ration-band').width)).toBeCloseTo((4 / 34) * 100, 3);
    expect(parseFloat(style('ration-locked').width)).toBeCloseTo((17 / 34) * 100, 3);
    expect(parseFloat(style('ration-leaving').left)).toBeCloseTo((17 / 34) * 100, 3);
    expect(parseFloat(style('ration-leaving').width)).toBeCloseTo((6 / 34) * 100, 3);
    expect(parseFloat(style('ration-marker').left)).toBeCloseTo((17 / 34) * 100, 3);
    expect(rationEl.querySelector<HTMLElement>('[data-ui-ref="ration-overflow"]')!.hidden).toBe(true);

    // With nothing rolling off, the readout drops the "+ 0".
    hud.render({ ...base, ration: { ...ration, leaving: 0 } });
    expect(rationEl.querySelector('[data-ui-ref="ration-readout"]')?.textContent).toBe('17 / 23–27');
    hud.render({ ...base, ration });

    // A window that is still filling: slate, nothing judged yet.
    hud.render({
      ...base,
      ration: { ...ration, locked: 4, leaving: 0, windowProgress: 4, dropsUntilCheck: 8, needMin: 19, needMax: 23 },
    });
    expect(rationEl.dataset.status).toBe('building');
    expect(line()).toBe('BUILD 4/29 · NO CHECK YET');
    expect(rationEl.getAttribute('aria-label')).toContain('Building the 29-drop balance window');

    // Opening warm-up: drops are not recorded yet, so say so instead of showing a stuck 0/29.
    hud.render({
      ...base,
      ration: { ...ration, locked: 0, leaving: 0, windowProgress: 0, warmupLeft: 7, dropsUntilCheck: 36, needMin: 23, needMax: 27 },
    });
    expect(rationEl.dataset.status).toBe('building');
    expect(line()).toBe('WARM-UP · 7 MORE NOT COUNTED');
    expect(rationEl.getAttribute('aria-label')).toContain('Warm-up: the next 7 drops are not counted');

    // Colour follows the locked breaks against the band.
    hud.render({ ...base, ration: { ...ration, locked: 25 } });
    expect(rationEl.dataset.status).toBe('balanced');
    hud.render({ ...base, ration: { ...ration, locked: 30, needMin: 0, needMax: -3, doomed: true } });
    expect(rationEl.dataset.status).toBe('over');
    expect(line()).toBe('CHECK IN 3 · WILL MISS');

    // Locked breaks beyond the scale pin the marker and show the overflow tick.
    hud.render({ ...base, ration: { ...ration, locked: 40, leaving: 0, needMin: 0, needMax: -13, doomed: true } });
    expect(parseFloat(style('ration-marker').left)).toBe(100);
    expect(rationEl.querySelector<HTMLElement>('[data-ui-ref="ration-overflow"]')!.hidden).toBe(false);

    // The checking drop: required breaks plus what the cursor lane would do.
    const check = { ...ration, dropsUntilCheck: 1, needMin: 0 };
    hud.render({ ...base, ration: { ...check, needMin: 2, laneResult: { kind: 'pass', entropyDelta: -1, endsRun: false, points: 750 } } });
    expect(line()).toBe('CHECK NEXT DROP · BREAK 2–10 · ✓ −1 +750');
    expect(rationEl.getAttribute('aria-label')).toContain('passes and recovers 1 entropy');
    hud.render({ ...base, ration: { ...check, laneResult: { kind: 'pass', entropyDelta: 0, endsRun: false, points: 1_500 } } });
    expect(line()).toBe('CHECK NEXT DROP · BREAK 0–10 · ✓ HOLDS +1,500');
    hud.render({ ...base, ration: { ...check, laneResult: { kind: 'miss-high', entropyDelta: 1, endsRun: false, points: 0 } } });
    expect(line()).toBe('CHECK NEXT DROP · BREAK 0–10 · ✗ +1');
    hud.render({ ...base, ration: { ...check, laneResult: { kind: 'miss-low', entropyDelta: 1, endsRun: true, points: 0 } } });
    expect(line()).toBe('CHECK NEXT DROP · BREAK 0–10 · ✗ ENDS RUN');
    expect(rationEl.getAttribute('aria-label')).toContain('misses and ends the run');
    hud.render({ ...base, ration: { ...check } });
    expect(line()).toBe('CHECK NEXT DROP · BREAK 0–10');
    // Even a still-filling window gets the check line once the next drop is the check.
    hud.render({ ...base, ration: { ...check, windowProgress: 28 } });
    expect(line()).toBe('CHECK NEXT DROP · BREAK 0–10');
    hud.render({ ...base, ration: { ...check, doomed: true, needMax: -2 } });
    expect(line()).toBe('CHECK NEXT DROP · WILL MISS');

    // Entropy rising between frames marks a missed level judgment.
    hud.render({ ...base, ration: { ...ration, entropy: 2 } });
    expect(rationEl.classList).toContain('game-hud__ration--imbalanced');
    // Entropy falling marks a balanced level judgment.
    hud.render({ ...base, ration: { ...ration, entropy: 1 } });
    expect(rationEl.classList).toContain('game-hud__ration--recovered');
    expect(rationEl.classList).not.toContain('game-hud__ration--imbalanced');

    // The streak shows on the entropy label and in the spoken summary.
    const entropyLabel = (): string | null | undefined =>
      rationEl.querySelector('[data-ui-ref="entropy-label"]')?.textContent;
    expect(entropyLabel()).toBe('ENTROPY');
    hud.render({ ...base, ration: { ...ration, streak: 3 } });
    expect(entropyLabel()).toBe('ENTROPY · STREAK 3');
    expect(rationEl.getAttribute('aria-label')).toContain('Balanced streak 3.');
    hud.render({ ...base, ration });
    expect(entropyLabel()).toBe('ENTROPY');

    // Hints on shows the lane-marker explanations; off drops them along with the cursor-lane result.
    const hints = (): (string | null)[] => Array.from(hud.root.querySelectorAll('.game-hud__hint-action'))
      .map(control => control.getAttribute('aria-label'));
    hud.render({ ...base, ration: { ...ration, dropsUntilCheck: 1, laneResult: { kind: 'pass', entropyDelta: -1, endsRun: false, points: 750 } } });
    expect(hints()).toContain('#: Lane breaks');
    expect(line()).toContain('✓ −1 +750');
    hud.render({ ...base, ration: { ...ration, dropsUntilCheck: 1, laneHints: false, laneResult: null } });
    expect(hints()).toContain('X: Purge lane');
    expect(hints()).not.toContain('#: Lane breaks');
    expect(hints().join()).not.toContain('▼ ▲');
    expect(line()).toBe('CHECK NEXT DROP · BREAK 6–10');

    hud.render({ ...base });
    expect(rationEl.hidden).toBe(true);
    expect(rationEl.dataset.status).toBeUndefined();
    expect(rationEl.classList.contains('game-hud__ration--recovered')).toBe(false);
  });

  test('keeps unchanged turn and queue DOM stable across animation frames', () => {
    const hud = new GameHud();
    const state = {
      phase: GamePhase.WaitingForDrop, score: 10,
      currentDisc: disc(2), nextDisc: disc(5),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 28,
      hasGravity: false,
    };
    hud.render(state);
    const pips = hud.root.querySelector('.game-hud__pips')!;
    const firstPip = pips.firstElementChild;
    const currentDisc = hud.root.querySelector('.game-hud__disc-slot .game-hud__disc');

    hud.render({ ...state, score: 11 });

    expect(hud.root.querySelector('.game-hud__pips')).toBe(pips);
    expect(pips.firstElementChild).toBe(firstPip);
    expect(hud.root.querySelector('.game-hud__disc-slot .game-hud__disc')).toBe(currentDisc);
  });

  test('shows Gravity records alongside aiming status and hides in Menu', () => {
    const hud = new GameHud();
    hud.render({
      phase: GamePhase.Aiming, score: 0, highScore: 4500, bestRecord: 3,
      currentDisc: disc(1), nextDisc: disc(2),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30, hasGravity: true,
      gravityAngle: 90, gravityTurnStartAngle: 90, gravityMaxTiltDelta: 45,
    });
    expect(hud.root.hidden).toBe(false);
    expect(hud.root.querySelector('.game-hud__gravity')).toHaveProperty('hidden', false);
    expect(hud.root.querySelector('.game-hud__records')?.textContent)
      .toBe('High 4,500 · Best chain 3 waves');
    expect(hud.root.textContent).toContain('Gravity right');
    expect(hud.root.querySelector('.game-hud__gravity-dial')).toBeTruthy();
    // Arrow tip should point right (gx≈1, gy≈0) at a 90deg angle.
    const arrow = hud.root.querySelector('.game-hud__gravity-dial line')!;
    expect(Number(arrow.getAttribute('x2'))).toBeGreaterThan(Number(arrow.getAttribute('x1')));
    // Tilt-range arc is drawn while Aiming.
    expect(hud.root.querySelector('.game-hud__gravity-dial path')).toHaveProperty('style.display', '');
    expect(Array.from(hud.root.querySelectorAll('.game-hud__hint-action'))
      .map((control) => control.getAttribute('aria-label'))).toEqual([
      'Q / E: Tilt', '↓ / Enter: Confirm', 'Esc: Cancel',
    ]);
    hud.render({
      phase: GamePhase.Menu, score: 0, currentDisc: disc(1), nextDisc: disc(2),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30, hasGravity: false,
    });
    expect(hud.root.hidden).toBe(true);
  });

  test('hides the tilt-range arc outside Aiming', () => {
    const hud = new GameHud();
    hud.render({
      phase: GamePhase.WaitingForDrop, score: 0, currentDisc: disc(1), nextDisc: disc(2),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30,
      hasGravity: true, gravityAngle: 0,
    });
    expect(hud.root.querySelector('.game-hud__gravity-dial path')).toHaveProperty('style.display', 'none');
  });

  test('touch users are told about the real on-screen tilt buttons, not a keyboard', () => {
    const originalMaxTouchPoints = navigator.maxTouchPoints;
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    try {
      const hud = new GameHud();
      hud.render({
        phase: GamePhase.Aiming, score: 0, currentDisc: disc(1), nextDisc: disc(2),
        level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30,
        hasGravity: true, gravityAngle: 0, gravityTurnStartAngle: 0, gravityMaxTiltDelta: 45,
      });
      expect(hud.root.textContent).toContain('Tap ↺/↻ to tilt, CONFIRM to drop');
      expect(hud.root.textContent).not.toContain('keyboard needed');
    } finally {
      Object.defineProperty(navigator, 'maxTouchPoints', { value: originalMaxTouchPoints, configurable: true });
    }
  });

  test('needsTilt during gravity Aiming: hint attention + "Tilt required" copy, compass ring attention', () => {
    const hud = new GameHud();
    const base = {
      phase: GamePhase.Aiming, score: 0, currentDisc: disc(1), nextDisc: disc(2),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30,
      hasGravity: true, gravityAngle: 0, gravityTurnStartAngle: 0, gravityMaxTiltDelta: 90,
    };
    hud.render({ ...base, needsTilt: true });

    // The attention ring exists on its own class (never selected by circle order).
    expect(hud.root.querySelector('.game-hud__gravity-attention-ring')).toBeTruthy();
    expect(hud.root.querySelector('.game-hud__gravity')!.classList.contains('game-hud__gravity--attention')).toBe(true);
    const hint = hud.root.querySelector('.game-hud__hint')!;
    expect(hint.classList.contains('game-hud__hint--attention')).toBe(true);
    expect(hint.textContent).toBe('Tilt required — Q/E to tilt, then ↓/Enter');

    // A committable tilt moves the cue to confirmation readiness.
    hud.render({ ...base, gravityAngle: 45, needsTilt: false, canConfirmTilt: true });
    expect(hud.root.querySelector('.game-hud__gravity')!.classList.contains('game-hud__gravity--attention')).toBe(false);
    expect(hint.classList.contains('game-hud__hint--attention')).toBe(false);
    expect(hint.classList.contains('game-hud__hint--ready')).toBe(true);
    expect(hint.textContent).toBe('Rotation set — ↓ / Enter to confirm');

    // Returning to the starting angle restores the owed-tilt state.
    hud.render({ ...base, gravityAngle: 0, needsTilt: true, canConfirmTilt: false });
    expect(hint.classList.contains('game-hud__hint--attention')).toBe(true);
    expect(hint.classList.contains('game-hud__hint--ready')).toBe(false);
    expect(hint.textContent).toBe('Tilt required — Q/E to tilt, then ↓/Enter');
  });

  test('touch keeps its tap copy even while a tilt is owed — the buttons pulse there instead', () => {
    const originalMaxTouchPoints = navigator.maxTouchPoints;
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    try {
      const hud = new GameHud();
      hud.render({
        phase: GamePhase.Aiming, score: 0, currentDisc: disc(1), nextDisc: disc(2),
        level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30,
        hasGravity: true, gravityAngle: 0, gravityTurnStartAngle: 0, gravityMaxTiltDelta: 90,
        needsTilt: true,
      });
      expect(hud.root.textContent).toContain('Tap ↺/↻ to tilt, CONFIRM to drop');
      // The class-based cues still apply on touch.
      expect(hud.root.querySelector('.game-hud__hint')!.classList.contains('game-hud__hint--attention')).toBe(true);
    } finally {
      Object.defineProperty(navigator, 'maxTouchPoints', { value: originalMaxTouchPoints, configurable: true });
    }
  });

  test('touch uses explicit confirmation-ready copy after a committable tilt', () => {
    const originalMaxTouchPoints = navigator.maxTouchPoints;
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    try {
      const hud = new GameHud();
      hud.render({
        phase: GamePhase.Aiming, score: 0, currentDisc: disc(1), nextDisc: disc(2),
        level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30,
        hasGravity: true, gravityAngle: 45, gravityTurnStartAngle: 0, gravityMaxTiltDelta: 90,
        needsTilt: false, canConfirmTilt: true,
      });
      const hint = hud.root.querySelector('.game-hud__hint')!;
      expect(hint.textContent).toBe('Rotation set — tap CONFIRM');
      expect(hint.classList.contains('game-hud__hint--ready')).toBe(true);
    } finally {
      Object.defineProperty(navigator, 'maxTouchPoints', { value: originalMaxTouchPoints, configurable: true });
    }
  });

  test('defensive guard: needsTilt outside a gravity Aiming phase applies no attention', () => {
    const hud = new GameHud();
    hud.render({
      phase: GamePhase.WaitingForDrop, score: 0, currentDisc: disc(1), nextDisc: disc(2),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30,
      hasGravity: false, needsTilt: true,
    });
    expect(hud.root.querySelector('.game-hud__gravity')!.classList.contains('game-hud__gravity--attention')).toBe(false);
    expect(hud.root.querySelector('.game-hud__hint')!.classList.contains('game-hud__hint--attention')).toBe(false);
  });

  test('shows Stack records and explains the last turn total', () => {
    const hud = new GameHud();
    hud.render({
      phase: GamePhase.Animating, score: 810, highScore: 1200, bestRecord: 12,
      currentDisc: disc(3), nextDisc: disc(4),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 29,
      hasGravity: false, isStackMode: true, currentStack: 9,
      lastStackScore: { initial: 3, chains: [{ level: 2, cleared: 2 }], stack: 5, points: 250 },
    });

    expect(hud.root.dataset.stackMode).toBe('true');
    expect(hud.root.querySelector('.game-hud__records')?.textContent)
      .toBe('High 1,200 · Best turn 12 cleared');
    expect(hud.root.querySelector('.game-hud__stack-receipt-total')?.textContent)
      .toBe('Last turn: 5 total cleared · +250');
    expect(hud.root.querySelector('.game-hud__stack-receipt-breakdown')?.textContent)
      .toBe('2 clear waves · 3 + 2');

    hud.render({
      phase: GamePhase.WaitingForDrop, score: 810, highScore: 1200, bestRecord: 4,
      currentDisc: disc(3), nextDisc: disc(4),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 29,
      hasGravity: false,
    });
    expect(hud.root.dataset.stackMode).toBe('false');
    expect(hud.root.querySelector('.game-hud__records')?.textContent)
      .toBe('High 1,200 · Best chain 4 waves');
    expect(hud.root.querySelector<HTMLElement>('.game-hud__stack-receipt')?.hidden).toBe(true);
  });

  test('shows the live combined clear total while a Stack cascade is resolving', () => {
    const hud = new GameHud();
    hud.render({
      phase: GamePhase.Animating, score: 90, highScore: 810, bestRecord: 9,
      currentDisc: disc(3), nextDisc: disc(4),
      level: 1, initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 29,
      hasGravity: false, isStackMode: true, currentStack: 5, stackCascadeActive: true,
      lastStackScore: { initial: 3, chains: [], stack: 3, points: 90 },
    });

    expect(hud.root.querySelector('.game-hud__stack-receipt-total')?.textContent)
      .toBe('This turn: 5 cleared so far');
    expect(hud.root.querySelector('.game-hud__stack-receipt-breakdown')?.textContent)
      .toBe('Clear waves combine into one total');
  });

  test('uses the initial turn budget as the pip spacing scale on later levels', () => {
    const hud = new GameHud();
    hud.render({
      phase: GamePhase.WaitingForDrop, score: 0,
      currentDisc: disc(5), nextDisc: disc(6), level: 1,
      initialTurnsPerLevel: 30, turnsPerLevel: 30, turnsRemaining: 30, hasGravity: false,
    });
    const levelOnePips = hud.root.querySelectorAll('.game-hud__pip');
    expect(levelOnePips).toHaveLength(30);
    expect(hud.root.querySelectorAll('.game-hud__pip--placeholder')).toHaveLength(0);

    hud.render({
      phase: GamePhase.WaitingForDrop, score: 0,
      currentDisc: disc(5), nextDisc: disc(6), level: 3,
      initialTurnsPerLevel: 30, turnsPerLevel: 12, turnsRemaining: 7, hasGravity: false,
    });
    expect(hud.root.querySelectorAll('.game-hud__pip')).toHaveLength(30);
    expect(hud.root.querySelectorAll('.game-hud__pip--remaining')).toHaveLength(7);
    expect(hud.root.querySelectorAll('.game-hud__pip--placeholder')).toHaveLength(18);
    expect(hud.root.querySelector('.game-hud__pips')!.lastElementChild?.classList.contains('game-hud__pip--placeholder')).toBe(true);
  });

  test('places a shorter mode budget in the leftmost slots of the shared pip capacity', () => {
    const hud = new GameHud();
    hud.render({
      phase: GamePhase.WaitingForDrop, score: 0,
      currentDisc: disc(5), nextDisc: disc(6), level: 1,
      initialTurnsPerLevel: 22, turnsPerLevel: 22, turnsRemaining: 13,
      turnPipCapacity: 30, hasGravity: false, isStackMode: true,
    });

    const pips = hud.root.querySelector<HTMLElement>('.game-hud__pips')!;
    expect(pips.style.gridTemplateColumns).toBe('repeat(30, minmax(0, 1fr))');
    expect(pips.children).toHaveLength(22);
    expect(hud.root.querySelectorAll('.game-hud__pip--remaining')).toHaveLength(13);
    expect(hud.root.querySelectorAll('.game-hud__pip--placeholder')).toHaveLength(0);
  });

  describe('Ration per-drop segments and the held miss', () => {
    const base = {
      phase: GamePhase.WaitingForDrop, score: 0,
      currentDisc: disc(3), nextDisc: disc(4),
      level: 1, initialTurnsPerLevel: 15, turnsPerLevel: 15, turnsRemaining: 10,
      hasGravity: false,
    };
    // The window that just missed high: 22 breaks against 12-19, six drops to the next check.
    const ration = {
      locked: 18, leaving: 4,
      lockedDrops: [3, 4, 3, 3, 2, 3], leavingDrops: [1, 0, 1, 1, 0, 1],
      lastCheck: null as { result: 'balanced' | 'low' | 'high'; total: number } | null,
      minBreaks: 12, maxBreaks: 19, needMin: 0, needMax: 1,
      windowDrops: 12, windowProgress: 12, warmupLeft: 0, dropsUntilCheck: 6, doomed: false,
      laneHints: true, streak: 0, laneResult: null,
      entropy: 0, entropyThreshold: 6,
      entropyRecoveryPerLevel: 2, entropyMissBase: 1, maxEntropyGainPerLevel: 1,
    };
    const segments = (hud: GameHud, ref: string): number[] =>
      Array.from(hud.root.querySelectorAll<HTMLElement>(`[data-ui-ref="${ref}"] .game-hud__ration-segment`))
        .map(segment => Number(segment.dataset.breaks));

    test('draws one segment per drop that broke something, oldest first, in each group', () => {
      const hud = new GameHud();
      hud.render({ ...base, ration });

      expect(segments(hud, 'ration-locked')).toEqual([3, 4, 3, 3, 2, 3]);
      expect(segments(hud, 'ration-leaving')).toEqual([1, 1, 1, 1]);
      const widest = hud.root.querySelector<HTMLElement>('[data-breaks="4"]')!;
      expect(widest.style.flexGrow).toBe('4');
    });

    test('a held miss turns the bar red even when the locked part sits inside the band', () => {
      const hud = new GameHud();
      const card = hud.root.querySelector<HTMLElement>('.game-hud__ration')!;
      hud.render({ ...base, ration });
      // Without the held miss the locked 18 is inside 12-19, so the bar reads as balanced.
      expect(card.dataset.status).toBe('balanced');
      expect(card.dataset.lastCheck).toBeUndefined();

      hud.render({ ...base, ration: { ...ration, lastCheck: { result: 'high', total: 22 } } });

      expect(card.dataset.lastCheck).toBe('high');
      expect(card.querySelector('.game-hud__ration-label')?.textContent).toBe('LAST CHECK · TOO MANY');
      expect(card.getAttribute('aria-label')).toContain('The last check missed: 22 breaks, too many.');

      hud.render({ ...base, ration: { ...ration, lastCheck: { result: 'low', total: 9 } } });
      expect(card.querySelector('.game-hud__ration-label')?.textContent).toBe('LAST CHECK · TOO FEW');

      hud.render({ ...base, ration: { ...ration, lastCheck: { result: 'balanced', total: 15 } } });
      expect(card.dataset.lastCheck).toBeUndefined();
      expect(card.querySelector('.game-hud__ration-label')?.textContent).toBe('BALANCE · 12');
    });

    test('a too-many miss pulses only the largest drops, and only when entropy rises', () => {
      vi.useFakeTimers();
      try {
        const hud = new GameHud();
        const hot = (): number[] =>
          Array.from(hud.root.querySelectorAll<HTMLElement>('.game-hud__ration-segment--hot'))
            .map(segment => Number(segment.dataset.breaks));
        hud.render({ ...base, ration });
        hud.render({
          ...base,
          ration: { ...ration, entropy: 1, lastCheck: { result: 'high', total: 22 } },
        });
        expect(hot()).toEqual([4]);
        // The card-wide glow is skipped so only the offending drops pulse.
        const card = hud.root.querySelector<HTMLElement>('.game-hud__ration')!;
        expect(card.classList).not.toContain('game-hud__ration--imbalanced');

        vi.advanceTimersByTime(1_600);
        expect(hot()).toEqual([]);

        // A low miss has no oversized drop to blame, so nothing pulses.
        hud.render({
          ...base,
          ration: { ...ration, entropy: 2, lastCheck: { result: 'low', total: 9 } },
        });
        expect(hot()).toEqual([]);
        // ...and a low miss keeps the card-wide glow, since there is no single drop to point at.
        expect(hud.root.querySelector('.game-hud__ration')!.classList).toContain('game-hud__ration--imbalanced');
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
