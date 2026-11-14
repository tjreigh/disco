import type { Disc } from '../game/model.js';
import { DiscKind } from '../game/model.js';
import { GamePhase } from '../game/state.js';
import { computeGravityVector } from '../game/gravity/settling.js';
import { COLOR_GRAVITY_ACCENT, COLOR_TEXT_DIM } from './rendering/theme.js';
import { cloneTemplate, isTouchDevice, mustQuery } from './dom-utils.js';

const DIAL_CX = 40;
const DIAL_CY = 40;
const DIAL_RING_R = 26;
const DIAL_ARC_R = 38;

export interface GameHudState {
  phase: GamePhase;
  score: number;
  highScore?: number;
  bestRecord?: number;
  currentDisc: Disc;
  nextDisc: Disc;
  level: number;
  initialTurnsPerLevel: number;
  turnsPerLevel: number;
  turnsRemaining: number;
  /** Opt-in live run metrics. Omit when the Advanced HUD setting is disabled. */
  advancedStats?: {
    playTimeMs: number;
    discsDropped: number;
    discsBroken: number;
  };
  /** Shared full-width pip capacity; modes with fewer turns occupy the leftmost slots. */
  turnPipCapacity?: number;
  hasGravity: boolean;
  hasRewind?: boolean;
  isRewindPreview?: boolean;
  instability?: number | undefined;
  criticalInstability?: number | undefined;
  /** Turn pips consumed by the next accepted move in rewind modes. */
  turnCost?: number | undefined;
  /** Whether the generic solo restart shortcut should be advertised. */
  hasRestart?: boolean;
  gravityAngle?: number | undefined;
  /** Angle at the start of the in-progress tilt (GravityState.turnStartAngle) — only meaningful during Aiming. */
  gravityTurnStartAngle?: number | undefined;
  /** Max absolute tilt allowed from gravityTurnStartAngle (GravityState.maxTiltDelta) — only meaningful during Aiming. */
  gravityMaxTiltDelta?: number | undefined;
  /** No committable tilt exists yet on the staged drop — hint and compass ring pulse for attention. */
  needsTilt?: boolean;
  /** The current rotation may be committed. It is not necessarily the tutorial's required answer. */
  canConfirmTilt?: boolean;
  isStackMode?: boolean;
  currentStack?: number;
  stackCascadeActive?: boolean;
  lastStackScore?: {
    initial: number;
    chains: ReadonlyArray<{ level: number; cleared: number }>;
    stack: number;
    points: number;
  } | null;
  /** Ration balance meter state. Omit for non-Ration modes. */
  ration?: {
    /** Breaks in the window now that are still in it at the next check. */
    locked: number;
    /** Breaks in the window now that roll off before the next check. */
    leaving: number;
    /** Break count of each drop still counting at the next check, oldest first. */
    lockedDrops: readonly number[];
    /** Break count of each drop that rolls off before the next check, oldest first. */
    leavingDrops: readonly number[];
    /** What the previous check decided, held until the next one; null before the first. */
    lastCheck: { result: 'balanced' | 'low' | 'high'; total: number } | null;
    minBreaks: number;
    maxBreaks: number;
    /** Breaks the drops up to the next check must supply, lower bound already clamped to 0. */
    needMin: number;
    needMax: number;
    windowDrops: number;
    windowProgress: number;
    /** Opening drops still left that are kept out of the ledger; 0 once counting has begun. */
    warmupLeft: number;
    /** Drops until the next check, counting the next drop as 1. */
    dropsUntilCheck: number;
    /** `locked` already exceeds the band, so the next check cannot pass. */
    doomed: boolean;
    /** Per-lane hints are on; when off the lane markers, the cursor-lane result and their control hints are hidden. */
    laneHints: boolean;
    /** Consecutive balanced checks so far. */
    streak: number;
    /** What a drop in the cursor lane would do; null when that lane cannot take a drop. */
    laneResult: {
      kind: 'open' | 'doomed' | 'pass' | 'miss-low' | 'miss-high';
      /** Entropy change if this drop is the check; 0 otherwise. */
      entropyDelta: number;
      endsRun: boolean;
      /** Bonus points a passing check would pay; 0 for anything else. */
      points: number;
    } | null;
    entropy: number;
    entropyThreshold: number;
    /** Entropy recovered per balanced ledger checkpoint. */
    entropyRecoveryPerLevel: number;
    /** Minimum entropy added for a missed ledger checkpoint. */
    entropyMissBase: number;
    /** Cap on entropy added by a single missed level. */
    maxEntropyGainPerLevel: number;
  };
}

interface ControlHint {
  controls: string;
  action: string;
}

// gravity/settling.ts's angle convention (0 = down, increasing = counterclockwise on
// screen — see computeGravityVector) to the angle convention used below for
// arc math (0 = positive X axis/right, increasing = clockwise on screen,
// matching e.g. canvas ctx.arc or SVG's sweep-flag=1).
function dialAngleRad(gravityAngleDeg: number): number {
  return ((90 - gravityAngleDeg) * Math.PI) / 180;
}

