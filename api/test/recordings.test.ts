import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import { buildApp } from '../src/app.js';
import { Repositories } from '../src/db/repositories.js';
import { createTestConfig, createTestDb } from './helpers.js';

let db: Database.Database;
let app: FastifyInstance;
let ownerId: string;
afterEach(async () => { await app?.close(); db?.close(); });
async function setup(enabled = true) {
  db = createTestDb();
  const repos = new Repositories(db);
  const account = (subject: string) => repos.findOrCreateAccountForIdentity({ issuer: 'https://example.com', subject, email: null, emailVerified: false, providerName: 'test', displayName: null });
  const owner = account('owner');
  ownerId = owner.id;
  const other = account('other');
  repos.createSession(owner.id, 'owner-token', new Date(Date.now() + 60000));
  repos.createSession(other.id, 'other-token', new Date(Date.now() + 60000));
  app = await buildApp(createTestConfig({ recordingAccountId: enabled ? owner.id : null }), db);
  return { owner: 'disco_session=owner-token', other: 'disco_session=other-token' };
}
const header = { version: 1, modeId: 'classic', rulesVersion: 1, engineId: `sha256:${'a'.repeat(64)}`, baseline: { kind: 'new', seed: 42, turnIndex: 0 } };
const provenance = { sourceRevision: 'b'.repeat(40), gameArtifactId: `sha256:${'c'.repeat(64)}`, compilerVersion: '5.4.0', buildNodeVersion: 'v24', browserRuntime: 'test' };
const board = Array.from({ length: 7 }, () => Array(7).fill(null));
const counters = { board, score: 0, dropCount: 0, level: 1, turnsPerLevel: 10, turnsRemaining: 10 };
const disc = { value: 1, kind: 'numbered' };
const turn = (sequence: number) => ({ sequence, lane: 0, before: { ...counters, currentDisc: disc, nextDisc: disc }, after: { ...counters, dropCount: sequence, gameOver: false, gameOverReason: null } });
const payload = (turns = [turn(1)], status = 'in-progress', expectedTurnCount = turns.length) => ({ expectedAccountId: ownerId, header, provenance, turns, status, expectedTurnCount });

describe('classic recording storage', () => {
  it('denies unauthenticated, other-account and disabled access', async () => {
    const cookies = await setup();
    for (const method of ['GET', 'PUT'] as const) {
      const url = '/recordings/game1';
      expect((await app.inject({ method, url, ...(method === 'PUT' ? { payload: payload() } : {}) })).statusCode).toBe(401);
      expect((await app.inject({ method, url, headers: { cookie: cookies.other }, ...(method === 'PUT' ? { payload: payload() } : {}) })).statusCode).toBe(403);
    }
    await app.close();
    app = await buildApp(createTestConfig(), db);
    expect((await app.inject({ method: 'GET', url: '/recordings', headers: { cookie: cookies.owner } })).statusCode).toBe(403);
  });
  it('retries identical batches, rejects conflicts atomically, paginates, and seals terminal recordings', async () => {
    const { owner } = await setup();
    const put = (data: unknown) => app.inject({ method: 'PUT', url: '/recordings/game1', headers: { cookie: owner }, payload: data });
    expect((await put(payload())).statusCode).toBe(200);
    expect((await put(payload())).json()).toEqual({ turnCount: 1, status: 'in-progress' });
    expect((await put({ ...payload(), provenance: { ...provenance, sourceRevision: 'd'.repeat(40) } })).statusCode).toBe(409);
    expect((await put(payload([turn(1), turn(3)]))).statusCode).toBe(400);
    expect((await put(payload([turn(2), { ...turn(3), lane: 1 }, { ...turn(4), sequence: 5 }]))).statusCode).toBe(400);
    expect((await put(payload([turn(3)]))).statusCode).toBe(409);
    expect((await put(payload([{ ...turn(1), lane: 2 }, turn(2)]))).statusCode).toBe(409);
    expect((await put(payload([turn(2)], 'completed', 1))).statusCode).toBe(409);
    expect((await app.inject({ method: 'GET', url: '/recordings/game1', headers: { cookie: owner } })).json().turnCount).toBe(1);
    expect((await put(payload([turn(2), turn(3)]))).statusCode).toBe(200);
    const first = await app.inject({ method: 'GET', url: '/recordings/game1?limit=2', headers: { cookie: owner } });
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.json().turns).toHaveLength(2);
    expect(first.json().nextAfter).toBe(2);
    const next = await app.inject({ method: 'GET', url: '/recordings/game1?after=2', headers: { cookie: owner } });
    expect(next.json().turns).toEqual([turn(3)]);
    expect(next.json().nextAfter).toBeNull();
    expect((await put(payload([], 'abandoned', 2))).statusCode).toBe(409);
    expect((await put(payload([], 'abandoned', 3))).statusCode).toBe(200);
    expect((await put(payload([turn(4)]))).statusCode).toBe(409);
    const listing = (await app.inject({ method: 'GET', url: '/recordings?limit=1', headers: { cookie: owner } })).json();
    expect(listing.accountId).toBe(ownerId);
    expect(listing.recordings).toHaveLength(1);
  });
  it('rejects malformed and oversized bodies and does not create a record for gaps', async () => {
    const { owner } = await setup();
    const put = (data: unknown) => app.inject({ method: 'PUT', url: '/recordings/gap', headers: { cookie: owner }, payload: data });
    expect((await put({ ...payload(), expectedAccountId: 'different-account' })).json()).toEqual({ error: 'account_mismatch' });
    expect((await app.inject({ method: 'GET', url: '/recordings/gap', headers: { cookie: owner } })).statusCode).toBe(404);
    expect((await put(payload([turn(2)]))).statusCode).toBe(409);
    expect((await app.inject({ method: 'GET', url: '/recordings/gap', headers: { cookie: owner } })).statusCode).toBe(404);
    expect((await put({ ...payload(), extra: 1 })).statusCode).toBe(400);
    expect((await put({ ...payload(), extra: 'x'.repeat(140000) })).statusCode).toBe(413);
    expect((await app.inject({ method: 'GET', url: '/recordings?limit=999', headers: { cookie: owner } })).statusCode).toBe(400);
  });
  it('requires the correct session and intended account to delete, and deletes turns', async () => {
    const cookies = await setup();
    await app.inject({ method: 'PUT', url: '/recordings/remove', headers: { cookie: cookies.owner }, payload: payload() });
    const remove = (cookie: string, expectedAccountId: string) => app.inject({ method: 'POST', url: '/recordings/remove/delete', headers: { cookie }, payload: { expectedAccountId } });
    expect((await remove(cookies.other, ownerId)).statusCode).toBe(403);
    expect((await remove(cookies.owner, 'other')).statusCode).toBe(409);
    expect((await remove(cookies.owner, ownerId)).statusCode).toBe(200);
    expect((await remove(cookies.owner, ownerId)).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/recordings/remove', headers: { cookie: cookies.owner } })).statusCode).toBe(404);
    expect(db.prepare('SELECT count(*) AS n FROM classic_recording_turns').get()).toEqual({ n: 0 });
  });
});
