import type { RevealStep } from '../events.js';
import type { Board, Disc, GridPos } from '../model.js';
import type { GameOverReason } from '../turn-types.js';

export interface BoardRules {
  readonly kind: 'rectangular-grid@1';
  readonly cols: number;
  readonly rows: number;
}

export type PlacementRules =
  | {
    readonly kind: 'downward-drop@1';
  }
  | {
    readonly kind: 'stage-and-tilt@1';
    readonly initialAngleDeg: number;
    readonly maxTiltDeltaDeg: number;
  };

export type ClearingRules =
  | {
    readonly kind: 'orthogonal-count-match@1';
    readonly isClearable: (
      board: Board,
      row: number,
      col: number,
      disc: Disc,
      angleDeg?: number,
    ) => boolean;
  }
  | {
    readonly kind: 'gravity-aligned-count-match@1';
    readonly isClearable: (
      board: Board,
      row: number,
      col: number,
      disc: Disc,
      angleDeg?: number,
    ) => boolean;
  };

export interface RevealRules {
  readonly kind: 'adjacent-crack-reveal@1';
  readonly revealAdjacent: (board: Board, cleared: GridPos[]) => RevealStep;
}

interface GenerationHistoryRules {
  readonly discValueMin: number;
  readonly discValueMax: number;
  readonly initialUnnumberedProbability: number;
  readonly unnumberedProbabilityLevelStep: number;
  readonly maxUnnumberedProbability: number;
  readonly minLevelForBoardClearBonus: number;
  /** Hard cap on repeats of the same disc value in a row. */
  readonly maxSameValueRun: number;
  /** Hard cap on consecutive Numbered discs. */
  readonly maxNumberedRun: number;
  /** Hard cap on consecutive DoubleCracked discs. */
  readonly maxCrackedRun: number;
  readonly valueBalanceWindow: number;
  readonly valueBalanceStrength: number;
  readonly kindBalanceWindow: number;
  readonly kindBalanceStrength: number;
}

export type GenerationRules = GenerationHistoryRules & (
  | {
    readonly kind: 'adaptive-history@1';
    readonly boardPressureStartHeight: number;
    readonly boardPressureStrength: number;
    readonly boardRelevanceStrength: number;
  }
  | {
    readonly kind: 'history-balanced@1';
  }
);

export type ScoringRules =
  | {
    readonly kind: 'chain-score@1';
    readonly pointsPerDisc: number;
    readonly chainExponent: number;
    readonly levelBonus: number;
    readonly boardClearBonus: number;
  }
  | {
    readonly kind: 'stack-score@1';
    readonly pointsPerStackUnit: number;
    readonly levelBonus: number;
    readonly boardClearBonus: number;
  };

export interface ProgressionRules {
  readonly kind: 'level-pressure@1';
  readonly initialTurnsPerLevel: number;
  readonly turnsPerLevelStep: number;
  readonly minTurnsPerLevel: number;
}

export interface FailureRules {
  readonly kind: 'overflow-or-full-board-ends-run@1';
  readonly isTerminalBoard: (board: Board) => boolean;
  readonly gameOverReason: (
    pushOverflow: boolean,
    board: Board,
  ) => GameOverReason | undefined;
}

/**
 * Ration's rolling clear ledger. Recent numbered-disc breaks must stay inside
 * a band of breaks-per-drop; checkpoint deviations feed an Entropy meter that
 * ends the run at a threshold. Levels still control pushes and progression.
 */
