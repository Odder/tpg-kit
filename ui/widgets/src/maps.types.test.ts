// The map widgets' props, pinned at the type level (`pnpm typecheck` compiles it) against the shapes
// transcribed below. The map theme comes through the services (D45), the theme colours through the
// tokens (D38). Coordinate and Point are @tpg-kit/geo's.
import type { Coordinate, Point } from '@tpg-kit/geo';
import { describe, expectTypeOf, it } from 'vitest';
import type { CommunityMap, GamesMap, MapField, MapPreviewModal } from './index';

type Props<F extends (props: never) => unknown> = Parameters<F>[0];

interface OldMapField {
  coord: Coordinate;
  place: number;
  pending?: boolean;
  color?: string;
  name?: string;
  points?: number;
  distanceKm?: number;
}
interface OldGamesMapProps {
  target: Coordinate | null;
  field?: OldMapField[];
  arcsForTop?: number;
  class?: string;
}
interface OldCommunityMapProps {
  points: Point[];
  class?: string;
  showCountBadge?: boolean;
  fitToBounds?: boolean;
}
interface OldMapPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  points: Point[];
}

describe('the map widgets keep their props', () => {
  it('GamesMap and MapField', () => {
    expectTypeOf<MapField>().toEqualTypeOf<OldMapField>();
    expectTypeOf<Props<typeof GamesMap>>().toEqualTypeOf<OldGamesMapProps>();
  });

  it('CommunityMap', () => {
    expectTypeOf<Props<typeof CommunityMap>>().toEqualTypeOf<OldCommunityMapProps>();
  });

  it('MapPreviewModal', () => {
    expectTypeOf<Props<typeof MapPreviewModal>>().toEqualTypeOf<OldMapPreviewModalProps>();
  });
});
