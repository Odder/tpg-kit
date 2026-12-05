// The community and Games cards' props, pinned at the type level (`pnpm typecheck` compiles it)
// against the shapes transcribed below. The sign-in, the servers, the datasets and Collapsible's
// storage come through the services (D45), the theme colours through the tokens (D38), never a prop.
// The types the props name: CommunityCsvMeta and Visibility from @tpg-kit/client, the games' shapes
// from @tpg-kit/board, TpgServer from the services (services.types.test.ts pins it).
import type { Game, Round, ScoredSubmission, SeasonStanding } from '@tpg-kit/board';
import type { CommunityCsvMeta, Visibility } from '@tpg-kit/client';
import type { JSX } from '@solidjs/web';
import type { Accessor } from 'solid-js';
import { describe, expectTypeOf, it } from 'vitest';
import type {
  Avatar,
  Collapsible,
  CommunityCsvCard,
  DisclaimerBanner,
  FormatChip,
  GameCard,
  Hero,
  LiveBadge,
  OverviewCard,
  PreGamePanel,
  PublishFromEditorPicker,
  PublishPick,
  RoundLeaderboard,
  RoundSelection,
  RoundSelector,
  SeasonCard,
  SeasonWinner,
  ServerSelect,
  ShareLinkButton,
  SoonBadge,
  StandingsTable,
  Stat,
  SubmissionTag,
  SubStatus,
  TpgServer,
  useCountUp,
  VisibilityBadge,
  VisibilityPanel,
} from './index';

type Props<F extends (props: never) => unknown> = Parameters<F>[0];

interface OldVisibilityPanelProps {
  initialVisibility: Visibility;
  initialAllowedUsers: string[];
  isSaving: boolean;
  saveError: string | null;
  onSave: (visibility: Visibility, allowedUsers: string[]) => void;
}
interface OldVisibilityBadgeProps {
  visibility?: Visibility;
  size?: 'sm' | 'md';
}
interface OldCommunityCsvCardProps {
  meta: CommunityCsvMeta;
  onView?: () => void;
  onUse?: () => void;
  isOwn?: boolean;
}
interface OldServerSelectProps {
  value: string | null | undefined;
  onChange: (server: TpgServer | null) => void;
  noneLabel?: string;
  class?: string;
  disabled?: boolean;
}
interface OldPublishPick {
  canonicalCsv: string;
  rowCount: number;
  label: string;
  datasetId: string | null;
}
interface OldPublishFromEditorPickerProps {
  onPick: (pick: OldPublishPick) => void;
  highlightDatasetId?: string | null;
}
interface OldShareLinkButtonProps {
  url?: string;
  title?: string;
  label?: string;
  class?: string;
}
interface OldAvatarProps {
  name: string;
  id: string;
  size?: number;
  class?: string;
}
interface OldCollapsibleProps {
  header: JSX.Element;
  children: JSX.Element;
  defaultOpen?: boolean;
  storageKey?: string;
  accent?: string;
  class?: string;
}
interface OldGameCardProps {
  game: Game;
  seasons: number;
  rounds: number;
  active: Round | null;
  players?: number;
  accent?: string;
  format?: string;
  season?: number;
  submission?: OldSubStatus;
}
interface OldOverviewCardProps {
  href: string;
  accent: string;
  title: string;
  format: string;
  meta?: string;
  badge?: JSX.Element;
  strip: JSX.Element;
  footer?: JSX.Element;
}
/** OverviewCard's props (D45's amendment): the transcribed ones, with href null for a page the site doesn't ship. */
interface OverviewCardPropsNow extends Omit<OldOverviewCardProps, 'href'> {
  href: string | null;
}
interface OldHeroProps {
  eyebrow?: string;
  title: string;
  subtitle?: JSX.Element;
  backHref?: string;
  backLabel?: string;
  right?: JSX.Element;
  children?: JSX.Element;
}
interface OldLiveBadgeProps {
  label?: string;
  class?: string;
}
interface OldPreGamePanelProps {
  roster: { key: string; name: string }[];
}
interface OldRoundLeaderboardProps {
  field: ScoredSubmission[];
  names: Map<string, string> | undefined;
  live?: boolean;
  estimate?: boolean;
}
type OldRoundSelection = number | 'all';
interface OldRoundSelectorProps {
  rounds: Round[];
  selected: OldRoundSelection;
  onSelect: (value: OldRoundSelection) => void;
}
interface OldSeasonWinner {
  name: string;
  discordId: string;
  points: number;
}
interface OldSeasonCardProps {
  href: string;
  season: number;
  rounds: number;
  active: boolean;
  winner: OldSeasonWinner | null | undefined;
  estimate?: boolean;
  accent?: string;
}
interface OldStandingsTableProps {
  standings: SeasonStanding[];
  showPodium?: boolean;
  estimate?: boolean;
}
type OldSubStatus = 'submitted' | 'missing' | 'none';

