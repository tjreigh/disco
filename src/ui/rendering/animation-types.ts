import type { Disc } from '../../game/model.js';

export enum AnimPhase {
  Dropping = 'dropping',
  Flashing = 'flashing',
  Clearing = 'clearing',
  Falling = 'falling',
  Revealing = 'revealing',
  Pushing = 'pushing',
}

export interface DiscAnimation {
  discId: number;
  phase: AnimPhase;
  startTime: number;
  duration: number;
  fromX: number;
  toX: number;
  fromY: number;
  toY: number;
  alpha: number;
  scale: number;
  progress: number;
  // Canvas-space waypoints for a bent (non-straight-line) motion, e.g. a
  // Falling disc that actually routed around obstacles. fromX/Y and toX/Y
  // above always still hold the overall start/end, unchanged, for anything
  // that only cares about the net motion. Present only when there's more
  // than a single straight hop worth animating.
  waypoints?: { x: number; y: number }[];
}

export interface RichDiscAnimation extends DiscAnimation {
  disc: Disc;
}

export interface ScorePopup {
  value: number;
  col: number;
  row: number;
  startTime: number;
  duration: number;
  progress: number;
  alpha: number;
  yOffset: number;
  /** Overrides the default popup color. 'local' = blue, 'opponent' = amber. */
  owner?: 'local' | 'opponent';
}

export interface ScoreIndicator {
  title: string;
  detail: string;
  startTime: number;
  duration: number;
  progress: number;
  alpha: number;
  scale: number;
}

/**
 * A short, self-contained visual marking the moment a Gravity tilt commits.
 *
 * @remarks
 * Independent of {@link AnimationQueue}, ticked each frame by game-controller's
 * loop. `angle` eases from `fromAngle` to `toAngle` so the ambient wash rotates
 * visibly instead of snapping; `alpha` is a sine pulse (fade in, peak, fade
 * out).
 */
export interface GravityShiftCue {
  fromAngle: number;
  toAngle: number;
  startTime: number;
  duration: number;
  progress: number;
  angle: number;
  alpha: number;
}

/**
 * A pulsing ring around the discs a Ration miss left unbroken.
 *
 * @remarks
 * Independent of {@link AnimationQueue}, like {@link GravityShiftCue}. It names discs by id
 * and is drawn wherever those discs currently sit, so a disc that moves or is cleared while
 * the ring is up is followed or simply no longer drawn. `alpha` is two sine pulses.
 */
export interface DiscFlash {
  discIds: readonly number[];
  startTime: number;
  duration: number;
  progress: number;
  alpha: number;
}
