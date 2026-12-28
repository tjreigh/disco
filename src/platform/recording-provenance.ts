import { CLASSIC_ENGINE_ID } from '../game/classic-engine-identity.js';

export interface RecordingProvenance {
  sourceRevision: string;
  gameArtifactId: string;
  compilerVersion: string;
  buildNodeVersion: string;
  browserRuntime: string;
}

/** Refuses production collection if the build cannot be tied to a source revision. */
export async function loadRecordingProvenance(): Promise<RecordingProvenance> {
  const response = await fetch('/recording-build.json', { cache: 'no-cache', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error('Recording build information unavailable');
  const value = await response.json() as Record<string, unknown>;
  if (value.version !== 1 || value.engineId !== CLASSIC_ENGINE_ID
    || typeof value.sourceRevision !== 'string' || !/^[a-f0-9]{40}$/.test(value.sourceRevision)
    || typeof value.gameArtifactId !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(value.gameArtifactId)
    || typeof value.compilerVersion !== 'string' || value.compilerVersion.length < 1 || value.compilerVersion.length > 80
    || typeof value.buildNodeVersion !== 'string' || value.buildNodeVersion.length < 1 || value.buildNodeVersion.length > 80
    || !navigator.userAgent) throw new Error('Recording build information is incomplete');
  return {
    sourceRevision: value.sourceRevision,
    gameArtifactId: value.gameArtifactId,
    compilerVersion: value.compilerVersion,
    buildNodeVersion: value.buildNodeVersion,
    browserRuntime: navigator.userAgent.slice(0, 512),
  };
}
