import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { Db } from '../db/connection.js';
import { requireSession } from '../http/authenticate.js';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const integer = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const disc = z.object({ value: z.number().int().min(1).max(7), kind: z.enum(['numbered', 'single-cracked', 'double-cracked']) }).strict();
const board = z.array(z.array(disc.nullable()).length(7)).length(7);
const counters = { board, score: integer, dropCount: integer, level: integer.min(1), turnsPerLevel: integer.min(1), turnsRemaining: integer };
const before = z.object({ ...counters, currentDisc: disc, nextDisc: disc }).strict().refine(v => v.turnsRemaining <= v.turnsPerLevel);
const after = z.object({ ...counters, gameOver: z.boolean(), gameOverReason: z.enum(['push-overflow', 'board-full', 'imbalance']).nullable() }).strict().refine(v => v.turnsRemaining <= v.turnsPerLevel && (v.gameOver || v.gameOverReason === null));
const turn = z.object({ sequence: z.number().int().min(1).max(100000), lane: z.number().int().min(0).max(6), before, after }).strict();
const baseline = z.union([
  z.object({ kind: z.literal('new'), seed: z.number().int().min(0).max(0xffffffff), turnIndex: z.literal(0) }).strict(),
  // The save is stored as untrusted data. Deep validation belongs to replay.
  z.object({ kind: z.literal('save'), save: z.record(z.unknown()), turnIndex: integer }).strict(),
]);
const header = z.object({ version: z.literal(1), modeId: z.literal('classic'), rulesVersion: z.number().int().min(1).max(100000), engineId: z.string().regex(/^sha256:[a-f0-9]{64}$/), baseline }).strict();
const status = z.enum(['in-progress', 'completed', 'abandoned']);
const provenance = z.object({
  sourceRevision: z.string().regex(/^[a-f0-9]{40}$/),
  gameArtifactId: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  compilerVersion: z.string().min(1).max(80),
  buildNodeVersion: z.string().min(1).max(80),
  browserRuntime: z.string().min(1).max(512),
}).strict();
const batch = z.object({ expectedAccountId: z.string().min(1).max(128), header, provenance, turns: z.array(turn).max(32), status, expectedTurnCount: z.number().int().min(0).max(100000) }).strict().superRefine((value, ctx) => {
  for (let i = 1; i < value.turns.length; i++) {
    if (value.turns[i]!.sequence !== value.turns[i - 1]!.sequence + 1) ctx.addIssue({ code: 'custom', message: 'turns must be contiguous' });
  }
});
const params = z.object({ id }).strict();
const listQuery = z.object({ after: id.optional(), limit: z.coerce.number().int().min(1).max(50).default(50) }).strict();
const turnsQuery = z.object({ after: z.coerce.number().int().min(0).max(100000).default(0), limit: z.coerce.number().int().min(1).max(32).default(32) }).strict();
const rateLimit = { max: 120, timeWindow: '1 minute' } as const;