export interface RationRules {
  readonly kind: 'ration-band@1';
  /** Band center at level 1, in breaks-per-drop. */
  readonly initialBandCenter: number;
  /** How far the band center descends each level, in breaks-per-drop. */
  readonly bandCenterLevelStep: number;
  /** Floor for the band center, in breaks-per-drop. */
  readonly minBandCenter: number;
  /** Half-width of the band around its center, in breaks-per-drop. */
  readonly bandHalfWidth: number;
  /**
   * Opening drops kept out of the ledger. The board starts empty, so these
   * drops cannot break enough to meet the band; the first ledger window starts
   * once the board has material.
   */
  readonly warmupDrops: number;
  /** Number of most-recent drops included in the balance ledger. */
  readonly rollingWindowDrops: number;
  /** Evaluate the full ledger after this many accepted drops. */
  readonly checkpointDrops: number;
  /** Entropy value that ends the run. */
  readonly entropyThreshold: number;
  /** Entropy recovered by a balanced ledger checkpoint. */
  readonly entropyRecoveryPerLevel: number;
  /** Base entropy gained for missing a ledger checkpoint. */
  readonly entropyMissBase: number;
  /** Additional entropy per band-unit of deviation, in breaks-per-drop. */
  readonly entropyPerDeviationUnit: number;
  /** Cap on entropy gained from a single missed checkpoint. */
  readonly maxEntropyGainPerLevel: number;
  /** Points awarded for a balanced ledger checkpoint. */
  readonly balancedLevelBonus: number;
  /** Extra points per additional consecutive balanced checkpoint. */
  readonly streakStep: number;
  /** Cap on the total points one balanced checkpoint pays, base bonus included. */
  readonly streakCap: number;
  /** Score paid to remove the exposed disc in a selected lane once per level. */
  readonly purgeScorePenalty: number;
}

/** Enables deterministic rewind through a bounded history of stable turns. */
export interface RewindRuleModifier {
  readonly kind: 'rewind-instability@1';
  readonly historyDepth: number;
  readonly criticalInstability: number;
  readonly pressureStepInstability: number;
  readonly maxTurnCost: number;
  readonly temporalEcho: {
    readonly tiers: readonly {
      readonly minimumInstability: number;
      readonly probability: number;
    }[];
  };
}

/**
 * Closed union for orthogonal rule capabilities. Rewind is the only current
 * member; future modifiers extend this union without changing GameRulesConfig.
 */
export type RuleModifier = RewindRuleModifier;

export interface GameRulesConfig {
  readonly id: string;
  readonly version: number;
  readonly board: BoardRules;
  readonly placement: PlacementRules;
  readonly clearing: ClearingRules;
  readonly revealing: RevealRules;
  readonly generation: GenerationRules;
  readonly scoring: ScoringRules;
  readonly progression: ProgressionRules;
  readonly failure: FailureRules;
  readonly modifiers: readonly RuleModifier[];
  /** Present only for Ration mode. */
  readonly ration?: RationRules;
}

export interface SoloSessionRules {
  readonly kind: 'solo-run@1';
}

export interface SoloPersistenceRules {
  readonly kind: 'solo-autosave@1';
  readonly enabled: boolean;
}

export interface SoloStatsRules {
  readonly kind: 'solo-account-stats@1';
  readonly enabled: boolean;
  readonly leaderboardEligible: boolean;
}

export interface SoloModeDefinition {
  readonly kind: 'solo';
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly hasTutorial: boolean;
  readonly rules: GameRulesConfig;
  readonly session: SoloSessionRules;
  readonly persistence: SoloPersistenceRules;
  readonly stats: SoloStatsRules;
}

export type MultiplayerFairnessRules =
  | { readonly kind: 'identical-sequence' }
  | { readonly kind: 'same-seed-adaptive' }
  | { readonly kind: 'independent' }
  | { readonly kind: 'shared-board-seeded' };

export interface TimedScoreRaceSessionRules {
  readonly kind: 'timed-score-race@1';
  readonly durationMs: number;
  readonly fairness: MultiplayerFairnessRules;
  readonly result: {
    readonly kind: 'highest-score-wins@1';
    readonly tie: 'tie';
  };
}

