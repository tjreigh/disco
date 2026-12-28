import { expect, test, vi } from 'vitest';
import { deleteClassicRecordings } from '../../platform/classic-recording-delete.js';

test('only removes local entries after every remote delete succeeds', async () => {
  const remote = new Set(['one', 'two']);
  const api = {
    listRecordings: vi.fn(async () => ({ recordings: [...remote].slice(0, 1).map(id => ({ id })), nextAfter: remote.size > 1 ? 'one' : null })),
    deleteRecording: vi.fn(async (id: string, accountId: string) => { expect(accountId).toBe('owner'); remote.delete(id); }),
  };
  const queue = { list: vi.fn(async () => [{ recording: { recordingId: 'one' } }, { recording: { recordingId: 'local-only' } }]), remove: vi.fn(async () => {}) };
  await deleteClassicRecordings(api, queue, 'owner', () => true);
  expect([...remote]).toEqual([]);
  expect(queue.remove.mock.calls).toHaveLength(2);
});

test('keeps local entries if a server deletion fails or the account changes', async () => {
  const api = { listRecordings: vi.fn(async () => ({ recordings: [{ id: 'one' }], nextAfter: null })), deleteRecording: vi.fn(async () => { throw new Error('offline'); }) };
  const queue = { list: vi.fn(async () => [{ recording: { recordingId: 'one' } }]), remove: vi.fn(async () => {}) };
  await expect(deleteClassicRecordings(api, queue, 'owner', () => true)).rejects.toThrow('offline');
  expect(queue.remove).not.toHaveBeenCalled();
  await expect(deleteClassicRecordings(api, queue, 'owner', () => false)).rejects.toThrow('account changed');
  expect(queue.remove).not.toHaveBeenCalled();
});
