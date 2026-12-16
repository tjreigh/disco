import { GameEngine, type TurnResult } from './engine.js';
import { CLASSIC_RULES } from './modes/classic.js';
import { DiscKind, type Board, type Disc } from './model.js';
import { parseSaveGame, serializeBoard, type SaveGameV1, type SavedBoard, type SavedDisc } from './save.js';
import { GamePhase, type GameState } from './state.js';
import { GAME_OVER_REASONS, type GameOverReason } from './turn-types.js';
import { CLASSIC_ENGINE_ID } from './classic-engine-identity.js';

export const CLASSIC_RECORDING_VERSION = 1 as const;
export const MAX_RECORDING_TURNS = 100_000;
export const MAX_RECORDING_BYTES = 32 * 1024 * 1024;

export interface ClassicObservation {
  readonly board: SavedBoard;
  readonly currentDisc: SavedDisc;
  readonly nextDisc: SavedDisc;
  readonly score: number;
  readonly dropCount: number;
  readonly level: number;
  readonly turnsPerLevel: number;
  readonly turnsRemaining: number;
}

export interface ClassicCheckpoint {
  readonly board: SavedBoard;
  readonly score: number;
  readonly dropCount: number;
  readonly level: number;
  readonly turnsPerLevel: number;
  readonly turnsRemaining: number;
  readonly gameOver: boolean;
  readonly gameOverReason: GameOverReason | null;
}

export interface ClassicRecordedTurn {
  readonly sequence: number;
  readonly lane: number;
  readonly before: ClassicObservation;
  readonly after: ClassicCheckpoint;
}

export interface ClassicRecording {
  readonly version: typeof CLASSIC_RECORDING_VERSION;
  readonly recordingId: string;
  readonly modeId: 'classic';
  readonly rulesVersion: number;
  readonly engineId: string;
  readonly baseline: { readonly kind: 'new'; readonly seed: number; readonly turnIndex: 0 }
    | { readonly kind: 'save'; readonly save: SaveGameV1; readonly turnIndex: number };
  readonly turns: readonly ClassicRecordedTurn[];
  readonly status: 'in-progress' | 'completed' | 'abandoned';
}

export type ClassicReplayResult =
  | { readonly ok: true; readonly recording: ClassicRecording; readonly final: ClassicCheckpoint }
  | { readonly ok: false; readonly error: 'invalid-recording' | 'unsupported-version' | 'unsupported-engine' | 'invalid-baseline' | 'invalid-turn' | 'observation-mismatch' | 'checkpoint-mismatch' | 'invalid-status'; readonly turnIndex: number | null };

/** Capture before calling drop, while only the visible queue is exposed. */
export function classicObservation(state: GameState): ClassicObservation {
  return {
    board: classicBoard(state.board), currentDisc: classicDisc(state.currentDisc), nextDisc: classicDisc(state.nextDisc),
    score: state.score, dropCount: state.dropCount, level: state.level,
    turnsPerLevel: state.turnsPerLevel, turnsRemaining: state.turnsRemaining,
  };
}

/** Capture the actual post-turn state, including terminal turns that cannot be saved. */
export function classicCheckpoint(state: GameState, result?: TurnResult): ClassicCheckpoint {
  return {
    board: classicBoard(state.board), score: state.score, dropCount: state.dropCount,
    level: state.level, turnsPerLevel: state.turnsPerLevel, turnsRemaining: state.turnsRemaining,
    gameOver: state.phase === GamePhase.GameOver,
    gameOverReason: result?.gameOverReason ?? null,
  };
}

function classicDisc(disc: Disc): SavedDisc { return { value: disc.value, kind: disc.kind }; }
function classicBoard(board: Board): SavedBoard { return serializeBoard(board).map(row => row.map(cell => cell ? { value: cell.value, kind: cell.kind } : null)); }

function object(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function keys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === expected.length && expected.every(key => Object.hasOwn(value, key));
}
function uint(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}
function disc(value: unknown): value is SavedDisc {
  return object(value) && keys(value, ['value', 'kind']) && uint(value.value, 7) && value.value >= 1
    && Object.values(DiscKind).some(kind => kind === value.kind);
}
function board(value: unknown): value is SavedBoard {
  return Array.isArray(value) && value.length === 7 && value.every(row =>
    Array.isArray(row) && row.length === 7 && row.every(cell => cell === null || disc(cell)));
}
function counters(value: Record<string, unknown>): boolean {
  return uint(value.score) && uint(value.dropCount) && uint(value.level) && value.level > 0
    && uint(value.turnsPerLevel) && value.turnsPerLevel > 0 && uint(value.turnsRemaining)
    && value.turnsRemaining <= value.turnsPerLevel;
}
function observation(value: unknown): value is ClassicObservation {
  return object(value) && keys(value, ['board', 'currentDisc', 'nextDisc', 'score', 'dropCount', 'level', 'turnsPerLevel', 'turnsRemaining'])
    && board(value.board) && disc(value.currentDisc) && disc(value.nextDisc) && counters(value);
}
function checkpoint(value: unknown): value is ClassicCheckpoint {
  return object(value) && keys(value, ['board', 'score', 'dropCount', 'level', 'turnsPerLevel', 'turnsRemaining', 'gameOver', 'gameOverReason'])
    && board(value.board) && counters(value) && typeof value.gameOver === 'boolean'
    && (value.gameOverReason === null || GAME_OVER_REASONS.some(reason => reason === value.gameOverReason))
    && (value.gameOver || value.gameOverReason === null);
}