export interface SharedBoardDuelSessionRules {
  readonly kind: 'shared-board-duel@1';
  readonly turnTimeoutMs: number;
  readonly disruptionThreshold: number;
  readonly fairness: MultiplayerFairnessRules;
  readonly result: {
    readonly kind: 'highest-score-wins@1';
    readonly tie: 'tie';
  };
}

export type MultiplayerSessionRules =
  | TimedScoreRaceSessionRules
  | SharedBoardDuelSessionRules;

export interface MultiplayerModeDefinition {
  readonly kind: 'multiplayer';
  readonly id: string;
  /** Version of the complete multiplayer contract, including session rules. */
  readonly version: number;
  readonly name: string;
  readonly tagline: string;
  readonly rules: GameRulesConfig;
  readonly session: MultiplayerSessionRules;
}

export interface RuleCapabilities {
  readonly canTilt: boolean;
  readonly canRewind: boolean;
}

export const SOLO_RUN_SESSION: SoloSessionRules = Object.freeze({ kind: 'solo-run@1' });
export const SOLO_AUTOSAVE: SoloPersistenceRules = Object.freeze({
  kind: 'solo-autosave@1',
  enabled: true,
});
export const SOLO_ACCOUNT_STATS: SoloStatsRules = Object.freeze({
  kind: 'solo-account-stats@1',
  enabled: true,
  leaderboardEligible: true,
});

function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive integer`);
  }
}

function assertProbability(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${label} must be between 0 and 1`);
  }
}

function deepFreeze<T>(value: T, seen = new Set<object>()): T {
  if (typeof value !== 'object' || value === null || seen.has(value)) return value;
  seen.add(value);
  for (const child of Object.values(value)) deepFreeze(child, seen);
  return Object.freeze(value);
}

