interface RecordingApi {
  listRecordings(after?: string): Promise<{ recordings: Array<{ id: string }>; nextAfter: string | null }>;
  deleteRecording(recordingId: string, expectedAccountId: string): Promise<void>;
}
interface RecordingQueue {
  list(accountId: string): Promise<Array<{ recording: { recordingId: string } }>>;
  remove(accountId: string, recordingId: string): Promise<void>;
}

/** Call only after capture is stopped and pending writes and uploads have settled. */
export async function deleteClassicRecordings(api: RecordingApi, queue: RecordingQueue, accountId: string, isCurrent: () => boolean): Promise<void> {
  const assertCurrent = (): void => { if (!isCurrent()) throw new Error('Recording account changed'); };
  // Deleting each page shifts the next page to the beginning. Never clear the
  // local queue until every server delete succeeded; failures can be retried.
  for (;;) {
    assertCurrent();
    const page = await api.listRecordings();
    assertCurrent();
    if (page.recordings.length === 0) {
      if (page.nextAfter !== null) throw new Error('Invalid recordings page');
      break;
    }
    for (const recording of page.recordings) {
      assertCurrent();
      await api.deleteRecording(recording.id, accountId);
    }
  }
  const local = await queue.list(accountId);
  for (const entry of local) {
    assertCurrent();
    await queue.remove(accountId, entry.recording.recordingId);
  }
}
