import type { ClassicRecordedTurn, ClassicRecording } from '../game/classic-recording.js';
import { validateClassicRecording } from '../game/classic-recording.js';
import type { RecordingProvenance } from './recording-provenance.js';

/** Local-only queue. Callers must verify eligibility and consent before creating records. */
export interface QueuedClassicRecording {
  readonly accountId: string;
  readonly recording: ClassicRecording;
  readonly provenance: RecordingProvenance;
  readonly acknowledgedTurns: number;
  readonly acknowledgedStatus: 'completed' | 'abandoned' | null;
  readonly revision: number;
}

const DATABASE = 'disco-classic-recordings';
const STORE = 'recordings';
const MAX_RECORDINGS = 20;
const MAX_RECORD_BYTES = 4 * 1024 * 1024;
const MAX_TURNS = 10_000;

function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error ?? new Error('IndexedDB request failed'));
  });
}
function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    transaction.onerror = () => { /* onabort reports the failure */ };
  });
}
function accountKey(accountId: string): void {
  if (!accountId || accountId.length > 128) throw new Error('Invalid account ID');
}
function recordingKey(recordingId: string): void {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(recordingId)) throw new Error('Invalid recording ID');
}
function checkSize(value: QueuedClassicRecording): void {
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > MAX_RECORD_BYTES) {
    throw new Error('Recording queue size limit reached');
  }
}

/** IndexedDB commits each update atomically; callers must await it before uploading. */
export class ClassicRecordingQueue {
  private constructor(private readonly db: IDBDatabase) {}

  static async open(factory: IDBFactory = indexedDB): Promise<ClassicRecordingQueue> {
    const opening = factory.open(DATABASE, 1);
    opening.onupgradeneeded = () => {
      const store = opening.result.createObjectStore(STORE, { keyPath: ['accountId', 'recording.recordingId'] });
      store.createIndex('accountId', 'accountId');
    };
    return new ClassicRecordingQueue(await request(opening));
  }

  close(): void { this.db.close(); }

  async create(accountId: string, recording: ClassicRecording, provenance: RecordingProvenance): Promise<void> {
    accountKey(accountId);
    recordingKey(recording.recordingId);
    if (recording.modeId !== 'classic' || recording.status !== 'in-progress' || recording.turns.length !== 0) {
      throw new Error('A queue entry must start with an empty Classic recording');
    }
    if (!validateClassicRecording(recording).ok) throw new Error('Invalid Classic recording baseline');
    const entry: QueuedClassicRecording = { accountId, recording, provenance, acknowledgedTurns: 0, acknowledgedStatus: null, revision: 0 };
    checkSize(entry);
    const transaction = this.db.transaction(STORE, 'readwrite');
    const done = completed(transaction);
    try {
      const store = transaction.objectStore(STORE);
      if (await request(store.count()) >= MAX_RECORDINGS) throw new Error('Recording queue is full');
      await request(store.add(entry));
      await done;
    } catch (error) {
      try { transaction.abort(); } catch { /* Already finished or aborted. */ }
      await done.catch(() => {});
      throw error;
    }
  }

  async list(accountId: string): Promise<QueuedClassicRecording[]> {
    accountKey(accountId);
    const transaction = this.db.transaction(STORE, 'readonly');
    const done = completed(transaction);
    try {
      const entries = await request(transaction.objectStore(STORE).index('accountId').getAll(accountId)) as QueuedClassicRecording[];
      await done;
      return entries;
    } catch (error) {
      await done.catch(() => {});
      throw error;
    }
  }

  async append(accountId: string, recordingId: string, expectedRevision: number, turn: ClassicRecordedTurn): Promise<QueuedClassicRecording> {
    return this.update(accountId, recordingId, expectedRevision, current => {
      const recording = current.recording;
      if (recording.status !== 'in-progress' || turn.sequence !== recording.turns.length + 1 || turn.sequence > MAX_TURNS) {
        throw new Error('Recording turn conflict or limit reached');
      }
      if (turn.before.dropCount !== recording.baseline.turnIndex + turn.sequence - 1
        || turn.after.dropCount !== turn.before.dropCount + 1) throw new Error('Recording turn index mismatch');
      return {
        ...current,
        recording: { ...recording, turns: [...recording.turns, turn], status: turn.after.gameOver ? 'completed' : 'in-progress' },
        revision: current.revision + 1,
      };
    });
  }

  async acknowledge(accountId: string, recordingId: string, expectedRevision: number, acknowledgedTurns: number, status: 'completed' | 'abandoned' | null = null): Promise<QueuedClassicRecording> {
    return this.update(accountId, recordingId, expectedRevision, current => {
      if (!Number.isInteger(acknowledgedTurns) || acknowledgedTurns < current.acknowledgedTurns || acknowledgedTurns > current.recording.turns.length) {
        throw new Error('Invalid acknowledgement');
      }
      if (status !== null && (status !== current.recording.status || acknowledgedTurns !== current.recording.turns.length)) {
        throw new Error('Invalid status acknowledgement');
      }
      return { ...current, acknowledgedTurns, acknowledgedStatus: status ?? current.acknowledgedStatus ?? null, revision: current.revision + 1 };
    });
  }

  async abandon(accountId: string, recordingId: string, expectedRevision: number): Promise<QueuedClassicRecording> {
    return this.update(accountId, recordingId, expectedRevision, current => {
      if (current.recording.status !== 'in-progress') throw new Error('Recording is already closed');
      return { ...current, recording: { ...current.recording, status: 'abandoned' }, revision: current.revision + 1 };
    });
  }

  async remove(accountId: string, recordingId: string): Promise<void> {
    accountKey(accountId);
    recordingKey(recordingId);
    const transaction = this.db.transaction(STORE, 'readwrite');
    const done = completed(transaction);
    try {
      await request(transaction.objectStore(STORE).delete([accountId, recordingId]));
      await done;
    } catch (error) {
      await done.catch(() => {});
      throw error;
    }
  }

  private async update(accountId: string, recordingId: string, expectedRevision: number, change: (current: QueuedClassicRecording) => QueuedClassicRecording): Promise<QueuedClassicRecording> {
    accountKey(accountId);
    recordingKey(recordingId);
    const transaction = this.db.transaction(STORE, 'readwrite');
    const done = completed(transaction);
    try {
      const store = transaction.objectStore(STORE);
      const current = await request(store.get([accountId, recordingId])) as QueuedClassicRecording | undefined;
      if (!current || current.revision !== expectedRevision) throw new Error('Recording queue revision conflict');
      const next = change(current);
      checkSize(next);
      await request(store.put(next));
      await done;
      return next;
    } catch (error) {
      try { transaction.abort(); } catch { /* Already finished or aborted. */ }
      await done.catch(() => {});
      throw error;
    }
  }
}