/** Semantic gameplay status displayed as a DOM overlay over the board canvas. */
export class GameHud {
  readonly root: HTMLElement;
  private readonly score: HTMLElement;
  private readonly level: HTMLElement;
  private readonly turns: HTMLElement;
  private readonly turnsLabel: HTMLElement;
  private readonly turnPips: HTMLElement;
  private readonly records: HTMLElement;
  private readonly advanced: HTMLElement;
  private readonly advancedTime: HTMLTimeElement;
  private readonly advancedDrops: HTMLElement;
  private readonly advancedBroken: HTMLElement;
  private readonly stackReceipt: HTMLElement;
  private readonly stackReceiptTotal: HTMLElement;
  private readonly stackReceiptBreakdown: HTMLElement;
  private readonly current: HTMLElement;
  private readonly next: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly gravity: HTMLElement;
  private readonly instability: HTMLElement;
  private readonly instabilityValue: HTMLElement;
  private readonly pressure: HTMLElement;
  private readonly ration: HTMLElement;
  private readonly rationLabel: HTMLElement;
  private readonly rationReadout: HTMLElement;
  private readonly rationBand: HTMLElement;
  private readonly rationLocked: HTMLElement;
  private readonly rationLeaving: HTMLElement;
  private readonly rationOverflow: HTMLElement;
  private readonly rationMarker: HTMLElement;
  private readonly rationCheckpoint: HTMLElement;
  private readonly entropyValue: HTMLElement;
  private readonly entropyLabel: HTMLElement;
  private readonly entropyPips: HTMLElement;
  private readonly gravitySr: HTMLElement;
  private readonly gravityArc: SVGPathElement;
  private readonly gravityArrow: SVGLineElement;
  private readonly gravityArrowhead: SVGPolygonElement;
  private turnsRenderKey = '';
  private currentDiscRenderKey = '';
  private nextDiscRenderKey = '';
  private hintRenderKey = '';
  private advancedRenderKey = '';
  private entropyRenderKey = '';
  private lastEntropy: number | undefined;
  private rationFeedbackTimer = 0;
  private segmentFeedbackTimer = 0;
  private segmentsRenderKey = '';