/** Parse bounded JSON and replay under this exact engine implementation. */
export function validateClassicRecording(value: unknown): ClassicReplayResult {
  const fail = (error: Exclude<ClassicReplayResult, { ok: true }>['error'], turnIndex: number | null = null): ClassicReplayResult => ({ ok: false, error, turnIndex });
  if (typeof value === 'string') {
    if (value.length > MAX_RECORDING_BYTES || new TextEncoder().encode(value).length > MAX_RECORDING_BYTES) return fail('invalid-recording');
    try { value = JSON.parse(value) as unknown; } catch { return fail('invalid-recording'); }
  } else {
    try {
      const encoded = JSON.stringify(value);
      if (!encoded || encoded.length > MAX_RECORDING_BYTES || new TextEncoder().encode(encoded).length > MAX_RECORDING_BYTES) return fail('invalid-recording');
      value = JSON.parse(encoded) as unknown;
    } catch { return fail('invalid-recording'); }
  }
  if (!object(value)) return fail('invalid-recording');
  if (value.version !== CLASSIC_RECORDING_VERSION) return fail('unsupported-version');
  if (value.engineId !== CLASSIC_ENGINE_ID) return fail('unsupported-engine');
  if (!keys(value, ['version', 'recordingId', 'modeId', 'rulesVersion', 'engineId', 'baseline', 'turns', 'status'])
    || typeof value.recordingId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value.recordingId)
    || value.modeId !== 'classic' || value.rulesVersion !== CLASSIC_RULES.version
    || !Array.isArray(value.turns) || value.turns.length > MAX_RECORDING_TURNS
    || (value.status !== 'in-progress' && value.status !== 'completed' && value.status !== 'abandoned')
    || !object(value.baseline)) return fail('invalid-recording');

  let engine: GameEngine;
  let baseline: ClassicRecording['baseline'];
  if (value.baseline.kind === 'new' && keys(value.baseline, ['kind', 'seed', 'turnIndex'])
    && uint(value.baseline.seed, 0xffff_ffff) && value.baseline.turnIndex === 0) {
    baseline = { kind: 'new', seed: value.baseline.seed, turnIndex: 0 };
    engine = new GameEngine({ rules: CLASSIC_RULES, seed: baseline.seed });
  } else if (value.baseline.kind === 'save' && keys(value.baseline, ['kind', 'save', 'turnIndex'])) {
    const save = parseSaveGame(value.baseline.save, CLASSIC_RULES);
    if (!save || !uint(value.baseline.turnIndex) || value.baseline.turnIndex !== save.state.dropCount) return fail('invalid-baseline');
    baseline = { kind: 'save', save, turnIndex: value.baseline.turnIndex };
    engine = new GameEngine({ rules: CLASSIC_RULES, seed: save.generation.seed });
    engine.loadSave(save, CLASSIC_RULES);
  } else return fail('invalid-baseline');

  const turns: ClassicRecordedTurn[] = [];
  let final = classicCheckpoint(engine.state);
  for (let index = 0; index < value.turns.length; index++) {
    const item: unknown = value.turns[index];
    const turnIndex = baseline.turnIndex + index;
    if (!object(item) || !keys(item, ['sequence', 'lane', 'before', 'after'])
      || item.sequence !== index + 1 || !uint(item.lane, 6)
      || !observation(item.before) || !checkpoint(item.after)) return fail('invalid-turn', turnIndex);
    if (JSON.stringify(classicObservation(engine.state)) !== JSON.stringify(canonicalObservation(item.before))) return fail('observation-mismatch', turnIndex);
    const result = engine.drop(item.lane);
    if (!result.accepted) return fail('invalid-turn', turnIndex);
    final = classicCheckpoint(engine.state, result);
    if (JSON.stringify(final) !== JSON.stringify(canonicalCheckpoint(item.after))) return fail('checkpoint-mismatch', turnIndex);
    turns.push({ sequence: index + 1, lane: item.lane, before: canonicalObservation(item.before), after: canonicalCheckpoint(item.after) });
  }
  if ((value.status === 'completed') !== final.gameOver) return fail('invalid-status', baseline.turnIndex + turns.length);
  return { ok: true, recording: { version: CLASSIC_RECORDING_VERSION, recordingId: value.recordingId, modeId: 'classic', rulesVersion: CLASSIC_RULES.version, engineId: CLASSIC_ENGINE_ID, baseline, turns, status: value.status }, final };
}

// Reconstruct fields so object key order in untrusted JSON cannot affect equality.
function canonicalObservation(value: ClassicObservation): ClassicObservation {
  return { board: canonicalBoard(value.board), currentDisc: canonicalDisc(value.currentDisc), nextDisc: canonicalDisc(value.nextDisc), score: value.score, dropCount: value.dropCount, level: value.level, turnsPerLevel: value.turnsPerLevel, turnsRemaining: value.turnsRemaining };
}
function canonicalCheckpoint(value: ClassicCheckpoint): ClassicCheckpoint {
  return { board: canonicalBoard(value.board), score: value.score, dropCount: value.dropCount, level: value.level, turnsPerLevel: value.turnsPerLevel, turnsRemaining: value.turnsRemaining, gameOver: value.gameOver, gameOverReason: value.gameOverReason };
}
function canonicalDisc(value: SavedDisc): SavedDisc { return { value: value.value, kind: value.kind }; }
function canonicalBoard(value: SavedBoard): SavedBoard { return value.map(row => row.map(cell => cell ? canonicalDisc(cell) : null)); }
