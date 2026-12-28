import { describe, expect, test, vi } from 'vitest';
import { CLASSIC_ENGINE_ID } from '../../game/classic-engine-identity.js';
import { classicCheckpoint, classicObservation } from '../../game/classic-recording.js';
import type { ClassicRecordedTurn, ClassicRecording } from '../../game/classic-recording.js';
import { GameEngine } from '../../game/engine.js';
import { CLASSIC_RULES } from '../../game/modes/classic.js';
import type { PutRecordingRequest } from '../../platform/api-client.js';
import type { QueuedClassicRecording } from '../../platform/classic-recording-queue.js';
import { ClassicRecordingSync } from '../../platform/classic-recording-sync.js';

const provenance = { sourceRevision: 'a'.repeat(40), gameArtifactId: `sha256:${'b'.repeat(64)}`, compilerVersion: '5', buildNodeVersion: 'v24', browserRuntime: 'test' };

function entry(count: number, status: ClassicRecording['status'] = 'in-progress'): QueuedClassicRecording {
  const engine = new GameEngine({ rules: CLASSIC_RULES, seed: 2 });
  const before = classicObservation(engine.state);
  const result = engine.drop(1);
  const after = classicCheckpoint(engine.state, result);
  const turns: ClassicRecordedTurn[] = Array.from({ length: count }, (_, i) => ({ sequence: i + 1, lane: 1, before, after }));
  return { accountId: 'owner', provenance, revision: 0, acknowledgedTurns: 0, acknowledgedStatus: null, recording: { version: 1, recordingId: 'game', modeId: 'classic', rulesVersion: CLASSIC_RULES.version, engineId: CLASSIC_ENGINE_ID, baseline: { kind: 'new', seed: 2, turnIndex: 0 }, turns, status } };
}
function setup(initial: QueuedClassicRecording) {
  let stored = initial;
  const queue = {
    list: vi.fn(async (account: string) => account === stored.accountId ? [stored] : []),
    acknowledge: vi.fn(async (_account: string, _id: string, revision: number, turns: number, status: 'completed' | 'abandoned' | null = null) => {
      if (stored.revision !== revision) throw new Error('revision conflict');
      stored = { ...stored, revision: revision + 1, acknowledgedTurns: turns, acknowledgedStatus: status ?? stored.acknowledgedStatus };
      return stored;
    }),
  };
  const api = { putRecording: vi.fn(async (_id: string, body: PutRecordingRequest) => ({ turnCount: body.expectedTurnCount, status: body.status })) };
  return { queue, api, get: () => stored, change: (next: QueuedClassicRecording) => { stored = next; } };
}

describe('Classic recording sync', () => {
  test('uploads ordered batches and separately confirms terminal status', async () => {
    const state = setup(entry(40, 'completed'));
    await new ClassicRecordingSync(state.queue, state.api).flush('owner', () => true);
    expect(state.api.putRecording.mock.calls.map(([, body]) => [body.expectedAccountId, body.turns.length, body.status])).toEqual([
      ['owner', 32, 'in-progress'], ['owner', 8, 'completed'],
    ]);
    expect(state.get()).toMatchObject({ acknowledgedTurns: 40, acknowledgedStatus: 'completed' });
  });

  test('leaves the cursor unchanged on failure and retries the same batch', async () => {
    const state = setup(entry(2));
    state.api.putRecording.mockRejectedValueOnce(new Error('offline'));
    const sync = new ClassicRecordingSync(state.queue, state.api);
    await expect(sync.flush('owner', () => true)).rejects.toThrow('offline');
    expect(state.get().acknowledgedTurns).toBe(0);
    await sync.flush('owner', () => true);
    expect(state.api.putRecording.mock.calls[0]![1]).toEqual(state.api.putRecording.mock.calls[1]![1]);
    expect(state.get().acknowledgedTurns).toBe(2);
  });

  test('does not acknowledge a response after the signed-in account changes', async () => {
    const state = setup(entry(1));
    let current = true;
    state.api.putRecording.mockImplementationOnce(async (_id, body) => {
      current = false;
      return { turnCount: body.expectedTurnCount, status: body.status };
    });
    await new ClassicRecordingSync(state.queue, state.api).flush('owner', () => current);
    expect(state.get().acknowledgedTurns).toBe(0);
  });

  test('acknowledges a completed upload even if another turn is saved while the request is in flight', async () => {
    const state = setup(entry(1));
    state.api.putRecording.mockImplementationOnce(async (_id, body) => {
      const current = state.get();
      const second = { ...current.recording.turns[0]!, sequence: 2 };
      state.change({ ...current, revision: current.revision + 1, recording: { ...current.recording, turns: [...current.recording.turns, second] } });
      return { turnCount: body.expectedTurnCount, status: body.status };
    });
    await new ClassicRecordingSync(state.queue, state.api).flush('owner', () => true);
    expect(state.api.putRecording).toHaveBeenCalledTimes(2);
    expect(state.get().acknowledgedTurns).toBe(2);
  });

  test('rejects an unexpected server cursor without losing queued data', async () => {
    const state = setup(entry(1));
    state.api.putRecording.mockResolvedValueOnce({ turnCount: 99, status: 'in-progress' });
    await expect(new ClassicRecordingSync(state.queue, state.api).flush('owner', () => true)).rejects.toThrow('cursor conflict');
    expect(state.get().acknowledgedTurns).toBe(0);
  });

  test('queues a later flush after an in-flight upload completes', async () => {
    const state = setup(entry(1));
    let release: (() => void) | undefined;
    const held = new Promise<void>(resolve => { release = resolve; });
    state.api.putRecording.mockImplementationOnce(async (_id, body) => {
      await held;
      return { turnCount: body.expectedTurnCount, status: body.status };
    });
    const sync = new ClassicRecordingSync(state.queue, state.api);
    const first = sync.flush('owner', () => true);
    await vi.waitFor(() => expect(state.api.putRecording).toHaveBeenCalledOnce());
    const later = Array.from({ length: 20 }, () => sync.flush('owner', () => true));
    release!();
    await Promise.all([first, ...later]);
    expect(state.api.putRecording).toHaveBeenCalledOnce();
    expect(state.get().acknowledgedTurns).toBe(1);
  });
});