export function defineGameRules(config: GameRulesConfig): GameRulesConfig {
  if (!config.id.trim()) throw new Error('Game rules id must not be empty');
  assertPositiveInteger(config.version, `Rules version for ${config.id}`);
  assertPositiveInteger(config.board.cols, `Board columns for ${config.id}`);
  assertPositiveInteger(config.board.rows, `Board rows for ${config.id}`);

  const usesGravityPlacement = config.placement.kind === 'stage-and-tilt@1';
  const usesGravityClearing = config.clearing.kind === 'gravity-aligned-count-match@1';
  if (usesGravityPlacement !== usesGravityClearing) {
    throw new Error(
      `Rules ${config.id}@${config.version} must pair stage-and-tilt placement with gravity-aligned clearing`,
    );
  }
  if (usesGravityPlacement) {
    if (!Number.isFinite(config.placement.initialAngleDeg)) {
      throw new Error(`Initial gravity angle for ${config.id} must be finite`);
    }
    if (!Number.isFinite(config.placement.maxTiltDeltaDeg)
      || config.placement.maxTiltDeltaDeg <= 0) {
      throw new Error(`Maximum gravity tilt for ${config.id} must be positive`);
    }
  }

  const generation = config.generation;
  assertPositiveInteger(generation.discValueMin, `Minimum disc value for ${config.id}`);
  assertPositiveInteger(generation.discValueMax, `Maximum disc value for ${config.id}`);
  if (generation.discValueMin > generation.discValueMax) {
    throw new Error(`Disc value range for ${config.id} is inverted`);
  }
  assertProbability(
    generation.initialUnnumberedProbability,
    `Initial unnumbered probability for ${config.id}`,
  );
  assertProbability(
    generation.maxUnnumberedProbability,
    `Maximum unnumbered probability for ${config.id}`,
  );
  if (generation.unnumberedProbabilityLevelStep < 0
    || generation.initialUnnumberedProbability > generation.maxUnnumberedProbability) {
    throw new Error(`Unnumbered probability progression for ${config.id} is invalid`);
  }
  for (const [label, value] of [
    ['maxSameValueRun', generation.maxSameValueRun],
    ['maxNumberedRun', generation.maxNumberedRun],
    ['maxCrackedRun', generation.maxCrackedRun],
    ['valueBalanceWindow', generation.valueBalanceWindow],
    ['kindBalanceWindow', generation.kindBalanceWindow],
    ['minLevelForBoardClearBonus', generation.minLevelForBoardClearBonus],
  ] as const) {
    assertPositiveInteger(value, `${label} for ${config.id}`);
  }

  const progression = config.progression;
  assertPositiveInteger(
    progression.initialTurnsPerLevel,
    `Initial turn budget for ${config.id}`,
  );
  if (!Number.isSafeInteger(progression.turnsPerLevelStep)
    || progression.turnsPerLevelStep < 0) {
    throw new Error(`Turn-budget step for ${config.id} must be a non-negative integer`);
  }
  assertPositiveInteger(progression.minTurnsPerLevel, `Minimum turn budget for ${config.id}`);
  if (progression.minTurnsPerLevel > progression.initialTurnsPerLevel) {
    throw new Error(`Minimum turn budget for ${config.id} exceeds its initial budget`);
  }

  const modifierKinds = new Set<string>();
  for (const modifier of config.modifiers) {
    if (modifierKinds.has(modifier.kind)) {
      throw new Error(`Rules ${config.id}@${config.version} repeat modifier ${modifier.kind}`);
    }
    modifierKinds.add(modifier.kind);
    assertPositiveInteger(modifier.historyDepth, `Rewind history depth for ${config.id}`);
    assertPositiveInteger(modifier.pressureStepInstability, `Rewind pressure step for ${config.id}`);
    assertPositiveInteger(modifier.maxTurnCost, `Maximum rewind turn cost for ${config.id}`);
    for (const tier of modifier.temporalEcho.tiers) {
      assertPositiveInteger(tier.minimumInstability, `Temporal Echo tier for ${config.id}`);
      assertProbability(tier.probability, `Temporal Echo probability for ${config.id}`);
    }
  }
  if (usesGravityPlacement && modifierKinds.has('rewind-instability@1')) {
    throw new Error(`Rules ${config.id}@${config.version} cannot combine Gravity and rewind`);
  }
  if (config.ration && modifierKinds.has('rewind-instability@1')) {
    throw new Error(`Rules ${config.id}@${config.version} cannot combine Ration and rewind`);
  }

  const ration = config.ration;
  if (ration) {
    for (const [label, value] of [
      ['Ration band center', ration.initialBandCenter],
      ['Ration band floor', ration.minBandCenter],
      ['Ration band half-width', ration.bandHalfWidth],
      ['Ration rolling window', ration.rollingWindowDrops],
      ['Ration checkpoint interval', ration.checkpointDrops],
      ['Ration deviation unit', ration.entropyPerDeviationUnit],
    ] as const) {
      if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`${label} for ${config.id} must be positive`);
      }
    }
    // A zero step is a deliberately flat band.
    if (!Number.isFinite(ration.bandCenterLevelStep) || ration.bandCenterLevelStep < 0) {
      throw new Error(`Ration band center step for ${config.id} must be non-negative`);
    }
    for (const [label, value] of [
      ['Ration entropy threshold', ration.entropyThreshold],
      ['Ration entropy recovery', ration.entropyRecoveryPerLevel],
      ['Ration entropy miss base', ration.entropyMissBase],
      ['Ration max entropy gain', ration.maxEntropyGainPerLevel],
      ['Ration balanced bonus', ration.balancedLevelBonus],
      ['Ration streak step', ration.streakStep],
      ['Ration streak cap', ration.streakCap],
      ['Ration purge score penalty', ration.purgeScorePenalty],
    ] as const) {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error(`${label} for ${config.id} must be a non-negative integer`);
      }
    }
    if (ration.streakCap < ration.balancedLevelBonus) {
      throw new Error(`Ration streak cap for ${config.id} must cover the balanced bonus`);
    }
    if (ration.entropyThreshold < 1) {
      throw new Error(`Ration entropy threshold for ${config.id} must be at least 1`);
    }
    if (ration.rollingWindowDrops < ration.checkpointDrops) {
      throw new Error(`Ration rolling window for ${config.id} must cover at least one checkpoint`);
    }
    if (!Number.isSafeInteger(ration.rollingWindowDrops)
      || !Number.isSafeInteger(ration.checkpointDrops)
      || !Number.isSafeInteger(ration.warmupDrops)
      || ration.warmupDrops < 0) {
      throw new Error(`Ration warmup, rolling window and checkpoint interval for ${config.id} must be non-negative integers`);
    }
  }

  return deepFreeze(config);
}

