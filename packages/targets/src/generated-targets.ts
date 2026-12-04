// toGeneratedTargets, the target store's conversion. The store itself is @tpg-kit/widgets'
// (createTargetStore, D47), beside TargetCard.
import type { Coordinate, TargetMode } from '@tpg-kit/geo';
import type { GeneratedTarget } from './types';

/**
 * Target entries in generator shape, for everything that talks *about* a round's
 * targets — announcements, map links, exports. A target typed in by hand is the
 * same kind of thing as a generated one, so this is the only conversion needed.
 *
 * The mode decides the shape: a line end left over from an earlier mode doesn't
 * leak a second coordinate into a point round, and only circles carry a radius.
 */
export function toGeneratedTargets(
  targets: readonly { coord: Coordinate; lineEnd: Coordinate | null }[],
  mode: TargetMode,
  circleRadius: number,
): GeneratedTarget[] {
  return targets.map((t) => ({
    coord: t.coord,
    ...(mode === 'line' && t.lineEnd ? { lineEnd: t.lineEnd } : {}),
    ...(mode === 'circle' ? { radius: circleRadius } : {}),
  }));
}
