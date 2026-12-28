import type { ClassicRecording } from '../game/classic-recording.js';
import type { PutRecordingRequest } from './api-client.js';
import type { QueuedClassicRecording } from './classic-recording-queue.js';

interface RecordingQueue {
  list(accountId: string): Promise<QueuedClassicRecording[]>;
  acknowledge(accountId: string, recordingId: string, expectedRevision: number, turns: number, status?: 'completed' | 'abandoned' | null): Promise<QueuedClassicRecording>;
}
interface RecordingApi {
  putRecording(recordingId: string, request: PutRecordingRequest): Promise<{ turnCount: number; status: ClassicRecording['status'] }>;
}
const MAX_BATCH_TURNS = 32;
// Leave room under the server's 128 KiB body limit for encoding and headers.
const MAX_BATCH_BYTES = 120 * 1024;

/** Flushes previously committed queue entries. The server checks the expected account on every write. */
export class ClassicRecordingSync {
  private running: Promise<void> | null = null;
  private readonly pending = new Map<string, Promise<void>>();

  constructor(private readonly queue: RecordingQueue, private readonly api: RecordingApi) {}

  async waitForIdle(): Promise<void> {
    while (this.running || this.pending.size > 0) {
      await Promise.allSettled([...(this.running ? [this.running] : []), ...this.pending.values()]);
    }
  }

  flush(accountId: string, isCurrent: () => boolean): Promise<void> {
    if (this.running) {
      const existing = this.pending.get(accountId);
      if (existing) return existing;
      const next = this.running.catch(() => {}).then(() => {
        this.pending.delete(accountId);
        return this.flush(accountId, isCurrent);
      });
      this.pending.set(accountId, next);
      return next;
    }
    const operation = this.flushAccount(accountId, isCurrent);
    this.running = operation;
    void operation.finally(() => { if (this.running === operation) this.running = null; }).catch(() => {});
    return operation;
  }

  private async flushAccount(accountId: string, isCurrent: () => boolean): Promise<void> {
    const records = await this.queue.list(accountId);
    for (const record of records) {
      const id = record.recording.recordingId;
      while (isCurrent()) {
        const current = (await this.queue.list(accountId)).find(entry => entry.recording.recordingId === id);
        if (!current || !isCurrent()) break;
        const recording = current.recording;
        const pending = recording.turns.slice(current.acknowledgedTurns, current.acknowledgedTurns + MAX_BATCH_TURNS);
        const needsStatus = recording.status !== 'in-progress' && current.acknowledgedStatus !== recording.status;
        if (pending.length === 0 && !needsStatus) break;
        const header = {
          version: recording.version, modeId: recording.modeId, rulesVersion: recording.rulesVersion,
          engineId: recording.engineId, baseline: recording.baseline,
        };
        const buildBatch = (): PutRecordingRequest => {
          const target = current.acknowledgedTurns + pending.length;
          const status = target === recording.turns.length ? recording.status : 'in-progress';
          return { expectedAccountId: accountId, header, provenance: current.provenance, turns: pending, status, expectedTurnCount: target };
        };
        let batch = buildBatch();
        while (new TextEncoder().encode(JSON.stringify(batch)).byteLength > MAX_BATCH_BYTES) {
          if (pending.length === 0) throw new Error('Recording header exceeds upload limit');
          pending.pop();
          batch = buildBatch();
        }
        if (pending.length === 0 && current.acknowledgedTurns < recording.turns.length) throw new Error('Recording turn exceeds upload limit');
        if (!isCurrent()) break;
        const response = await this.api.putRecording(id, batch);
        if (response.turnCount !== batch.expectedTurnCount || response.status !== batch.status) {
          throw new Error('Recording server cursor conflict');
        }
        if (!isCurrent()) break;
        // Capture may append while the request is in flight. Refresh the CAS revision
        // rather than discarding either the new turn or the confirmed upload.
        let acknowledged = false;
        for (let attempt = 0; attempt < 5 && !acknowledged && isCurrent(); attempt++) {
          const latest = (await this.queue.list(accountId)).find(entry => entry.recording.recordingId === id);
          if (!latest) throw new Error('Recording was removed during sync');
          if (latest.acknowledgedTurns > batch.expectedTurnCount) throw new Error('Recording queue cursor conflict');
          const terminal = batch.status === 'in-progress' ? null : batch.status;
          try {
            await this.queue.acknowledge(accountId, id, latest.revision, batch.expectedTurnCount, terminal);
            acknowledged = true;
          } catch (error) {
            if (attempt === 4) throw error;
          }
        }
        if (!acknowledged && isCurrent()) throw new Error('Recording changed repeatedly during sync');
      }
    }
  }
}
