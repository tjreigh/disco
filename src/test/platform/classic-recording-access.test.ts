import { describe, expect, test, vi } from 'vitest';
import { ClassicRecordingAccess } from '../../platform/classic-recording-access.js';

function fixture() {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const api = { me: vi.fn(async () => ({ account: { id: 'owner', displayName: null }, identities: [] })), checkRecordingEligibility: vi.fn(async () => {}) };
  return { access: new ClassicRecordingAccess(api, storage), api, storage };
}

describe('recording eligibility and consent', () => {
  test('defaults off and stores consent per account only after a fresh server check', async () => {
    const { access, api, storage } = fixture();
    expect(() => access.setEnabled(true)).toThrow();
    await access.refresh('owner');
    expect(access.getState()).toMatchObject({ eligible: true, enabled: false });
    access.setEnabled(true);
    expect(access.isActive('owner')).toBe(true);
    expect(access.isActive('other')).toBe(false);
    const reloaded = new ClassicRecordingAccess(api, storage);
    expect(reloaded.isActive('owner')).toBe(false);
    await reloaded.refresh('owner');
    expect(reloaded.isActive('owner')).toBe(true);
  });
  test('disables capture when the session changes or the API gate rejects access', async () => {
    const { access, api } = fixture();
    await access.refresh('owner');
    access.setEnabled(true);
    api.me.mockResolvedValueOnce({ account: { id: 'other', displayName: null }, identities: [] });
    await access.refresh('owner');
    expect(access.isActive('owner')).toBe(false);
    api.checkRecordingEligibility.mockRejectedValueOnce(new Error('forbidden'));
    await access.refresh('owner');
    expect(access.getState()).toMatchObject({ eligible: false, enabled: true, error: true });
    access.setEnabled(false);
    expect(access.getState().enabled).toBe(false);
  });
  test('ignores a stale eligibility result after sign-out', async () => {
    const { access, api } = fixture();
    let resolve!: () => void;
    api.checkRecordingEligibility.mockImplementationOnce(() => new Promise<void>(done => { resolve = done; }));
    const checking = access.refresh('owner');
    await vi.waitFor(() => expect(api.checkRecordingEligibility).toHaveBeenCalled());
    await access.refresh(null);
    resolve();
    await checking;
    expect(access.getState()).toMatchObject({ accountId: null, eligible: false, enabled: false });
  });
  test('does not claim opt-in if preference storage fails', async () => {
    const { api } = fixture();
    const access = new ClassicRecordingAccess(api, { getItem: () => null, setItem: () => { throw new Error('quota'); } });
    await access.refresh('owner');
    expect(() => access.setEnabled(true)).toThrow();
    expect(access.getState().enabled).toBe(false);
  });
  test('stops honoring consent removed by another tab', async () => {
    const { access, api, storage } = fixture();
    const otherTab = new ClassicRecordingAccess(api, storage);
    await access.refresh('owner');
    access.setEnabled(true);
    await otherTab.refresh('owner');
    expect(otherTab.isActive('owner')).toBe(true);
    access.setEnabled(false);
    expect(otherTab.isActive('owner')).toBe(false);
    otherTab.refreshConsent();
    expect(otherTab.getState().enabled).toBe(false);
  });
});
