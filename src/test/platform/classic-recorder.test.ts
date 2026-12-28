import { describe, expect, test, vi } from 'vitest';
import { classicCheckpoint, classicObservation, validateClassicRecording } from '../../game/classic-recording.js';
import type { ClassicRecordedTurn, ClassicRecording } from '../../game/classic-recording.js';
import { GameEngine } from '../../game/engine.js';
import { CLASSIC_RULES } from '../../game/modes/classic.js';
import { ClassicRecorder } from '../../platform/classic-recorder.js';
import type { QueuedClassicRecording } from '../../platform/classic-recording-queue.js';
import type { RecordingProvenance } from '../../platform/recording-provenance.js';

const provenance = { sourceRevision: 'a'.repeat(40), gameArtifactId: `sha256:${'b'.repeat(64)}`, compilerVersion: '5', buildNodeVersion: 'v24', browserRuntime: 'test' };

function fixture() {
  const entries = new Map<string, QueuedClassicRecording>();
  const queue = {
    create: vi.fn(async (accountId: string, recording: ClassicRecording, info: RecordingProvenance) => {
      entries.set(recording.recordingId, { accountId, recording, provenance: info, revision: 0, acknowledgedTurns: 0, acknowledgedStatus: null });
    }),
    list: vi.fn(async (accountId: string) => [...entries.values()].filter(entry => entry.accountId === accountId)),
    append: vi.fn(async (_account: string, id: string, revision: number, turn: ClassicRecordedTurn) => {
      const entry = entries.get(id)!;
      if (entry.revision !== revision) throw new Error('conflict');
      const next: QueuedClassicRecording = { ...entry, revision: revision + 1, recording: { ...entry.recording, turns: [...entry.recording.turns, turn], status: turn.after.gameOver ? 'completed' : 'in-progress' } };
      entries.set(id, next);
      return next;
    }),
    abandon: vi.fn(async (_account: string, id: string, revision: number) => {
      const entry = entries.get(id)!;
      const next: QueuedClassicRecording = { ...entry, revision: revision + 1, recording: { ...entry.recording, status: 'abandoned' } };
      entries.set(id, next);
      return next;
    }),
  };
  const sync = { flush: vi.fn(async () => {}) };
  return { entries, queue, sync, recorder: new ClassicRecorder(queue, sync) };
}
function decision(engine: GameEngine, lane: number) {
  const before = classicObservation(engine.state);
  const result = engine.drop(lane);
  return { lane, before, after: classicCheckpoint(engine.state, result) };
}

describe('Classic recorder', () => {
  test('persists decisions in order before scheduling uploads and creates a replayable branch', async () => {
    const { recorder, entries, queue, sync } = fixture();
    const engine = new GameEngine({ rules: CLASSIC_RULES, seed: 7 });
    recorder.start('owner', engine.exportSave(), provenance, () => true);
    recorder.capture(decision(engine, 0));
    recorder.capture(decision(engine, 1));
    recorder.stop();
    await vi.waitFor(() => expect(queue.abandon).toHaveBeenCalledOnce());
    const saved = [...entries.values()][0]!;
    expect(saved.recording.turns.map(turn => turn.sequence)).toEqual([1, 2]);
    expect(saved.recording.status).toBe('abandoned');
    expect(validateClassicRecording(saved.recording).ok).toBe(true);
    expect(sync.flush).toHaveBeenCalled();
    expect(queue.append.mock.invocationCallOrder[0]).toBeLessThan(sync.flush.mock.invocationCallOrder[0]!);
  });

  test('starts resumed games from their exact save rather than joining an unrelated history', async () => {
    const { recorder, entries, queue } = fixture();
    const engine = new GameEngine({ rules: CLASSIC_RULES, seed: 8 });
    decision(engine, 0);
    const save = engine.exportSave();
    recorder.start('owner', save, provenance, () => true);
    recorder.capture(decision(engine, 1));
    await vi.waitFor(() => expect(queue.append).toHaveBeenCalledOnce());
    const recording = [...entries.values()][0]!.recording;
    expect(recording.baseline.kind).toBe('save');
    expect(recording.baseline.turnIndex).toBe(1);
    expect(validateClassicRecording(recording).ok).toBe(true);
  });

  test('stops accepting new decisions when the account changes', async () => {
    const { recorder, queue } = fixture();
    const engine = new GameEngine({ rules: CLASSIC_RULES, seed: 9 });
    let current = true;
    recorder.start('owner', engine.exportSave(), provenance, () => current);
    current = false;
    recorder.capture(decision(engine, 1));
    await vi.waitFor(() => expect(queue.create).toHaveBeenCalledOnce());
    expect(queue.append).not.toHaveBeenCalled();
  });

  test('surfaces a storage error and stops recording subsequent turns', async () => {
    const { recorder, queue } = fixture();
    const engine = new GameEngine({ rules: CLASSIC_RULES, seed: 3 });
    queue.create.mockRejectedValueOnce(new Error('storage unavailable'));
    recorder.start('owner', engine.exportSave(), provenance, () => true);
    recorder.capture(decision(engine, 0));
    await vi.waitFor(() => expect(recorder.getState()).toBe('error'));
    recorder.capture(decision(engine, 1));
    expect(queue.append).not.toHaveBeenCalled();
    await recorder.retry('owner', () => true);
    expect(recorder.getState()).toBe('error');
    recorder.clearStorageError();
    expect(recorder.getState()).toBe('idle');
  });

  test('stops on a decision that does not replay and never persists the mismatch', async () => {
    const { recorder, queue } = fixture();
    const engine = new GameEngine({ rules: CLASSIC_RULES, seed: 10 });
    recorder.start('owner', engine.exportSave(), provenance, () => true);
    const invalid = decision(engine, 1);
    recorder.capture({ ...invalid, after: { ...invalid.after, score: invalid.after.score + 1 } });
    await vi.waitFor(() => expect(recorder.getState()).toBe('error'));
    expect(queue.append).not.toHaveBeenCalled();
  });
});