  constructor(container?: HTMLElement | null) {
    const fragment = cloneTemplate('tpl-game-hud');
    this.root = mustQuery(fragment, '.game-hud');
    this.score = mustQuery(fragment, '.game-hud__score');
    this.level = mustQuery(fragment, '.game-hud__level');
    this.turns = mustQuery(fragment, '.game-hud__turns');
    this.turnsLabel = mustQuery(fragment, '[data-ui-ref="turns-label"]');
    this.turnPips = mustQuery(fragment, '.game-hud__pips');
    this.records = mustQuery(fragment, '.game-hud__records');
    this.advanced = mustQuery(fragment, '.game-hud__advanced');
    this.advancedTime = mustQuery(fragment, '[data-advanced-stat="time"]');
    this.advancedDrops = mustQuery(fragment, '[data-advanced-stat="drops"]');
    this.advancedBroken = mustQuery(fragment, '[data-advanced-stat="broken"]');
    this.current = mustQuery(fragment, '.game-hud__disc-slot[aria-label="Current disc"]');
    this.next = mustQuery(fragment, '.game-hud__disc-slot[aria-label="Next disc"]');
    this.gravity = mustQuery(fragment, '.game-hud__gravity');
    this.gravitySr = mustQuery(fragment, '.game-hud__gravity-sr');
    // Attention ring: outside the backdrop so it's never obscured by it, on
    // a dedicated class so tests and CSS never depend on circle order. Only
    // visible while a tilt is owed (game-hud__gravity--attention, CSS-driven).
    const attentionRing = mustQuery<SVGCircleElement>(fragment, '.game-hud__gravity-attention-ring');
    const backdrop = mustQuery<SVGCircleElement>(fragment, '[data-ui-ref="gravity-backdrop"]');
    this.gravityArc = mustQuery<SVGPathElement>(fragment, '[data-ui-ref="gravity-arc"]');
    const ring = mustQuery<SVGCircleElement>(fragment, '[data-ui-ref="gravity-ring"]');
    this.gravityArrow = mustQuery<SVGLineElement>(fragment, '[data-ui-ref="gravity-arrow"]');
    this.gravityArrowhead = mustQuery<SVGPolygonElement>(fragment, '[data-ui-ref="gravity-arrowhead"]');
    this.instability = mustQuery(fragment, '.game-hud__instability');
    this.instabilityValue = mustQuery(fragment, '.game-hud__instability-value');
    this.pressure = mustQuery(fragment, '.game-hud__pressure');
    this.ration = mustQuery(fragment, '.game-hud__ration');
    this.rationLabel = mustQuery(fragment, '[data-ui-ref="ration-label"]');
    this.rationReadout = mustQuery(fragment, '[data-ui-ref="ration-readout"]');
    this.rationBand = mustQuery(fragment, '[data-ui-ref="ration-band"]');
    this.rationLocked = mustQuery(fragment, '[data-ui-ref="ration-locked"]');
    this.rationLeaving = mustQuery(fragment, '[data-ui-ref="ration-leaving"]');
    this.rationOverflow = mustQuery(fragment, '[data-ui-ref="ration-overflow"]');
    this.rationMarker = mustQuery(fragment, '[data-ui-ref="ration-marker"]');
    this.rationCheckpoint = mustQuery(fragment, '[data-ui-ref="ration-checkpoint"]');
    this.entropyValue = mustQuery(fragment, '[data-ui-ref="entropy-value"]');
    this.entropyLabel = mustQuery(fragment, '[data-ui-ref="entropy-label"]');
    this.entropyPips = mustQuery(fragment, '.game-hud__entropy-pips');
    this.hint = mustQuery(fragment, '.game-hud__hint');
    this.stackReceipt = mustQuery(fragment, '.game-hud__stack-receipt');
    this.stackReceiptTotal = mustQuery(fragment, '.game-hud__stack-receipt-total');
    this.stackReceiptBreakdown = mustQuery(fragment, '.game-hud__stack-receipt-breakdown');

    // Geometry/opacity/etc. are static in the template; only the theme
    // colors — sourced from rendering/theme.ts, not literal hex in markup —
    // stay imperative, set once here.
    attentionRing.setAttribute('stroke', COLOR_GRAVITY_ACCENT);
    backdrop.setAttribute('stroke', COLOR_GRAVITY_ACCENT);
    this.gravityArc.setAttribute('stroke', COLOR_GRAVITY_ACCENT);
    ring.setAttribute('stroke', COLOR_TEXT_DIM);
    this.gravityArrow.setAttribute('stroke', COLOR_GRAVITY_ACCENT);
    this.gravityArrowhead.setAttribute('fill', COLOR_GRAVITY_ACCENT);

    // Real callers always pass an explicit container (mounts.stage, i.e.
    // .zoom-layer); this fallback only matters for a caller that forgets to.
    // It must resolve to .zoom-layer, not the outer .game-stage — HUD bands
    // read --game-canvas-width/height via CSS inheritance from whichever
    // element Renderer.resize() sets them on (.zoom-layer), and .game-stage
    // is that element's *ancestor*, not a place inheritance would reach.
    (container ?? document.querySelector<HTMLElement>('.zoom-layer') ?? document.body).append(fragment);
  }

