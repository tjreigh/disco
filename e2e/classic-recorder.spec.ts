import { expect, test } from '@playwright/test';
import { playMode } from './helpers.js';

// This test supplies a fake CI identity through request interception. A service
// worker would serve the unmodified local-development manifest after reload.
test.use({ serviceWorkers: 'block' });

test('opted-in Classic play is saved locally, uploaded and replayable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const records = new Map<string, { header: Record<string, unknown>; provenance: Record<string, unknown>; turns: unknown[]; status: string }>();
  let failFirstUpload = true;
  let holdBuild = false;
  let releaseBuild: (() => void) | undefined;
  let lastSave: { modeId: string; revision: number; runId: string | null; save: unknown; updatedAt: string } | null = null;
  const cors = { 'access-control-allow-origin': 'http://localhost:3000', 'access-control-allow-credentials': 'true', 'access-control-allow-methods': 'GET,POST,PUT,OPTIONS', 'access-control-allow-headers': 'content-type' };
  await page.route('**/recording-build.json', async route => {
    const response = await route.fetch();
    const build = await response.json();
    if (holdBuild) await new Promise<void>(resolve => { releaseBuild = resolve; });
    await route.fulfill({ response, json: { ...build, sourceRevision: 'a'.repeat(40) } });
  });
  await page.route('http://localhost:8787/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const respond = async (body: unknown, status = 200) => route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (url.pathname === '/me') return respond({ account: { id: 'test-owner', displayName: 'Test' }, identities: [] });
    if (url.pathname === '/stats' && request.method() === 'GET') return respond({ stats: [] });
    if (url.pathname === '/saves' && request.method() === 'GET') return respond({ saves: lastSave ? [lastSave] : [] });
    if (url.pathname.startsWith('/saves/') && request.method() === 'PUT') {
      const body = request.postDataJSON();
      lastSave = { modeId: url.pathname.split('/').at(-1)!, revision: body.expectedRevision + 1, runId: body.runId, save: body.save, updatedAt: new Date().toISOString() };
      return respond({ save: lastSave });
    }
    if (url.pathname === '/recordings' && request.method() === 'GET') return respond({ accountId: 'test-owner', recordings: [...records.keys()].map(id => ({ id })), nextAfter: null });
    if (url.pathname.startsWith('/recordings/') && url.pathname.endsWith('/delete') && request.method() === 'POST') {
      expect(request.postDataJSON().expectedAccountId).toBe('test-owner');
      records.delete(url.pathname.split('/')[2]!);
      return respond({ ok: true });
    }
    if (url.pathname.startsWith('/recordings/') && request.method() === 'PUT') {
      if (failFirstUpload) { failFirstUpload = false; return respond({ error: 'offline' }, 503); }
      const id = url.pathname.split('/').at(-1)!;
      const body = request.postDataJSON();
      expect(body.expectedAccountId).toBe('test-owner');
      const record = records.get(id) ?? { header: body.header, provenance: body.provenance, turns: [], status: 'in-progress' };
      for (const turn of body.turns) if (turn.sequence > record.turns.length) record.turns.push(turn);
      record.status = body.status;
      records.set(id, record);
      return respond({ turnCount: record.turns.length, status: record.status });
    }
    if (url.pathname.startsWith('/stats/')) return respond({ stats: request.postDataJSON() ?? {} });
    return respond({ error: 'not_found' }, 404);
  });
  await page.goto('/');
  const settings = page.getByRole('button', { name: 'SETTINGS' });
  await expect(settings).toBeVisible();
  await settings.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'SETTINGS' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(settings).toBeFocused();
  await settings.click();
  const toggle = page.locator('[data-recording-action="toggle"]');
  await expect(toggle).toBeEnabled();
  await expect(toggle).toHaveText('RECORD CLASSIC');
  expect(records.size).toBe(0);
  await toggle.click();
  await expect(toggle).toHaveText('TURN RECORDING OFF');
  await page.getByRole('button', { name: 'Close settings' }).click();
  await playMode(page, 'Classic');
  await page.keyboard.press('Enter');
  await expect.poll(() => failFirstUpload).toBe(false);
  expect(records.size).toBe(0);
  const localBeforeRetry = await page.evaluate(async () => {
    const path = '/dist/platform/classic-recording-queue.js';
    const { ClassicRecordingQueue } = await import(path);
    const queue = await ClassicRecordingQueue.open();
    const entries = await queue.list('test-owner');
    queue.close();
    return entries.map((entry: { acknowledgedTurns: number; recording: { turns: unknown[] } }) => ({ acknowledged: entry.acknowledgedTurns, turns: entry.recording.turns.length }));
  });
  expect(localBeforeRetry).toEqual([{ acknowledged: 0, turns: 1 }]);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => [...records.values()].reduce((count, record) => count + record.turns.length, 0)).toBe(1);
  const [id, record] = [...records.entries()][0]!;
  expect(record.provenance.sourceRevision).toMatch(/^[a-f0-9]{40}$/);
  const replay = await page.evaluate(async ({ id, record }) => {
    const path = '/dist/game/classic-recording.js';
    const { validateClassicRecording } = await import(path);
    return validateClassicRecording({ ...record.header, recordingId: id, turns: record.turns, status: record.status }).ok;
  }, { id, record });
  expect(replay).toBe(true);

  await expect.poll(() => lastSave !== null).toBe(true);
  holdBuild = true;
  await page.reload();
  await settings.click();
  await expect(toggle).toHaveText('TURN RECORDING OFF');
  await page.getByRole('button', { name: 'Close settings' }).click();
  await playMode(page, 'Classic');
  await page.getByRole('button', { name: 'RESUME GAME' }).click();
  await expect.poll(() => releaseBuild !== undefined).toBe(true);
  releaseBuild!();
  await expect(toggle).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect.poll(() => records.size).toBe(2);
  const resumed = [...records.entries()].find(([recordId]) => recordId !== id)!;
  expect(resumed[1].header.baseline).toMatchObject({ kind: 'save', turnIndex: 1 });
  const resumedReplay = await page.evaluate(async ([recordId, saved]) => {
    const path = '/dist/game/classic-recording.js';
    const { validateClassicRecording } = await import(path);
    return validateClassicRecording({ ...saved.header, recordingId: recordId, turns: saved.turns, status: saved.status }).ok;
  }, resumed);
  expect(resumedReplay).toBe(true);

  await page.locator('.home-back-button').click();
  await page.locator('[data-game-menu-action="save-exit"]').click();
  await expect(page.locator('.home-screen')).toHaveClass(/home-screen--open/);
  await expect.poll(() => records.get(resumed[0])?.status).toBe('abandoned');
  await settings.click();
  await page.locator('[data-recording-action="delete"]').click();
  await page.locator('.restart-confirmation--open').getByRole('button', { name: 'DELETE RECORDINGS' }).click();
  await expect.poll(() => records.size).toBe(0);
  await expect(toggle).toHaveText('RECORD CLASSIC');
  const remaining = await page.evaluate(async () => {
    const path = '/dist/platform/classic-recording-queue.js';
    const { ClassicRecordingQueue } = await import(path);
    const queue = await ClassicRecordingQueue.open();
    const entries = await queue.list('test-owner');
    queue.close();
    return entries.length;
  });
  expect(remaining).toBe(0);
});