type Row = { header_json: string; provenance_json: string | null; status: string; turn_count: number };
// Sort keys recursively so retries do not depend on JSON object ordering.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort().map(key => `${JSON.stringify(key)}:${canonical(obj[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export async function registerRecordingRoutes(app: FastifyInstance, config: AppConfig, db: Db): Promise<void> {
  const gate = async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('cache-control', 'no-store');
    await requireSession(request, reply);
    if (reply.sent) return;
    if (!config.recordingAccountId || request.auth!.account.id !== config.recordingAccountId) await reply.code(403).send({ error: 'recording_disabled' });
  };
  const get = db.prepare('SELECT header_json, provenance_json, status, turn_count FROM classic_recordings WHERE account_id = ? AND recording_id = ?');
  const getTurn = db.prepare('SELECT turn_json FROM classic_recording_turns WHERE account_id = ? AND recording_id = ? AND sequence = ?');
  const write = db.transaction((account: string, recordingId: string, body: z.infer<typeof batch>) => {
    let row = get.get(account, recordingId) as Row | undefined;
    const head = canonical(body.header);
    const build = canonical(body.provenance);
    if (row && (row.header_json !== head || row.provenance_json !== build)) return { conflict: true, row };
    if (!row) {
      if (body.turns.length > 0 && body.turns[0]!.sequence !== 1) return { conflict: true, row: undefined };
      db.prepare('INSERT INTO classic_recordings (account_id, recording_id, header_json, provenance_json, status) VALUES (?, ?, ?, ?, ?)').run(account, recordingId, head, build, 'in-progress');
      row = get.get(account, recordingId) as Row;
    }
    let count = row.turn_count;
    for (const item of body.turns) {
      if (item.sequence <= count) {
        const existing = getTurn.get(account, recordingId, item.sequence) as { turn_json: string } | undefined;
        if (!existing || existing.turn_json !== canonical(item)) throw new Conflict(row);
      } else {
        if (item.sequence !== count + 1 || row.status !== 'in-progress') throw new Conflict(row);
        db.prepare('INSERT INTO classic_recording_turns VALUES (?, ?, ?, ?)').run(account, recordingId, item.sequence, canonical(item));
        count++;
      }
    }
    if (row.status !== 'in-progress' && body.status !== row.status) throw new Conflict(row);
    if (body.status !== 'in-progress' && body.expectedTurnCount !== count) throw new Conflict(row);
    if (body.status !== 'in-progress' && body.turns.length > 0 && body.turns.at(-1)!.sequence !== count) throw new Conflict(row);
    db.prepare('UPDATE classic_recordings SET turn_count = ?, status = ? WHERE account_id = ? AND recording_id = ?').run(count, body.status, account, recordingId);
    return { conflict: false, row: { ...row, turn_count: count, status: body.status } };
  });
  app.put('/recordings/:id', { preHandler: gate, bodyLimit: 128 * 1024, config: { rateLimit } }, async (request, reply) => {
    const { id: recordingId } = params.parse(request.params);
    z.object({}).strict().parse(request.query);
    const body = batch.parse(request.body);
    if (body.expectedAccountId !== request.auth!.account.id) {
      return reply.code(409).send({ error: 'account_mismatch' });
    }
    try {
      const result = write(request.auth!.account.id, recordingId, body);
      if (result.conflict) return reply.code(409).send({ error: 'recording_conflict', current: result.row ? { turnCount: result.row.turn_count, status: result.row.status } : null });
      return { turnCount: result.row!.turn_count, status: result.row!.status };
    } catch (error) {
      if (error instanceof Conflict) {
        const current = get.get(request.auth!.account.id, recordingId) as Row | undefined;
        return reply.code(409).send({ error: 'recording_conflict', current: current ? { turnCount: current.turn_count, status: current.status } : null });
      }
      throw error;
    }
  });
  app.get('/recordings', { preHandler: gate, config: { rateLimit } }, async request => {
    const query = listQuery.parse(request.query);
    const rows = db.prepare('SELECT recording_id AS id, status, turn_count AS turnCount FROM classic_recordings WHERE account_id = ? AND recording_id > ? ORDER BY recording_id LIMIT ?').all(request.auth!.account.id, query.after ?? '', query.limit + 1) as { id: string; status: string; turnCount: number }[];
    const hasMore = rows.length > query.limit;
    const recordings = rows.slice(0, query.limit);
    return { accountId: request.auth!.account.id, recordings, nextAfter: hasMore ? recordings.at(-1)!.id : null };
  });
  app.post('/recordings/:id/delete', { preHandler: gate, bodyLimit: 1024, config: { rateLimit } }, async (request, reply) => {
    const { id: recordingId } = params.parse(request.params);
    z.object({}).strict().parse(request.query);
    const body = z.object({ expectedAccountId: z.string().min(1).max(128) }).strict().parse(request.body);
    if (body.expectedAccountId !== request.auth!.account.id) return reply.code(409).send({ error: 'account_mismatch' });
    db.prepare('DELETE FROM classic_recordings WHERE account_id = ? AND recording_id = ?').run(request.auth!.account.id, recordingId);
    return { ok: true };
  });
  app.get('/recordings/:id', { preHandler: gate, config: { rateLimit } }, async (request, reply) => {
    const { id: recordingId } = params.parse(request.params);
    const query = turnsQuery.parse(request.query);
    const account = request.auth!.account.id;
    const row = get.get(account, recordingId) as Row | undefined;
    if (!row) return reply.code(404).send({ error: 'not_found' });
    const turns = (db.prepare('SELECT turn_json FROM classic_recording_turns WHERE account_id = ? AND recording_id = ? AND sequence > ? ORDER BY sequence LIMIT ?').all(account, recordingId, query.after, query.limit) as { turn_json: string }[]).map(item => JSON.parse(item.turn_json) as unknown);
    return { recordingId, header: JSON.parse(row.header_json) as unknown, provenance: row.provenance_json === null ? null : JSON.parse(row.provenance_json) as unknown, status: row.status, turnCount: row.turn_count, turns, nextAfter: query.after + turns.length < row.turn_count ? query.after + turns.length : null };
  });
}
class Conflict extends Error { constructor(readonly row: Row) { super('recording conflict'); } }