export function defineSoloMode(definition: SoloModeDefinition): SoloModeDefinition {
  if (definition.id !== definition.rules.id) {
    throw new Error(
      `Solo mode ${definition.id} must use a ruleset with the same stable id; received ${definition.rules.id}`,
    );
  }
  return deepFreeze(definition);
}

export function defineMultiplayerMode(
  definition: MultiplayerModeDefinition,
): MultiplayerModeDefinition {
  assertPositiveInteger(
    definition.version,
    `Multiplayer mode version for ${definition.id}`,
  );
  if (definition.id !== definition.rules.id) {
    throw new Error(
      `Multiplayer mode ${definition.id} must use a ruleset with the same stable id; received ${definition.rules.id}`,
    );
  }
  if (definition.session.fairness.kind === 'identical-sequence'
    && definition.rules.generation.kind === 'adaptive-history@1') {
    throw new Error(
      `Multiplayer mode ${definition.id} promises identical sequences with a board-adaptive generator`,
    );
  }
  if (definition.session.kind === 'timed-score-race@1') {
    assertPositiveInteger(
      definition.session.durationMs,
      `Match duration for ${definition.id}`,
    );
  }
  if (definition.session.kind === 'shared-board-duel@1') {
    assertPositiveInteger(
      definition.session.turnTimeoutMs,
      `Turn timeout for ${definition.id}`,
    );
    assertPositiveInteger(
      definition.session.disruptionThreshold,
      `Disruption threshold for ${definition.id}`,
    );
  }
  return deepFreeze(definition);
}

export function rewindModifier(
  rules: Pick<GameRulesConfig, 'modifiers'>,
): RewindRuleModifier | undefined {
  return rules.modifiers.find(
    (modifier): modifier is RewindRuleModifier => modifier.kind === 'rewind-instability@1',
  );
}

export function capabilitiesForRules(rules: GameRulesConfig): RuleCapabilities {
  return {
    canTilt: rules.placement.kind === 'stage-and-tilt@1',
    canRewind: rewindModifier(rules) !== undefined,
  };
}

export function turnsForLevel(rules: ProgressionRules, level: number): number {
  return Math.max(
    rules.minTurnsPerLevel,
    rules.initialTurnsPerLevel - rules.turnsPerLevelStep * (level - 1),
  );
}

export function turnCostForInstability(
  rules: Pick<GameRulesConfig, 'modifiers'>,
  instability: number,
): number {
  const rewind = rewindModifier(rules);
  if (!rewind) return 1;
  const normalized = Math.max(0, Math.floor(instability));
  const step = Math.max(1, rewind.pressureStepInstability);
  return Math.min(rewind.maxTurnCost, 1 + Math.floor(normalized / step));
}

export function temporalEchoProbability(
  rules: Pick<GameRulesConfig, 'modifiers'>,
  instability: number,
): number {
  const rewind = rewindModifier(rules);
  if (!rewind) return 0;
  const normalized = Math.max(0, Math.floor(instability));
  let probability = 0;
  for (const tier of rewind.temporalEcho.tiers) {
    if (normalized < tier.minimumInstability) continue;
    probability = Math.max(probability, tier.probability);
  }
  return Math.max(0, Math.min(1, probability));
}

