import { describe, expect, test } from 'vitest';
import { CLASSIC_ENGINE_ID } from '../../game/classic-engine-identity.js';
import { CLASSIC_RECORDING_VERSION, classicCheckpoint, classicObservation, validateClassicRecording } from '../../game/classic-recording.js';
import type { ClassicRecordedTurn, ClassicRecording } from '../../game/classic-recording.js';
import { GameEngine } from '../../game/engine.js';
import { StepKind } from '../../game/events.js';
import { CLASSIC_RULES } from '../../game/modes/classic.js';
import { DiscKind } from '../../game/model.js';
import { GamePhase } from '../../game/state.js';

function recording(engine: GameEngine, baseline: ClassicRecording['baseline'], count: number): { recording: ClassicRecording; pushed: boolean } {
  const turns: ClassicRecordedTurn[] = [];
  let pushed = false;
  for (let index = 0; index < count && engine.state.phase !== GamePhase.GameOver; index++) {
    const open = engine.state.board[0]!.map((cell, lane) => cell === null ? lane : -1).filter(lane => lane >= 0);
    if (!open.length) break;
    const lane = open[index % open.length]!;
    const before = classicObservation(engine.state);
    const result = engine.drop(lane);
    expect(result.accepted).toBe(true);
    pushed ||= result.steps.some(step => step.kind === StepKind.Push);
    turns.push({ sequence: turns.length + 1, lane, before, after: classicCheckpoint(engine.state, result) });
  }
  return { pushed, recording: { version: CLASSIC_RECORDING_VERSION, recordingId: 'test-run', modeId: 'classic', rulesVersion: CLASSIC_RULES.version, engineId: CLASSIC_ENGINE_ID, baseline, turns, status: engine.state.phase === GamePhase.GameOver ? 'completed' : 'in-progress' } };
}

function full(seed = 123, count = 200) {
  return recording(new GameEngine({ rules: CLASSIC_RULES, seed }), { kind: 'new', seed, turnIndex: 0 }, count);
}

describe('Classic recording replay', () => {
  test('captures only the visible discs and independent board values', () => {
    const engine = new GameEngine({ rules: CLASSIC_RULES, seed: 44 });
    const observation = classicObservation(engine.state);
    expect(observation.currentDisc).toEqual({ value: engine.state.currentDisc.value, kind: engine.state.currentDisc.kind });
    expect(observation.nextDisc).toEqual({ value: engine.state.nextDisc.value, kind: engine.state.nextDisc.kind });
    expect(observation.board).toEqual(Array.from({ length: 7 }, () => Array(7).fill(null)));
    expect(Object.keys(observation)).not.toContain('generation');
    engine.drop(0);
    expect(observation.board).toEqual(Array.from({ length: 7 }, () => Array(7).fill(null)));
  });

  test('replays many independent seeds without mutating their inputs', () => {
    for (let seed = 0; seed < 40; seed++) {
      const run = full(seed, 70).recording;
      const original = JSON.stringify(run);
      expect(validateClassicRecording(run).ok, `seed ${seed}`).toBe(true);
      expect(JSON.stringify(run)).toBe(original);
    }
  });

  test('reconstructs a full seeded game including a level push and terminal turn', () => {
    const run = full();
    expect(run.pushed).toBe(true);
    expect(run.recording.status).toBe('completed');
    const result = validateClassicRecording(JSON.stringify(run.recording));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.recording.turns).toEqual(run.recording.turns);
      expect(result.final.gameOver).toBe(true);
    }
  });

  test('restores a partial save and continues across a level push', () => {
    const engine = new GameEngine({ rules: CLASSIC_RULES, seed: 123 });
    recording(engine, { kind: 'new', seed: 123, turnIndex: 0 }, 2);
    const save = engine.exportSave({ savedAt: 1 });
    const run = recording(engine, { kind: 'save', save, turnIndex: save.state.dropCount }, 100);
    expect(run.pushed).toBe(true);
    expect(validateClassicRecording(run.recording).ok).toBe(true);
  });

  test('reports the first tampered observation or checkpoint and rejects unsupported builds', () => {
    const run = full(456, 5).recording;
    const badBefore = structuredClone(run);
    badBefore.turns[1]!.before.board[0]![0] = { value: 1, kind: DiscKind.Numbered };
    expect(validateClassicRecording(badBefore)).toMatchObject({ ok: false, error: 'observation-mismatch', turnIndex: 1 });
    const badAfter = structuredClone(run);
    (badAfter.turns[1]!.after as { score: number }).score++;
    expect(validateClassicRecording(badAfter)).toMatchObject({ ok: false, error: 'checkpoint-mismatch', turnIndex: 1 });
    expect(validateClassicRecording({ ...run, version: 99 })).toMatchObject({ ok: false, error: 'unsupported-version' });
    expect(validateClassicRecording({ ...run, engineId: 'sha256:unknown' })).toMatchObject({ ok: false, error: 'unsupported-engine' });
  });

  test('rejects invalid actions, sequences, saves, and status', () => {
    const run = full(789, 5).recording;
    expect(validateClassicRecording({ ...run, turns: [{ ...run.turns[0], lane: 7 }] })).toMatchObject({ ok: false, error: 'invalid-turn', turnIndex: 0 });
    expect(validateClassicRecording({ ...run, turns: [{ ...run.turns[0], sequence: 2 }] })).toMatchObject({ ok: false, error: 'invalid-turn', turnIndex: 0 });
    expect(validateClassicRecording({ ...run, baseline: { kind: 'save', turnIndex: 0, save: {} } })).toMatchObject({ ok: false, error: 'invalid-baseline' });
    expect(validateClassicRecording({ ...run, status: 'completed' })).toMatchObject({ ok: false, error: 'invalid-status' });
    expect(validateClassicRecording('{')).toMatchObject({ ok: false, error: 'invalid-recording' });
  });

  test('rejects a legal-numbered lane when the engine rejects the drop', () => {
    const engine = new GameEngine({ rules: CLASSIC_RULES, seed: 4 });
    const save = engine.exportSave({ savedAt: 0 });
    for (const row of save.state.board) row[0] = { value: 7, kind: DiscKind.DoubleCracked };
    engine.loadSave(save, CLASSIC_RULES);
    const before = classicObservation(engine.state);
    const after = classicCheckpoint(engine.state);
    const run: ClassicRecording = { version: 1, recordingId: 'blocked', modeId: 'classic', rulesVersion: CLASSIC_RULES.version, engineId: CLASSIC_ENGINE_ID, baseline: { kind: 'save', save, turnIndex: 0 }, turns: [{ sequence: 1, lane: 0, before, after }], status: 'in-progress' };
    expect(validateClassicRecording(run)).toMatchObject({ ok: false, error: 'invalid-turn', turnIndex: 0 });
  });
});
