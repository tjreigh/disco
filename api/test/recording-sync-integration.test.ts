import { afterEach, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import { buildApp } from '../src/app.js';
import { Repositories } from '../src/db/repositories.js';
import { createTestConfig, createTestDb } from './helpers.js';
import { GameEngine } from '../../src/game/engine.js';
import { CLASSIC_RULES } from '../../src/game/modes/classic.js';
import { CLASSIC_ENGINE_ID } from '../../src/game/classic-engine-identity.js';
import { classicObservation, classicCheckpoint, validateClassicRecording } from '../../src/game/classic-recording.js';
import type { ClassicRecording } from '../../src/game/classic-recording.js';
import { ClassicRecordingSync } from '../../src/platform/classic-recording-sync.js';
import type { PutRecordingRequest } from '../../src/platform/api-client.js';
import type { QueuedClassicRecording } from '../../src/platform/classic-recording-queue.js';

let db: Database.Database;
let app: FastifyInstance;
afterEach(async () => { await app?.close(); db?.close(); });

it('retries an accepted upload after a lost response without duplicating the turn', async () => {
  db = createTestDb();
  const repos = new Repositories(db);
  const account = repos.findOrCreateAccountForIdentity({ issuer: 'https://example.com', subject: 'sync-user', email: null, emailVerified: false, providerName: 'test', displayName: null });
  repos.createSession(account.id, 'test-token', new Date(Date.now() + 60_000));
  app = await buildApp(createTestConfig({ recordingAccountId: account.id }), db);

  const engine = new GameEngine({ rules: CLASSIC_RULES, seed: 42 });
  const before = classicObservation(engine.state);
  const result = engine.drop(3);
  const recording: ClassicRecording = {
    version: 1, recordingId: 'sync-integration', modeId: 'classic', rulesVersion: CLASSIC_RULES.version,
    engineId: CLASSIC_ENGINE_ID, baseline: { kind: 'new', seed: 42, turnIndex: 0 },
    turns: [{ sequence: 1, lane: 3, before, after: classicCheckpoint(engine.state, result) }], status: 'in-progress',
  };
  expect(validateClassicRecording(recording).ok).toBe(true);
  const provenance = { sourceRevision: 'a'.repeat(40), gameArtifactId: `sha256:${'b'.repeat(64)}`, compilerVersion: '5', buildNodeVersion: 'v24', browserRuntime: 'test' };
  let saved: QueuedClassicRecording = { accountId: account.id, recording, provenance, revision: 0, acknowledgedTurns: 0, acknowledgedStatus: null };
  const queue = {
    list: async () => [saved],
    acknowledge: async (_account: string, _id: string, revision: number, turns: number, status: 'completed' | 'abandoned' | null = null) => {
      expect(revision).toBe(saved.revision);
      saved = { ...saved, revision: revision + 1, acknowledgedTurns: turns, acknowledgedStatus: status };
      return saved;
    },
  };
  let loseResponse = true;
  const api = {
    putRecording: async (id: string, body: PutRecordingRequest) => {
      const response = await app.inject({ method: 'PUT', url: `/recordings/${id}`, headers: { cookie: 'disco_session=test-token' }, payload: body });
      expect(response.statusCode).toBe(200);
      if (loseResponse) { loseResponse = false; throw new Error('connection lost'); }
      return response.json() as { turnCount: number; status: ClassicRecording['status'] };
    },
  };
  const sync = new ClassicRecordingSync(queue, api);
  await expect(sync.flush(account.id, () => true)).rejects.toThrow('connection lost');
  expect(saved.acknowledgedTurns).toBe(0);
  await sync.flush(account.id, () => true);
  expect(saved.acknowledgedTurns).toBe(1);
  const response = await app.inject({ method: 'GET', url: '/recordings/sync-integration', headers: { cookie: 'disco_session=test-token' } });
  expect(response.json().turns).toEqual(recording.turns);
  expect(response.json().turnCount).toBe(1);
});