  render(state: GameHudState): void {
    this.root.hidden = state.phase === GamePhase.Menu;
    this.root.dataset.phase = state.phase;
    this.root.dataset.stackMode = String(Boolean(state.isStackMode));
    this.root.dataset.rewindMode = String(Boolean(state.hasRewind));
    this.root.dataset.rewindPreview = String(Boolean(state.isRewindPreview));
    this.root.dataset.rationMode = String(Boolean(state.ration));
    this.score.textContent = state.score.toLocaleString('en-US');
    this.level.textContent = `Level ${state.level}`;
    const highScoreValue = state.highScore ?? 0;
    const bestRecordValue = state.bestRecord ?? 0;
    const highScore = highScoreValue.toLocaleString('en-US');
    const bestRecord = bestRecordValue.toLocaleString('en-US');
    this.records.textContent = state.isStackMode
      ? `High ${highScore} · Best turn ${bestRecord} cleared`
      : `High ${highScore} · Best chain ${bestRecord} wave${bestRecordValue === 1 ? '' : 's'}`;
    this.renderAdvancedStats(state.advancedStats);
    if (state.isStackMode) {
      const receipt = state.lastStackScore;
      if (state.stackCascadeActive && (state.currentStack ?? 0) > 0) {
        this.stackReceiptTotal.textContent = `This turn: ${state.currentStack} cleared so far`;
        this.stackReceiptBreakdown.textContent = 'Clear waves combine into one total';
        this.stackReceipt.hidden = false;
      } else if (receipt) {
        this.stackReceiptTotal.textContent = `Last turn: ${receipt.stack} total cleared · +${receipt.points.toLocaleString('en-US')}`;
        this.stackReceiptBreakdown.textContent = receipt.chains.length === 0
          ? `1 clear wave · ${receipt.initial} cleared together`
          : `${receipt.chains.length + 1} clear waves · ${[receipt.initial, ...receipt.chains.map(batch => batch.cleared)].join(' + ')}`;
        this.stackReceipt.hidden = false;
      } else {
        this.stackReceiptTotal.textContent = '';
        this.stackReceiptBreakdown.textContent = '';
        this.stackReceipt.hidden = true;
      }
    } else {
      this.stackReceiptTotal.textContent = '';
      this.stackReceiptBreakdown.textContent = '';
      this.stackReceipt.hidden = true;
    }
    const turnsRemaining = Math.max(0, state.turnsRemaining);
    const turnsTotal = Math.max(0, state.turnsPerLevel);
    const turnsScale = Math.max(turnsTotal, state.initialTurnsPerLevel);
    const pipCapacity = Math.max(turnsScale, Math.floor(state.turnPipCapacity ?? turnsScale));
    const turnsRenderKey = `${turnsRemaining}:${turnsTotal}:${turnsScale}:${pipCapacity}`;
    if (turnsRenderKey !== this.turnsRenderKey) {
      this.turnsRenderKey = turnsRenderKey;
      this.turnsLabel.textContent = `Turn ${turnsRemaining} / ${turnsTotal}`;
      this.turnPips.replaceChildren();
      this.turnPips.style.gridTemplateColumns = `repeat(${pipCapacity}, minmax(0, 1fr))`;
      for (let index = 0; index < turnsTotal; index++) {
        const pip = document.createElement('i');
        pip.className = `game-hud__pip${index < turnsRemaining ? ' game-hud__pip--remaining' : ''}`;
        this.turnPips.append(pip);
      }
      for (let index = turnsTotal; index < turnsScale; index++) {
        const pip = document.createElement('i');
        pip.className = 'game-hud__pip game-hud__pip--placeholder';
        this.turnPips.append(pip);
      }
    }
    const currentDiscRenderKey = `${state.currentDisc.id}:${state.currentDisc.kind}:${state.currentDisc.value}`;
    if (currentDiscRenderKey !== this.currentDiscRenderKey) {
      this.currentDiscRenderKey = currentDiscRenderKey;
      this.renderDisc(this.current, state.currentDisc, 'Current disc');
    }
    const nextDiscRenderKey = `${state.nextDisc.id}:${state.nextDisc.kind}:${state.nextDisc.value}`;
    if (nextDiscRenderKey !== this.nextDiscRenderKey) {
      this.nextDiscRenderKey = nextDiscRenderKey;
      this.renderDisc(this.next, state.nextDisc, 'Next disc');
    }

    if (state.hasGravity) {
      const angle = state.gravityAngle ?? 0;
      this.gravitySr.textContent = `Gravity ${gravityDirection(angle)}`;
      this.gravity.hidden = false;
      this.renderGravityDial(state, angle);
    } else {
      this.gravitySr.textContent = '';
      this.gravity.hidden = true;
    }
    if (state.hasRewind) {
      const instability = state.instability ?? 0;
      const turnCost = Math.max(1, state.turnCost ?? 1);
      this.instabilityValue.textContent = `INSTABILITY ${instability}`;
      this.pressure.textContent = `PRESSURE ×${turnCost}`;
      this.instability.setAttribute(
        'aria-label',
        `Timeline instability ${instability}. Each move consumes ${turnCost} turn ${turnCost === 1 ? 'pip' : 'pips'}.`,
      );
      this.instability.dataset.turnCost = String(turnCost);
      this.instability.classList.toggle('game-hud__instability--pressured', turnCost > 1);
      this.instability.classList.toggle(
        'game-hud__instability--critical',
        instability >= (state.criticalInstability ?? Number.POSITIVE_INFINITY),
      );
      this.instability.hidden = false;
    } else {
      this.instabilityValue.textContent = '';
      this.pressure.textContent = '';
      this.instability.hidden = true;
      delete this.instability.dataset.turnCost;
      this.instability.classList.remove('game-hud__instability--pressured');
      this.instability.classList.remove('game-hud__instability--critical');
    }
    if (state.ration) {
      this.renderRation(state.ration);
    } else {
      this.ration.hidden = true;
      delete this.ration.dataset.status;
      delete this.ration.dataset.lastCheck;
      this.segmentsRenderKey = '';
      this.ration.classList.remove('game-hud__ration--recovered', 'game-hud__ration--imbalanced');
      this.entropyValue.textContent = '';
      this.entropyRenderKey = '';
      this.lastEntropy = undefined;
    }
    // Same defensive guard as GameControls: an inconsistent caller must not
    // pulse attention cues outside a gravity Aiming phase.
    const attention = state.phase === GamePhase.Aiming && state.hasGravity && Boolean(state.needsTilt);
    const confirmReady = state.phase === GamePhase.Aiming && state.hasGravity
      && state.canConfirmTilt === true && !attention;
    this.gravity.classList.toggle('game-hud__gravity--attention', attention);
    this.hint.classList.toggle('game-hud__hint--attention', attention);
    this.hint.classList.toggle('game-hud__hint--ready', confirmReady);
    this.renderHint(state, attention, confirmReady);
  }

  destroy(): void {
    window.clearTimeout(this.rationFeedbackTimer);
    window.clearTimeout(this.segmentFeedbackTimer);
    this.root.remove();
  }

