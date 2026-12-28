import type { SaveGameV1 } from '../game/save.js';
import { DiscoApiClient } from './api-client.js';
import { browserStorage } from './browser-storage.js';
import { ClassicRecordingAccess } from './classic-recording-access.js';
import { ClassicRecorder } from './classic-recorder.js';
import type { ClassicDecision } from './classic-recorder.js';
import { ClassicRecordingQueue } from './classic-recording-queue.js';
import { ClassicRecordingSync } from './classic-recording-sync.js';
import { deleteClassicRecordings } from './classic-recording-delete.js';
import { loadRecordingProvenance } from './recording-provenance.js';
import type { RecordingProvenance } from './recording-provenance.js';

export interface ClassicRecordingView {
  accountId: string | null;
  eligible: boolean;
  canManage: boolean;
  canClearLocal: boolean;
  enabled: boolean;
  busy: boolean;
  message: string;
}

/** Device-local controls for the optional account-gated recorder. */
export class ClassicRecordingManager {
  private readonly api = new DiscoApiClient();
  private readonly access = new ClassicRecordingAccess(this.api, browserStorage());
  private queue: ClassicRecordingQueue | null = null;
  private sync: ClassicRecordingSync | null = null;
  private recorder: ClassicRecorder | null = null;
  private provenance: RecordingProvenance | null = null;
  private initializing = true;
  private deleting = false;
  private mayStart = false;
  private error: string | null = null;
  private readonly listeners = new Set<() => void>();
  readonly ready: Promise<void>;

  constructor() {
    this.access.subscribe(() => this.emit());
    this.ready = this.initialize();
  }

  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }

  view(): ClassicRecordingView {
    const access = this.access.getState();
    const busy = this.initializing || this.deleting || access.checking;
    let message = 'Recording is off.';
    if (this.deleting) message = 'Deleting recordings…';
    else if (this.error) message = this.error;
    else if (this.initializing || access.checking) message = 'Checking recording availability…';
    else if (!access.accountId) message = 'Sign in to use Classic recording.';
    else if (!access.eligible) message = 'Recording is unavailable for this account or while offline.';
    else if (!this.provenance) message = 'Recording requires an identified build.';
    else if (access.enabled && this.recorder?.getState() === 'error') message = 'Recording or sync failed. Check the connection or device storage.';
    else if (access.enabled && this.recorder?.getState() === 'syncing') message = 'Recording enabled; syncing…';
    else if (access.enabled) message = 'Recording enabled for Classic on this device.';
    return { accountId: access.accountId, eligible: access.eligible && !!this.provenance && !!this.queue, canManage: access.eligible && !!this.queue, canClearLocal: !!this.queue, enabled: access.enabled, busy, message };
  }

  async setAccount(accountId: string | null): Promise<void> {
    const current = this.access.getState();
    if (current.accountId === accountId && (!accountId || current.eligible || current.checking)) return;
    if (current.accountId !== accountId) this.stop();
    this.error = null;
    await this.access.refresh(accountId);
    await this.ready;
    if (accountId && this.access.isActive(accountId)) this.retry();
    this.emit();
  }

  setEnabled(enabled: boolean): void {
    try {
      if (enabled && (!this.queue || !this.provenance)) throw new Error('Recording is unavailable on this build or device');
      if (!enabled) this.stop();
      this.access.setEnabled(enabled);
      if (!enabled) this.recorder?.clearStorageError();
      this.error = null;
      if (enabled) this.retry();
      this.emit();
    } catch (error) {
      this.error = 'Could not change recording settings on this device.';
      this.emit();
      throw error;
    }
  }

  start(save: SaveGameV1): void {
    this.mayStart = true;
    this.ensureStarted(() => save);
  }

  /** A late eligibility/storage check starts a marked partial recording at the next turn. */
  ensureStarted(makeSave: () => SaveGameV1): void {
    const accountId = this.access.getState().accountId;
    if (!this.mayStart || !accountId || !this.access.isActive(accountId) || !this.provenance || !this.recorder || this.deleting) return;
    this.mayStart = false;
    try {
      this.recorder.start(accountId, makeSave(), this.provenance, () => this.access.isActive(accountId) && !this.deleting);
    } catch {
      this.error = 'Could not start recording on this device.';
      this.emit();
    }
  }
  capture(decision: ClassicDecision): void {
    try { this.recorder?.capture(decision); } catch {
      this.recorder?.stop();
      this.error = 'Could not capture this turn.';
      this.emit();
    }
  }
  stop(): void { this.mayStart = false; this.recorder?.stop(); }

  retry(): void {
    const accountId = this.access.getState().accountId;
    if (!accountId || !this.access.isActive(accountId) || !this.recorder || this.deleting) return;
    void this.recorder.retry(accountId, () => this.access.isActive(accountId) && !this.deleting).catch(() => this.emit());
  }

  reconnect(): void {
    const state = this.access.getState();
    if (state.accountId && !state.eligible && !state.checking) {
      void this.setAccount(state.accountId);
    } else {
      this.retry();
    }
  }

  refreshConsent(): void {
    const wasEnabled = this.access.getState().enabled;
    this.access.refreshConsent();
    if (wasEnabled && !this.access.getState().enabled) this.stop();
  }

  /** Stops capture and removes this account's server and local recordings. */
  async deleteAll(): Promise<void> {
    const accountId = this.access.getState().accountId;
    if (!accountId || !this.queue || !this.sync || !this.recorder || this.deleting) throw new Error('Recording storage unavailable');
    this.deleting = true;
    this.stop();
    this.emit();
    try {
      this.access.setEnabled(false);
      await this.recorder.settle();
      await this.sync.waitForIdle();
      await deleteClassicRecordings(this.api, this.queue, accountId, () => this.access.getState().accountId === accountId);
      this.error = null;
    } catch (error) {
      this.error = 'Could not delete all recordings. Check your connection and try again.';
      throw error;
    } finally {
      this.deleting = false;
      this.emit();
    }
  }

  /** Remove pending data on this device even when the server cannot be reached. */
  async deleteLocal(): Promise<void> {
    const accountId = this.access.getState().accountId;
    if (!accountId || !this.queue || !this.sync || !this.recorder || this.deleting) throw new Error('Recording storage unavailable');
    this.deleting = true;
    this.stop();
    this.emit();
    try {
      this.access.setEnabled(false);
      await this.recorder.settle();
      await this.sync.waitForIdle();
      for (const entry of await this.queue.list(accountId)) {
        if (this.access.getState().accountId !== accountId) throw new Error('Recording account changed');
        await this.queue.remove(accountId, entry.recording.recordingId);
      }
      this.error = null;
    } catch (error) {
      this.error = 'Could not clear local recordings.';
      throw error;
    } finally {
      this.deleting = false;
      this.emit();
    }
  }

  private async initialize(): Promise<void> {
    try {
      const queue = await ClassicRecordingQueue.open();
      this.queue = queue;
      this.sync = new ClassicRecordingSync(queue, this.api);
      this.recorder = new ClassicRecorder(queue, this.sync);
      this.recorder.subscribe(() => this.emit());
      this.provenance = await loadRecordingProvenance();
    } catch {
      this.error = 'Recording is unavailable on this build or device.';
    } finally {
      this.initializing = false;
      this.emit();
    }
  }

  private emit(): void { for (const listener of this.listeners) listener(); }
}
