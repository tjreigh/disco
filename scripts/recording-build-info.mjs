import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = join(root, 'public');
const game = join(output, 'dist/game');
const require = createRequire(import.meta.url);
const files = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? files(path) : entry.isFile() && path.endsWith('.js') ? [path] : [];
}).sort();
const hash = createHash('sha256');
for (const path of files(game)) {
  const name = relative(game, path).replaceAll('\\', '/');
  const data = readFileSync(path);
  hash.update(`${Buffer.byteLength(name)}:${name}:${data.length}:`);
  hash.update(data);
}
const identity = readFileSync(join(root, 'src/game/classic-engine-identity.ts'), 'utf8').match(/sha256:[a-f0-9]{64}/)?.[0];
if (!identity) throw new Error('Missing Classic engine identity');
const revision = process.env.WORKERS_CI_COMMIT_SHA ?? process.env.CF_PAGES_COMMIT_SHA ?? '';
const manifest = {
  version: 1,
  sourceRevision: /^[a-f0-9]{40}$/i.test(revision) ? revision.toLowerCase() : null,
  engineId: identity,
  gameArtifactId: `sha256:${hash.digest('hex')}`,
  compilerVersion: require('typescript/package.json').version,
  buildNodeVersion: process.version,
};
writeFileSync(join(output, 'recording-build.json'), `${JSON.stringify(manifest)}\n`);