  // Always-visible arrow showing the current gravity direction; during
  // Aiming, also draws a faint arc showing how far the player may still
  // tilt from the turn's starting angle.
  private renderGravityDial(state: GameHudState, angle: number): void {
    const { gx, gy } = computeGravityVector(angle);
    const tipX = DIAL_CX + gx * DIAL_RING_R * 0.82;
    const tipY = DIAL_CY + gy * DIAL_RING_R * 0.82;
    this.gravityArrow.setAttribute('x1', String(DIAL_CX));
    this.gravityArrow.setAttribute('y1', String(DIAL_CY));
    this.gravityArrow.setAttribute('x2', String(tipX));
    this.gravityArrow.setAttribute('y2', String(tipY));

    const headAngle = Math.atan2(gy, gx);
    const headLen = 9;
    const leftX = tipX - headLen * Math.cos(headAngle - Math.PI / 6);
    const leftY = tipY - headLen * Math.sin(headAngle - Math.PI / 6);
    const rightX = tipX - headLen * Math.cos(headAngle + Math.PI / 6);
    const rightY = tipY - headLen * Math.sin(headAngle + Math.PI / 6);
    this.gravityArrowhead.setAttribute('points', `${tipX},${tipY} ${leftX},${leftY} ${rightX},${rightY}`);

    if (state.phase === GamePhase.Aiming && state.gravityMaxTiltDelta !== undefined) {
      const start = state.gravityTurnStartAngle ?? angle;
      const delta = state.gravityMaxTiltDelta;
      const a1 = dialAngleRad(start - delta);
      const a2 = dialAngleRad(start + delta);
      const startAngle = Math.min(a1, a2);
      const endAngle = Math.max(a1, a2);
      const x1 = DIAL_CX + DIAL_ARC_R * Math.cos(startAngle);
      const y1 = DIAL_CY + DIAL_ARC_R * Math.sin(startAngle);
      const x2 = DIAL_CX + DIAL_ARC_R * Math.cos(endAngle);
      const y2 = DIAL_CY + DIAL_ARC_R * Math.sin(endAngle);
      const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
      this.gravityArc.setAttribute('d', `M ${x1} ${y1} A ${DIAL_ARC_R} ${DIAL_ARC_R} 0 ${largeArc} 1 ${x2} ${y2}`);
      this.gravityArc.style.display = '';
    } else {
      this.gravityArc.style.display = 'none';
    }
  }

  private renderDisc(slot: HTMLElement, disc: Disc, label: string): void {
    slot.replaceChildren();
    slot.setAttribute('aria-label', `${label}: ${discLabel(disc)}`);
    const caption = document.createElement('span');
    caption.className = 'game-hud__disc-caption';
    caption.textContent = label === 'Current disc' ? 'Now' : 'Next';
    const discElement = document.createElement('span');
    discElement.className = 'game-hud__disc';
    discElement.dataset.kind = disc.kind;
    discElement.dataset.value = String(disc.value);
    if (disc.kind === DiscKind.Numbered) {
      discElement.textContent = String(disc.value);
    } else {
      discElement.append(this.makeCrack('primary'));
      if (disc.kind === DiscKind.DoubleCracked) discElement.append(this.makeCrack('secondary'));
    }
    discElement.setAttribute('aria-hidden', 'true');
    slot.append(caption, discElement);
  }