describe('the pinned props (a type-level test)', () => {
  it('the community cards', () => {
    expectTypeOf<Props<typeof VisibilityPanel>>().toEqualTypeOf<OldVisibilityPanelProps>();
    expectTypeOf<Props<typeof VisibilityBadge>>().toEqualTypeOf<OldVisibilityBadgeProps>();
    expectTypeOf<Parameters<typeof DisclaimerBanner>>().toEqualTypeOf<[]>();
    expectTypeOf<Props<typeof CommunityCsvCard>>().toEqualTypeOf<OldCommunityCsvCardProps>();
    expectTypeOf<Props<typeof ServerSelect>>().toEqualTypeOf<OldServerSelectProps>();
    expectTypeOf<PublishPick>().toEqualTypeOf<OldPublishPick>();
    expectTypeOf<Props<typeof PublishFromEditorPicker>>().toEqualTypeOf<OldPublishFromEditorPickerProps>();
    expectTypeOf<Props<typeof ShareLinkButton>>().toEqualTypeOf<OldShareLinkButtonProps>();
  });

  it('the Games cards', () => {
    expectTypeOf<Props<typeof Avatar>>().toEqualTypeOf<OldAvatarProps>();
    expectTypeOf<Props<typeof Collapsible>>().toEqualTypeOf<OldCollapsibleProps>();
    expectTypeOf<Props<typeof GameCard>>().toEqualTypeOf<OldGameCardProps>();
    // D45's amendment: href may be null, the card without a link; the rest as transcribed.
    expectTypeOf<Props<typeof OverviewCard>>().toEqualTypeOf<OverviewCardPropsNow>();
    expectTypeOf<OldOverviewCardProps['href']>().toMatchTypeOf<Props<typeof OverviewCard>['href']>();
    expectTypeOf<Props<typeof FormatChip>>().toEqualTypeOf<{ label: string }>();
    expectTypeOf<Props<typeof Stat>>().toEqualTypeOf<{ value: string | number | JSX.Element; label: string }>();
    expectTypeOf<Props<typeof Hero>>().toEqualTypeOf<OldHeroProps>();
    expectTypeOf<Props<typeof LiveBadge>>().toEqualTypeOf<OldLiveBadgeProps>();
    expectTypeOf<Props<typeof SoonBadge>>().toEqualTypeOf<{ class?: string }>();
    expectTypeOf<Props<typeof PreGamePanel>>().toEqualTypeOf<OldPreGamePanelProps>();
    expectTypeOf<Props<typeof RoundLeaderboard>>().toEqualTypeOf<OldRoundLeaderboardProps>();
    expectTypeOf<RoundSelection>().toEqualTypeOf<OldRoundSelection>();
    expectTypeOf<Props<typeof RoundSelector>>().toEqualTypeOf<OldRoundSelectorProps>();
    expectTypeOf<SeasonWinner>().toEqualTypeOf<OldSeasonWinner>();
    expectTypeOf<Props<typeof SeasonCard>>().toEqualTypeOf<OldSeasonCardProps>();
    expectTypeOf<Props<typeof StandingsTable>>().toEqualTypeOf<OldStandingsTableProps>();
    expectTypeOf<SubStatus>().toEqualTypeOf<OldSubStatus>();
    expectTypeOf<Props<typeof SubmissionTag>>().toEqualTypeOf<{ status: OldSubStatus }>();
  });

  it('each renders JSX, and useCountUp keeps its signature', () => {
    type Cards =
      | typeof VisibilityPanel
      | typeof VisibilityBadge
      | typeof DisclaimerBanner
      | typeof CommunityCsvCard
      | typeof ServerSelect
      | typeof PublishFromEditorPicker
      | typeof ShareLinkButton
      | typeof Avatar
      | typeof Collapsible
      | typeof GameCard
      | typeof OverviewCard
      | typeof Hero
      | typeof PreGamePanel
      | typeof RoundLeaderboard
      | typeof RoundSelector
      | typeof SeasonCard
      | typeof StandingsTable
      | typeof SubmissionTag;
    expectTypeOf<ReturnType<Cards>>().toEqualTypeOf<JSX.Element>();
    expectTypeOf<typeof useCountUp>().toEqualTypeOf<(target: () => number, durationMs?: number) => Accessor<number>>();
  });
});