export function unnumberedProbabilityForLevel(
  rules: GenerationRules,
  level: number,
): number {
  const levelOffset = Math.max(1, level) - 1;
  return Math.min(
    rules.maxUnnumberedProbability,
    rules.initialUnnumberedProbability + rules.unnumberedProbabilityLevelStep * levelOffset,
  );
}

export function rationRules(rules: Pick<GameRulesConfig, 'ration'>): RationRules | undefined {
  return rules.ration;
}

export interface RationBand {
  readonly minBreaksPerDrop: number;
  readonly maxBreaksPerDrop: number;
}

export function rationBandForLevel(rules: RationRules, level: number): RationBand {
  const center = Math.max(
    rules.minBandCenter,
    rules.initialBandCenter - rules.bandCenterLevelStep * (Math.max(1, level) - 1),
  );
  return {
    minBreaksPerDrop: center - rules.bandHalfWidth,
    maxBreaksPerDrop: center + rules.bandHalfWidth,
  };
}

/**
 * Absolute break range for a level. Rounded inward (`ceil` lower, `floor`
 * upper) so it exactly matches the ratio judgment: integer breaks are balanced
 * precisely when they fall inside this range. The upper bound is intentionally
 * not clamped to `levelDrops`, because carry-over board material lets a level
 * break more discs than it drops.
 */
export function rationBreakBand(
  rules: RationRules,
  level: number,
  levelDrops: number,
): { minBreaks: number; maxBreaks: number } {
  const band = rationBandForLevel(rules, level);
  return {
    minBreaks: Math.max(0, Math.ceil(band.minBreaksPerDrop * levelDrops)),
    maxBreaks: Math.floor(band.maxBreaksPerDrop * levelDrops),
  };
}

export interface RationJudgment {
  readonly balanced: boolean;
  /** Distance from the band in breaks-per-drop; 0 when balanced. */
  readonly deviation: number;
}

export function rationLevelJudgment(
  rules: RationRules,
  level: number,
  levelBreaks: number,
  levelDrops: number,
): RationJudgment {
  const ratio = levelDrops <= 0 ? 0 : levelBreaks / levelDrops;
  const band = rationBandForLevel(rules, level);
  if (ratio >= band.minBreaksPerDrop && ratio <= band.maxBreaksPerDrop) {
    return { balanced: true, deviation: 0 };
  }
  return {
    balanced: false,
    deviation: ratio < band.minBreaksPerDrop
      ? band.minBreaksPerDrop - ratio
      : ratio - band.maxBreaksPerDrop,
  };
}

/** Entropy gained for missing the band by `deviation` breaks-per-drop. */
export function rationEntropyGain(rules: RationRules, deviation: number): number {
  if (deviation <= 0) return 0;
  const gained = rules.entropyMissBase + Math.floor(deviation / rules.entropyPerDeviationUnit);
  return Math.min(rules.maxEntropyGainPerLevel, gained);
}

/**
 * What the next Ration check will judge, derived from state alone.
 *
 * @remarks
 * A check runs on the first future drop where the window holds a full
 * `rollingWindowDrops` entries and the running drop count is a multiple of
 * `checkpointDrops`. `locked` is the part of today's window that is still in
 * the window at that check; `leaving` rolls off before it. `need` is how many
 * breaks the drops up to and including the check must supply together.
 */
export interface RationForecast {
  /** Drops until the next check, counting the next drop as 1. */
  readonly dropsUntilCheck: number;
  /** The window is not yet full, so the first check is still being built toward. */
  readonly building: boolean;
  readonly locked: number;
  readonly leaving: number;
  /** How many of the oldest ledger entries make up `leaving`; the newest `length - leavingDrops` make up `locked`. */
  readonly leavingDrops: number;
  readonly need: { readonly min: number; readonly max: number };
  /** The level in force when the check runs. */
  readonly level: number;
  /** `locked` already exceeds the band's upper bound, so the next check cannot pass. */
  readonly doomed: boolean;
}