  private renderRation(ration: NonNullable<GameHudState['ration']>): void {
    const {
      locked,
      leaving,
      lockedDrops,
      leavingDrops,
      lastCheck,
      minBreaks,
      maxBreaks,
      needMin,
      needMax,
      windowDrops,
      windowProgress,
      warmupLeft,
      dropsUntilCheck,
      doomed,
      laneResult,
      entropy,
      entropyThreshold,
      entropyRecoveryPerLevel,
      entropyMissBase,
      maxEntropyGainPerLevel,
    } = ration;
    // The bar shows the window total, so it must reach past the band's upper
    // edge for the band to be visible at all.
    const scale = Math.max(1, windowDrops, Math.ceil(maxBreaks * 1.25));
    const pct = (value: number): number => Math.min(1, Math.max(0, value / scale)) * 100;
    const lockedEnd = pct(locked);
    const leavingEnd = pct(locked + leaving);
    this.rationBand.style.left = `${pct(minBreaks)}%`;
    this.rationBand.style.width = `${Math.max(0, pct(maxBreaks) - pct(minBreaks))}%`;
    this.rationLocked.style.width = `${lockedEnd}%`;
    this.rationLeaving.style.left = `${lockedEnd}%`;
    this.rationLeaving.style.width = `${Math.max(0, leavingEnd - lockedEnd)}%`;
    this.rationMarker.style.left = `${lockedEnd}%`;
    this.rationOverflow.hidden = locked <= scale;
    // A miss stays on the bar until the next check, so a window that just failed
    // cannot read as healthy while its oldest drops are about to roll off.
    const missed = lastCheck && lastCheck.result !== 'balanced' ? lastCheck : null;
    if (missed) this.ration.dataset.lastCheck = missed.result;
    else delete this.ration.dataset.lastCheck;
    this.rationLabel.textContent = missed
      ? `LAST CHECK · ${missed.result === 'high' ? 'TOO MANY' : 'TOO FEW'}`
      : `BALANCE · ${windowDrops}`;
    this.renderRationSegments(lockedDrops, leavingDrops);
    // Nothing rolling off means the plain total is the whole story.
    this.rationReadout.textContent = `${leaving > 0 ? `${locked} + ${leaving}` : locked} / ${minBreaks}–${maxBreaks}`;
    const buildingWindow = windowProgress < windowDrops;
    // Colour follows what is already locked in, not the whole window: breaks
    // that roll off before the check are not judged.
    const status = buildingWindow
      ? 'building'
      : locked < minBreaks
        ? 'under'
        : locked > maxBreaks
          ? 'over'
          : 'balanced';

    const need = `${needMin}–${needMax}`;
    const checkNext = dropsUntilCheck === 1;
    let laneText = '';
    let laneSpoken = '';
    if (checkNext && laneResult) {
      const delta = laneResult.entropyDelta;
      if (laneResult.kind === 'pass') {
        const points = laneResult.points.toLocaleString('en-US');
        laneText = `${delta < 0 ? `✓ −${-delta}` : '✓ HOLDS'} +${points}`;
        laneSpoken = `${delta < 0
          ? `a drop in the selected lane passes and recovers ${-delta} entropy`
          : 'a drop in the selected lane passes and entropy stays at 0'
        }, paying ${points} points${ration.streak > 0 ? ` and extending the streak to ${ration.streak + 1}` : ''}`;
      } else {
        laneText = laneResult.endsRun ? '✗ ENDS RUN' : `✗ +${delta}`;
        laneSpoken = laneResult.endsRun
          ? 'a drop in the selected lane misses and ends the run'
          : `a drop in the selected lane misses and adds ${delta} entropy`;
      }
    }
    let line: string;
    let spoken: string;
    if (checkNext) {
      const target = doomed ? 'WILL MISS' : `BREAK ${need}`;
      line = `CHECK NEXT DROP · ${target}${laneText ? ` · ${laneText}` : ''}`;
      spoken = doomed
        ? 'The next drop is a check and it will miss.'
        : `The next drop is a check: it must break ${needMin} to ${needMax} discs.`;
      if (laneSpoken) spoken += ` Currently ${laneSpoken}.`;
    } else if (warmupLeft > 0) {
      line = `WARM-UP · ${warmupLeft} MORE NOT COUNTED`;
      spoken = `Warm-up: the next ${warmupLeft} drops are not counted. The ${windowDrops}-drop balance window starts after that. First check in ${dropsUntilCheck} drops.`;
    } else if (buildingWindow) {
      line = `BUILD ${windowProgress}/${windowDrops} · NO CHECK YET`;
      spoken = `Building the ${windowDrops}-drop balance window: ${windowProgress} drops recorded. First check in ${dropsUntilCheck} drops.`;
    } else if (doomed) {
      line = `CHECK IN ${dropsUntilCheck} · WILL MISS`;
      spoken = `Check in ${dropsUntilCheck} drops. Too many discs are already locked in, so it will miss.`;
    } else {
      line = `CHECK IN ${dropsUntilCheck} · NEED ${need} · ENTROPY HOLDS`;
      spoken = `Check in ${dropsUntilCheck} drops. The drops until then must break ${needMin} to ${needMax} discs in total. Entropy holds until then.`;
    }
    this.rationCheckpoint.textContent = line;
    this.entropyLabel.textContent = ration.streak > 0 ? `ENTROPY · STREAK ${ration.streak}` : 'ENTROPY';
    this.ration.dataset.status = status;
    this.ration.setAttribute(
      'aria-label',
      `${spoken} ${
        missed
          ? `The last check missed: ${missed.total} breaks, ${missed.result === 'high' ? 'too many' : 'too few'}. `
          : ''
      }Of the ${windowDrops}-drop window, ${locked} breaks stay and ${leaving} roll off before the check; target ${minBreaks} to ${maxBreaks}.`
      + `${ration.streak > 0 ? ` Balanced streak ${ration.streak}.` : ''} Entropy ${entropy} of ${entropyThreshold}. A balanced checkpoint recovers ${
        entropyRecoveryPerLevel
      }; a missed checkpoint adds ${entropyMissBase} to ${maxEntropyGainPerLevel} entropy.`,
    );
    this.renderEntropyPips(entropy, entropyThreshold);
    this.renderEntropyTransition(entropy, missed?.result === 'high');
    this.ration.hidden = false;
  }

