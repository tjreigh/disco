import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'disco-build-info-'));
  for (const dir of ['scripts', 'public/dist/game', 'src/game', 'node_modules/typescript']) mkdirSync(join(root, dir), { recursive: true });
  copyFileSync(new URL('./recording-build-info.mjs', import.meta.url), join(root, 'scripts/recording-build-info.mjs'));
  writeFileSync(join(root, 'node_modules/typescript/package.json'), JSON.stringify({ version: '5.8.0' }));
  writeFileSync(join(root, 'src/game/classic-engine-identity.ts'), `export const CLASSIC_ENGINE_ID = 'sha256:${'a'.repeat(64)}';`);
  writeFileSync(join(root, 'public/dist/game/engine.js'), 'engine-v1');
  return root;
}
function build(root, revision) {
  const env = { ...process.env, WORKERS_CI_COMMIT_SHA: revision, CF_PAGES_COMMIT_SHA: '' };
  const result = spawnSync(process.execPath, [join(root, 'scripts/recording-build-info.mjs')], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(readFileSync(join(root, 'public/recording-build.json'), 'utf8'));
}
test('records the source revision and compiled game digest and rejects a missing revision', () => {
  const root = fixture();
  const first = build(root, 'b'.repeat(40));
  assert.equal(first.sourceRevision, 'b'.repeat(40));
  assert.match(first.gameArtifactId, /^sha256:[a-f0-9]{64}$/);
  assert.equal(first.compilerVersion, '5.8.0');
  assert.equal(build(root, 'not-a-commit').sourceRevision, null);
  writeFileSync(join(root, 'public/dist/game/engine.js'), 'engine-v2');
  assert.notEqual(build(root, 'b'.repeat(40)).gameArtifactId, first.gameArtifactId);
});
