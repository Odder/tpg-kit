// The data-source widgets' props, pinned at the type level (`pnpm typecheck` compiles it) against the
// shapes transcribed below. PolygonFilter takes the page's polygon filter as `filter` (D46), typed as
// @tpg-kit/map's PolygonFilterState plus the three other exports of the store it reads.
import type { CommunityCsvListEntry } from '@tpg-kit/client';
import type { Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import type { PolygonFilterState } from '@tpg-kit/map';
import type { JSX } from '@solidjs/web';
import type { Accessor } from 'solid-js';
import { describe, expectTypeOf, it } from 'vitest';
import type { DataSourcePicker, PolygonFilterProps, PolygonFilterWidgetState, TrackerPausedNotice, UserSearchProps } from './index';

interface OldDataSourcePickerProps {
  label?: string;
  storageKey?: string;
  onDataLoaded: (points: Point[], source: 'user' | 'csv' | 'community', name: string, discordId?: string) => void;
  userRequest?: { id: string; name: string } | null;
  onUserRequestConsumed?: () => void;
  keepNearby?: boolean;
}
interface OldUserSearchProps {
  onSelect: (user: User) => void;
  placeholder?: string;
  initialQuery?: string;
  autofocus?: boolean;
  inputClass?: string;
  communityEntries?: CommunityCsvListEntry[];
  onSelectCommunity?: (entry: CommunityCsvListEntry) => void;
}
interface OldPolygonFilterProps {
  storageKey?: string;
  totalPoints?: Accessor<number>;
  filteredPoints?: Accessor<number>;
}
/** The transcribed props, and the filter. */
interface OldPolygonFilterPropsWithFilter extends OldPolygonFilterProps {
  filter: PolygonFilterWidgetState;
}
/** The exports PolygonFilter read beside map's PolygonFilterState. */
interface OldPolygonFilterStoreRest {
  polygonFilterMode: Accessor<'inside' | 'outside'>;
  setPolygonFilterMode: (mode: 'inside' | 'outside') => void;
  loadPolygonFilterFromMyMaps: (url: string) => Promise<void>;
}

describe('the pinned props (a type-level test)', () => {
  it('DataSourcePicker, UserSearch and TrackerPausedNotice: their pinned props', () => {
    expectTypeOf<Parameters<typeof DataSourcePicker>[0]>().toEqualTypeOf<OldDataSourcePickerProps>();
    expectTypeOf<ReturnType<typeof DataSourcePicker>>().toEqualTypeOf<JSX.Element>();
    expectTypeOf<UserSearchProps>().toEqualTypeOf<OldUserSearchProps>();
    expectTypeOf<Parameters<typeof TrackerPausedNotice>[0]>().toEqualTypeOf<{ class?: string }>();
  });

  it('PolygonFilter: the pinned props and the filter (the store’s exports it reads)', () => {
    expectTypeOf<PolygonFilterProps>().toEqualTypeOf<OldPolygonFilterPropsWithFilter>();
    expectTypeOf<PolygonFilterWidgetState>().toMatchTypeOf<PolygonFilterState>();
    expectTypeOf<Omit<PolygonFilterWidgetState, keyof PolygonFilterState>>().toEqualTypeOf<OldPolygonFilterStoreRest>();
    expectTypeOf<Pick<PolygonFilterWidgetState, keyof PolygonFilterState>>().toEqualTypeOf<Pick<PolygonFilterState, keyof PolygonFilterState>>();
  });
});