  /** Pulse the Ration cluster when a level judgment moves the entropy meter. */
  private renderEntropyTransition(entropy: number, highMiss: boolean): void {
    const previous = this.lastEntropy;
    this.lastEntropy = entropy;
    if (previous === undefined || entropy === previous) return;
    // A too-many miss has its own cue on the drops that caused it; the card-wide glow
    // on top of it would drown that out.
    if (highMiss && entropy > previous) {
      this.pulseLargestSegments();
      return;
    }
    window.clearTimeout(this.rationFeedbackTimer);
    this.ration.classList.remove('game-hud__ration--recovered', 'game-hud__ration--imbalanced');
    // Force a reflow so a second change in the same frame restarts the pulse.
    void this.ration.offsetWidth;
    this.ration.classList.add(
      entropy < previous ? 'game-hud__ration--recovered' : 'game-hud__ration--imbalanced',
    );
    this.rationFeedbackTimer = window.setTimeout(() => {
      this.ration.classList.remove('game-hud__ration--recovered', 'game-hud__ration--imbalanced');
    }, 700);
  }

  /** One segment per drop, as wide as its breaks; drops that broke nothing have no width to draw. */
  private renderRationSegments(lockedDrops: readonly number[], leavingDrops: readonly number[]): void {
    const key = `${lockedDrops.join(',')}|${leavingDrops.join(',')}`;
    if (key === this.segmentsRenderKey) return;
    this.segmentsRenderKey = key;
    const fill = (container: HTMLElement, drops: readonly number[]): void => {
      container.replaceChildren(...drops.filter(breaks => breaks > 0).map((breaks) => {
        const segment = document.createElement('i');
        segment.className = 'game-hud__ration-segment';
        segment.dataset.breaks = String(breaks);
        segment.style.flexGrow = String(breaks);
        return segment;
      }));
    };
    fill(this.rationLocked, lockedDrops);
    fill(this.rationLeaving, leavingDrops);
  }

  /** After a too-many miss, flash the drops that broke the most: those are what pushed the total over. */
  private pulseLargestSegments(): void {
    const segments = Array.from(this.ration.querySelectorAll<HTMLElement>('.game-hud__ration-segment'));
    const largest = Math.max(0, ...segments.map(segment => Number(segment.dataset.breaks)));
    window.clearTimeout(this.segmentFeedbackTimer);
    for (const segment of segments) {
      segment.classList.toggle('game-hud__ration-segment--hot', Number(segment.dataset.breaks) === largest);
    }
    this.segmentFeedbackTimer = window.setTimeout(() => {
      for (const segment of this.ration.querySelectorAll('.game-hud__ration-segment--hot')) {
        segment.classList.remove('game-hud__ration-segment--hot');
      }
    }, 1500);
  }

  private renderEntropyPips(entropy: number, threshold: number): void {
    const pips = Math.max(1, Math.floor(threshold));
    const renderKey = `${entropy}:${pips}`;
    if (renderKey === this.entropyRenderKey) return;
    this.entropyRenderKey = renderKey;
    this.entropyValue.textContent = `${entropy}/${pips}`;
    this.entropyPips.replaceChildren();
    for (let index = 0; index < pips; index++) {
      const pip = document.createElement('i');
      pip.className = `game-hud__entropy-pip${index < entropy ? ' game-hud__entropy-pip--filled' : ''}`;
      this.entropyPips.append(pip);
    }
  }

  private renderAdvancedStats(stats: GameHudState['advancedStats']): void {
    this.root.dataset.advancedHud = String(Boolean(stats));
    if (!stats) {
      this.advanced.hidden = true;
      this.advancedTime.textContent = '';
      this.advancedTime.removeAttribute('datetime');
      this.advancedDrops.textContent = '';
      this.advancedBroken.textContent = '';
      this.advancedRenderKey = '';
      return;
    }

    const totalSeconds = Math.max(0, Math.floor(stats.playTimeMs / 1_000));
    const discsDropped = Math.max(0, Math.floor(stats.discsDropped));
    const discsBroken = Math.max(0, Math.floor(stats.discsBroken));
    const renderKey = `${totalSeconds}:${discsDropped}:${discsBroken}`;
    if (renderKey === this.advancedRenderKey) return;
    this.advancedRenderKey = renderKey;
    this.advancedTime.textContent = formatPlayTime(totalSeconds);
    this.advancedTime.dateTime = `PT${totalSeconds}S`;
    this.advancedTime.setAttribute('aria-label', `Active play time ${accessiblePlayTime(totalSeconds)}`);
    this.advancedDrops.textContent = discsDropped.toLocaleString('en-US');
    this.advancedBroken.textContent = discsBroken.toLocaleString('en-US');
    this.advanced.hidden = false;
  }

  private makeCrack(variant: 'primary' | 'secondary'): HTMLElement {
    const crack = document.createElement('span');
    crack.className = `game-hud__disc-crack game-hud__disc-crack--${variant}`;
    crack.append(document.createElement('i'), document.createElement('i'));
    return crack;
  }

