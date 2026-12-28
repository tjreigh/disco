import type { AuthState } from './api-client.js';

interface AccessApi {
  me(): Promise<AuthState>;
  checkRecordingEligibility(expectedAccountId: string): Promise<void>;
}
interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export interface RecordingAccessState {
  readonly accountId: string | null;
  readonly checking: boolean;
  readonly eligible: boolean;
  readonly enabled: boolean;
  readonly error: boolean;
}
export const RECORDING_PREFERENCE_PREFIX = 'disco.classic-recording.enabled.';

/** Consent is device- and account-scoped; each page load verifies eligibility online. */
export class ClassicRecordingAccess {
  private generation = 0;
  private state: RecordingAccessState = { accountId: null, checking: false, eligible: false, enabled: false, error: false };
  private readonly listeners = new Set<(state: RecordingAccessState) => void>();

  constructor(private readonly api: AccessApi, private readonly storage: PreferenceStorage | null) {}
  getState(): RecordingAccessState { return { ...this.state }; }
  subscribe(listener: (state: RecordingAccessState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  isActive(accountId: string): boolean {
    if (this.state.accountId !== accountId || !this.state.eligible || !this.state.enabled || this.state.checking) return false;
    try { return this.storage?.getItem(this.key(accountId)) === '1'; } catch { return false; }
  }

  refreshConsent(): void {
    const accountId = this.state.accountId;
    if (!accountId) return;
    try {
      this.setState({ ...this.state, enabled: this.storage?.getItem(this.key(accountId)) === '1' });
    } catch {
      this.setState({ ...this.state, enabled: false, error: true });
    }
  }

  async refresh(accountId: string | null): Promise<void> {
    const generation = ++this.generation;
    this.setState({ accountId, checking: accountId !== null, eligible: false, enabled: this.readConsent(accountId), error: false });
    if (!accountId) return;
    try {
      const auth = await this.api.me();
      if (auth.account?.id !== accountId) throw new Error('Account changed');
      await this.api.checkRecordingEligibility(accountId);
      if (generation !== this.generation) return;
      const enabled = this.readConsent(accountId);
      this.setState({ accountId, checking: false, eligible: true, enabled, error: false });
    } catch {
      if (generation === this.generation) this.setState({ accountId, checking: false, eligible: false, enabled: this.readConsent(accountId), error: true });
    }
  }

  setEnabled(enabled: boolean): void {
    const accountId = this.state.accountId;
    if (!accountId || (enabled && (!this.state.eligible || this.state.checking))) throw new Error('Recording account is not eligible');
    if (!this.storage) throw new Error('Recording preference storage unavailable');
    this.storage.setItem(this.key(accountId), enabled ? '1' : '0');
    this.setState({ ...this.state, enabled });
  }

  private key(accountId: string): string { return `${RECORDING_PREFERENCE_PREFIX}${encodeURIComponent(accountId)}`; }
  private readConsent(accountId: string | null): boolean {
    if (!accountId) return false;
    try { return this.storage?.getItem(this.key(accountId)) === '1'; } catch { return false; }
  }
  private setState(state: RecordingAccessState): void {
    this.state = state;
    for (const listener of this.listeners) listener(this.getState());
  }
}
