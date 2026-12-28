import { CLASSIC_ENGINE_ID } from '../game/classic-engine-identity.js';
import { classicCheckpoint, classicObservation } from '../game/classic-recording.js';
import type { ClassicCheckpoint, ClassicObservation, ClassicRecording } from '../game/classic-recording.js';
import { GameEngine } from '../game/engine.js';
import { CLASSIC_RULES } from '../game/modes/classic.js';
import type { SaveGameV1 } from '../game/save.js';
import type { ClassicRecordedTurn } from '../game/classic-recording.js';
import type { QueuedClassicRecording } from './classic-recording-queue.js';
import type { RecordingProvenance } from './recording-provenance.js';

interface RecorderQueue {
  create(accountId: string, recording: ClassicRecording, provenance: RecordingProvenance): Promise<void>;
  list(accountId: string): Promise<QueuedClassicRecording[]>;
  append(accountId: string, recordingId: string, revision: number, turn: ClassicRecordedTurn): Promise<QueuedClassicRecording>;
  abandon(accountId: string, recordingId: string, revision: number): Promise<QueuedClassicRecording>;
}
interface RecorderSync { flush(accountId: string, isCurrent: () => boolean): Promise<void> }

export interface ClassicDecision {
  lane: number;
  before: ClassicObservation;
  after: ClassicCheckpoint;
}
export type RecorderState = 'idle' | 'recording' | 'syncing' | 'error';

interface ActiveRun {
  readonly accountId: string;
  readonly recordingId: string;
  readonly isCurrent: () => boolean;
  readonly replay: GameEngine;
  pending: Promise<void>;
  failed: boolean;
}

/** Coordinates capture after the caller verifies account eligibility and consent. */
export class ClassicRecorder {
  private active: ActiveRun | null = null;
  private readonly pending = new Set<Promise<void>>();
  private storageFailed = false;
  private state: RecorderState = 'idle';
  private readonly listeners = new Set<(state: RecorderState) => void>();

  constructor(private readonly queue: RecorderQueue, private readonly sync: RecorderSync) {}

  subscribe(listener: (state: RecorderState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getState(): RecorderState { return this.state; }

  clearStorageError(): void {
    this.storageFailed = false;
    this.setState('idle');
  }

  /** Every resumed or interrupted session starts a separate, replayable branch. */
  start(accountId: string, save: SaveGameV1, provenance: RecordingProvenance, isCurrent: () => boolean): void {
    if (this.storageFailed) return;
    this.stop();
    const recordingId = crypto.randomUUID();
    const initial = new GameEngine({ rules: CLASSIC_RULES, seed: save.generation.seed }).exportSave();
    const isInitial = save.state.dropCount === 0
      && JSON.stringify(save.state) === JSON.stringify(initial.state)
      && JSON.stringify(save.generation) === JSON.stringify(initial.generation);
    const baseline: ClassicRecording['baseline'] = isInitial
      ? { kind: 'new', seed: save.generation.seed, turnIndex: 0 }
      : { kind: 'save', save, turnIndex: save.state.dropCount };
    const recording: ClassicRecording = {
      version: 1, recordingId, modeId: 'classic', rulesVersion: CLASSIC_RULES.version,
      engineId: CLASSIC_ENGINE_ID, baseline, turns: [], status: 'in-progress',
    };
    const replay = new GameEngine({ rules: CLASSIC_RULES, seed: save.generation.seed });
    if (baseline.kind === 'save') replay.loadSave(baseline.save, CLASSIC_RULES);
    const run: ActiveRun = { accountId, recordingId, isCurrent, replay, pending: Promise.resolve(), failed: false };
    this.active = run;
    this.setState('recording');
    this.enqueue(run, async () => this.queue.create(accountId, recording, provenance));
  }

  capture(decision: ClassicDecision): void {
    const run = this.active;
    if (!run || run.failed || !run.isCurrent()) return;
    // Snapshot before handing work to IndexedDB, independent of later gameplay.
    const copy = structuredClone(decision);
    this.enqueue(run, async () => {
      if (JSON.stringify(classicObservation(run.replay.state)) !== JSON.stringify(copy.before)) {
        throw new Error('Captured observation did not replay');
      }
      const result = run.replay.drop(copy.lane);
      if (!result.accepted || JSON.stringify(classicCheckpoint(run.replay.state, result)) !== JSON.stringify(copy.after)) {
        throw new Error('Captured turn did not replay');
      }
      await this.update(run, async entry => {
        const turn = { sequence: entry.recording.turns.length + 1, ...copy };
        return await this.queue.append(run.accountId, run.recordingId, entry.revision, turn);
      });
      this.scheduleSync(run);
    });
    if (decision.after.gameOver) this.active = null;
  }

  /** Ends this recording segment; later resumes start a separate partial branch. */
  stop(): void {
    const run = this.active;
    this.active = null;
    if (!run || run.failed) return;
    this.enqueue(run, async () => {
      await this.update(run, async entry => entry.recording.status === 'in-progress'
        ? await this.queue.abandon(run.accountId, run.recordingId, entry.revision) : entry);
      this.scheduleSync(run);
    });
  }

  /** Wait until decisions already handed to storage have committed or failed. */
  async settle(): Promise<void> {
    while (this.pending.size > 0) await Promise.all([...this.pending]);
  }

  async retry(accountId: string, isCurrent: () => boolean): Promise<void> {
    if (!isCurrent()) return;
    this.setState('syncing');
    try {
      await this.sync.flush(accountId, isCurrent);
      this.setState(this.storageFailed ? 'error' : this.active ? 'recording' : 'idle');
    } catch (error) {
      this.setState('error');
      throw error;
    }
  }

  private enqueue(run: ActiveRun, operation: () => Promise<unknown>): void {
    run.pending = run.pending.then(async () => {
      if (!run.failed) await operation();
    }).catch(() => {
      run.failed = true;
      this.storageFailed = true;
      if (this.active === run) this.active = null;
      this.setState('error');
    });
    const pending = run.pending;
    this.pending.add(pending);
    void pending.finally(() => this.pending.delete(pending));
  }

  private async update(run: ActiveRun, operation: (entry: QueuedClassicRecording) => Promise<QueuedClassicRecording>): Promise<void> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const entry = (await this.queue.list(run.accountId)).find(value => value.recording.recordingId === run.recordingId);
      if (!entry) throw new Error('Recording missing');
      try { await operation(entry); return; } catch (error) {
        // Retry only an actual concurrent update; do not hide validation or storage failures.
        const latest = (await this.queue.list(run.accountId)).find(value => value.recording.recordingId === run.recordingId);
        if (!latest || latest.revision === entry.revision || attempt === 4) throw error;
      }
    }
  }

  private scheduleSync(run: ActiveRun): void {
    if (!run.isCurrent()) return;
    void this.retry(run.accountId, run.isCurrent).catch(() => {});
  }

  private setState(state: RecorderState): void {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
}