  private renderHint(state: GameHudState, needsTilt: boolean, confirmReady: boolean): void {
    const controls = controlHintsFor(state, needsTilt, confirmReady);
    const text = controls ? '' : hintFor(state, needsTilt, confirmReady);
    const renderKey = controls
      ? `controls:${controls.map((hint) => `${hint.controls}:${hint.action}`).join('|')}`
      : `text:${text}`;
    if (renderKey === this.hintRenderKey) return;

    this.hintRenderKey = renderKey;
    this.hint.replaceChildren();
    this.hint.classList.toggle('game-hud__hint--controls', Boolean(controls));
    if (!controls) {
      this.hint.textContent = text;
      return;
    }

    for (const hint of controls) {
      const group = document.createElement('span');
      group.className = 'game-hud__hint-action';
      group.setAttribute('aria-label', `${hint.controls}: ${hint.action}`);
      const keycap = document.createElement('kbd');
      keycap.textContent = hint.controls;
      keycap.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.textContent = hint.action;
      label.setAttribute('aria-hidden', 'true');
      group.append(keycap, label);
      this.hint.append(group);
    }
  }
}

function discLabel(disc: Disc): string {
  return disc.kind === DiscKind.Numbered ? `number ${disc.value}` : disc.kind.replace('-', ' ');
}

function formatPlayTime(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function accessiblePlayTime(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  if (minutes > 0) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
  parts.push(`${seconds} ${seconds === 1 ? 'second' : 'seconds'}`);
  return parts.join(' ');
}

function gravityDirection(angle: number): string {
  const directions = ['down', 'down-right', 'right', 'up-right', 'up', 'up-left', 'left', 'down-left'];
  const index = Math.round((((angle % 360) + 360) % 360) / 45) % 8;
  return directions[index]!;
}

// Touch devices already have the on-screen game-controls buttons for every
// action, so their hint stays a short tap prompt. Desktop hides those
// buttons (see the pointer:fine media query), so its hint spells out the
// keyboard shortcuts instead.
function controlHintsFor(
  state: GameHudState,
  needsTilt = false,
  confirmReady = false,
): ControlHint[] | null {
  if (isTouchDevice() || state.phase === GamePhase.Animating) return null;
  if (state.phase === GamePhase.Aiming) {
    if (needsTilt || confirmReady) return null;
    return [
      { controls: 'Q / E', action: 'Tilt' },
      { controls: '↓ / Enter', action: 'Confirm' },
      { controls: 'Esc', action: 'Cancel' },
    ];
  }
  if (state.hasGravity) {
    const hints: ControlHint[] = [
      { controls: '← →', action: 'Choose lane' },
      { controls: '↓', action: 'Stage drop' },
    ];
    if (state.hasRestart !== false) hints.push({ controls: 'R', action: 'New game' });
    return hints;
  }

  const hints: ControlHint[] = [
    { controls: '← →', action: 'Move' },
    { controls: '↓ / Click', action: 'Drop' },
  ];
  if (state.ration) {
    hints.push({ controls: 'X', action: 'Purge lane' });
    if (state.ration.laneHints) {
      hints.push({ controls: '#', action: 'Lane breaks' });
      hints.push({ controls: '▼ ▲', action: 'Check: too few / too many' });
    }
  }
  if (state.hasRewind) hints.push({ controls: 'Z', action: 'Rewind' });
  if (state.hasRestart !== false) hints.push({ controls: 'R', action: 'New game' });
  return hints;
}

function hintFor(state: GameHudState, needsTilt = false, confirmReady = false): string {
  if (state.phase === GamePhase.Animating) return 'Resolving turn';
  const touch = isTouchDevice();
  if (state.phase === GamePhase.Aiming) {
    // Touch keeps its tap copy even while a tilt is owed — the on-screen
    // ↺/↻ buttons already pulse there; desktop has no buttons, so the hint
    // line itself carries the "you must tilt" message.
    if (needsTilt && !touch) return 'Tilt required — Q/E to tilt, then ↓/Enter';
    if (confirmReady) return touch ? 'Rotation set — tap CONFIRM' : 'Rotation set — ↓ / Enter to confirm';
    return touch ? 'Tap ↺/↻ to tilt, CONFIRM to drop' : 'Q/E tilt  ↓ / Enter confirm  Esc cancel';
  }
  if (state.hasGravity) {
    return touch ? 'Tap lane to stage a drop' : '← → choose lane  ↓ stage drop  R restart';
  }
  if (state.hasRewind) {
    return touch ? 'Tap column to drop · REWIND undoes one turn' : '← → move  ↓ / click drop  Z rewind  R restart';
  }
  if (state.ration) {
    return touch
      ? (state.ration.laneHints ? '# = breaks · ▼ too few · ▲ too many' : 'Tap column to drop')
      : '← → move  ↓ / click drop  X purge lane top  R restart';
  }
  return touch ? 'Tap column to drop' : '← → move  ↓ / click drop  R restart';
}
