import { expect, test } from '@playwright/test';

test('persists account-scoped recording decisions with atomic revision checks', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const queuePath = '/dist/platform/classic-recording-queue.js';
    const enginePath = '/dist/game/engine.js';
    const classicPath = '/dist/game/modes/classic.js';
    const capturePath = '/dist/game/classic-recording.js';
    const identityPath = '/dist/game/classic-engine-identity.js';
    const { ClassicRecordingQueue } = await import(queuePath);
    const { GameEngine } = await import(enginePath);
    const { CLASSIC_RULES } = await import(classicPath);
    const { classicObservation, classicCheckpoint, validateClassicRecording } = await import(capturePath);
    const { CLASSIC_ENGINE_ID } = await import(identityPath);
    const account = 'queue-test-owner';
    const other = 'queue-test-other';
    const id = `queue-${crypto.randomUUID()}`;
    const engine = new GameEngine({ rules: CLASSIC_RULES, seed: 19 });
    const recording = { version: 1, recordingId: id, modeId: 'classic', rulesVersion: CLASSIC_RULES.version, engineId: CLASSIC_ENGINE_ID, baseline: { kind: 'new', seed: 19, turnIndex: 0 }, turns: [], status: 'in-progress' };
    const queue = await ClassicRecordingQueue.open();
    await queue.create(account, recording, { sourceRevision: 'a'.repeat(40), gameArtifactId: `sha256:${'b'.repeat(64)}`, compilerVersion: '5', buildNodeVersion: 'v24', browserRuntime: 'test' });
    const before = classicObservation(engine.state);
    const drop = engine.drop(3);
    const turn = { sequence: 1, lane: 3, before, after: classicCheckpoint(engine.state, drop) };
    const parallel = await Promise.allSettled([
      queue.append(account, id, 0, turn),
      queue.append(account, id, 0, turn),
    ]);
    const ownerEntries = await queue.list(account);
    const otherEntries = await queue.list(other);
    const validReplay = validateClassicRecording(ownerEntries[0].recording).ok;
    let invalidAckRejected = false;
    try { await queue.acknowledge(account, id, 1, 2); } catch { invalidAckRejected = true; }
    await queue.acknowledge(account, id, 1, 1);
    queue.close();
    const reopened = await ClassicRecordingQueue.open();
    const persisted = await reopened.list(account);
    await reopened.remove(other, id);
    const afterOtherRemoval = await reopened.list(account);
    await reopened.remove(account, id);
    reopened.close();
    return { statuses: parallel.map(value => value.status), count: ownerEntries.length, otherCount: otherEntries.length, validReplay, invalidAckRejected, ack: persisted[0].acknowledgedTurns, revision: persisted[0].revision, afterOtherRemoval: afterOtherRemoval.length };
  });
  expect(result.statuses.sort()).toEqual(['fulfilled', 'rejected']);
  expect(result).toMatchObject({ count: 1, otherCount: 0, validReplay: true, invalidAckRejected: true, ack: 1, revision: 2, afterOtherRemoval: 1 });
});