export function rationForecast(
  rules: RationRules,
  level: number,
  history: readonly number[],
  dropCount: number,
): RationForecast {
  const window = rules.rollingWindowDrops;
  const interval = rules.checkpointDrops;
  const length = history.length;
  // Warmup drops do not enter the ledger, so only drops past it add entries.
  const warmupLeft = Math.max(0, rules.warmupDrops - dropCount);
  const added = (drops: number): number => Math.max(0, drops - warmupLeft);
  let dropsUntilCheck = 1;
  while (length + added(dropsUntilCheck) < window || (dropCount + dropsUntilCheck) % interval !== 0) {
    dropsUntilCheck++;
  }
  const keep = Math.max(0, window - added(dropsUntilCheck));
  const total = history.reduce((sum, breaks) => sum + breaks, 0);
  const locked = keep === 0 ? 0 : history.slice(-keep).reduce((sum, breaks) => sum + breaks, 0);
  const { minBreaks, maxBreaks } = rationBreakBand(rules, level, window);
  return {
    dropsUntilCheck,
    building: length < window,
    locked,
    leaving: total - locked,
    leavingDrops: Math.max(0, length - keep),
    need: { min: Math.max(0, minBreaks - locked), max: maxBreaks - locked },
    level,
    doomed: maxBreaks - locked < 0,
  };
}

/**
 * Points a balanced check pays when it is the `streak`-th consecutive one.
 *
 * @remarks
 * `base` is the balanced bonus every pass earns; `extra` is the streak bonus on
 * top, zero for the first pass. The two sum to at most `streakCap`.
 */
export function rationPassBonus(
  rules: RationRules,
  streak: number,
): { readonly base: number; readonly extra: number } {
  const total = Math.min(
    rules.streakCap,
    rules.balancedLevelBonus + rules.streakStep * Math.max(0, streak - 1),
  );
  return { base: rules.balancedLevelBonus, extra: Math.max(0, total - rules.balancedLevelBonus) };
}

export type RationLaneOutcomeKind = 'open' | 'doomed' | 'pass' | 'miss-low' | 'miss-high';

export interface RationLaneOutcome {
  readonly kind: RationLaneOutcomeKind;
  /** Entropy after the drop; unchanged unless the drop is itself the check. */
  readonly entropyAfter: number;
  readonly endsRun: boolean;
  /** Total bonus points the drop pays; only a passing check pays any. */
  readonly pointsAwarded: number;
  /** The balanced streak after the drop. */
  readonly streakAfter: number;
}

/** What a drop that breaks `breaks` discs does, given the forecast it is played into. */
export function rationLaneOutcome(
  rules: RationRules,
  forecast: RationForecast,
  breaks: number,
  entropy: number,
  streak: number,
): RationLaneOutcome {
  if (forecast.dropsUntilCheck > 1) {
    return {
      kind: breaks > forecast.need.max ? 'doomed' : 'open',
      entropyAfter: entropy,
      endsRun: false,
      pointsAwarded: 0,
      streakAfter: streak,
    };
  }
  const total = forecast.locked + breaks;
  const judgment = rationLevelJudgment(rules, forecast.level, total, rules.rollingWindowDrops);
  if (judgment.balanced) {
    const { base, extra } = rationPassBonus(rules, streak + 1);
    return {
      kind: 'pass',
      entropyAfter: Math.max(0, entropy - rules.entropyRecoveryPerLevel),
      endsRun: false,
      pointsAwarded: base + extra,
      streakAfter: streak + 1,
    };
  }
  const entropyAfter = Math.min(
    rules.entropyThreshold,
    entropy + rationEntropyGain(rules, judgment.deviation),
  );
  return {
    kind: breaks < forecast.need.min ? 'miss-low' : 'miss-high',
    entropyAfter,
    endsRun: entropyAfter >= rules.entropyThreshold,
    pointsAwarded: 0,
    streakAfter: 0,
  };
}
