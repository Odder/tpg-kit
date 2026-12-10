// The community and Games cards' seams to the services (D45), which the equivalence goldens can't
// isolate (there every case reads one mock, with localStorage as its storage): which cards need a
// provider, that each reads the NEAREST one, and what Collapsible keeps in `services.storage` and
// never in localStorage. And what no case reaches: the D38 ring class against the recorded one, and
// the entry's exports.
import { mounting } from './throws.test-utils';
import { routed as inRouter } from './router.test-utils';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type JSX, render } from '@solidjs/web';
import { Errored, flush as flushSolid } from 'solid-js';
import { afterEach, describe, expect, it } from 'vitest';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/cards-goldens.json';
import { colour, type Goldens } from './equiv.test-utils';
import {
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
  RoundLeaderboard,
  RoundSelector,
  SeasonCard,
  ServerSelect,
  ServicesProvider,
  ShareLinkButton,
  SoonBadge,
  StandingsTable,
  Stat,
  SubmissionTag,
  useCountUp,
  VisibilityBadge,
  VisibilityPanel,
} from './index';
import { createMockServices } from './mock';

const goldens = goldenFile as unknown as Goldens;
const NO_PROVIDER = /<ServicesProvider> provides them; .* has no provider above this read/;
const CHANNELS = Object.fromEntries(COLOR_TOKENS.map((t) => [t, channels(THEMES[DEFAULT_THEME][t])]));
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

// Every root is disposed after its test: an open search keeps a document listener until it unmounts.
const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) {
    try {
      dispose();
    } catch {}
  }
  document.body.innerHTML = '';
  localStorage.clear();
});

const mount = (view: () => JSX.Element) => {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(view, root);
  disposers.push(dispose);
  return dispose;
};
/** Inside a router: the cards that link need one, services or not. */
const routed = (view: () => JSX.Element) => mount(() => inRouter(view));
const text = () => document.body.textContent ?? '';
const meta = (o: Record<string, unknown> = {}) => ({
  schema_version: 1 as const,
  discord_id: '100000000000000002',
  display_name: 'player-b',
  display_name_source: 'discord_username' as const,
  point_count: 2,
  countries: ['DE'],
  country_count: 1,
  continents: ['EU'],
  continent_count: 1,
  last_updated_ms: 0,
  server: 'guild-a',
  ...o,
});
const game = { id: 7, name: 'Example TPG', admDivisionName: null, leaderboardLink: null, serverId: null, submissionsChannel: null };

describe('what needs the services', () => {
  it('the community CSV card, the server picker, the publish picker and Collapsible throw without a provider', () => {
    expect(mounting(() => inRouter(() => <CommunityCsvCard meta={meta()} />))).toThrow(NO_PROVIDER);
    expect(mounting(() => <ServerSelect value={null} onChange={() => {}} />)).toThrow(NO_PROVIDER);
    expect(mounting(() => inRouter(() => <PublishFromEditorPicker onPick={() => {}} />))).toThrow(NO_PROVIDER);
    expect(mounting(() => <Collapsible header="h">body</Collapsible>)).toThrow(NO_PROVIDER);
  });

  it('so do GameCard, StandingsTable and RoundLeaderboard: their links ask services.link (D45’s amendment), even with nothing to list', () => {
    expect(mounting(() => inRouter(() => <GameCard game={game} seasons={1} rounds={2} active={null} />))).toThrow(NO_PROVIDER);
    expect(mounting(() => inRouter(() => <StandingsTable standings={[]} />))).toThrow(NO_PROVIDER);
    expect(mounting(() => inRouter(() => <RoundLeaderboard field={[]} names={undefined} />))).toThrow(NO_PROVIDER);
  });

  it('the rest need none (a router for the ones that link)', () => {
    routed(() => (
      <>
        <VisibilityBadge visibility="private" />
        <DisclaimerBanner />
        <ShareLinkButton url="https://example.invalid/x" />
        <Avatar name="Player A" id="id-a" />
        <LiveBadge />
        <SoonBadge />
        <SubmissionTag status="submitted" />
        <Stat value={3} label="Rounds" />
        <FormatChip label="Standard" />
        <OverviewCard href="/games" accent="#e11d48" title="Overview" format="Standard" strip={<span />} />
        <SeasonCard href="/s" season={1} rounds={2} active={false} winner={null} />
        <PreGamePanel roster={[{ key: 'k', name: 'player-a' }]} />
        <RoundSelector rounds={[]} selected="all" onSelect={() => {}} />
        <Hero title="A title" backHref="/games" />
        <VisibilityPanel initialVisibility="list" initialAllowedUsers={[]} isSaving={false} saveError={null} onSave={() => {}} />
      </>
    ));
    for (const t of [
      'Private',
      'come straight from other players',
      'Copy link',
      'PA',
      'Live',
      'Soon',
      'Submitted',
      'Rounds',
      'Standard',
      'Overview',
      'No submissions yet',
      'Signed up',
      'A title',
      'Who can see this?',
    ])
      expect(text(), t).toContain(t);
    let probe = -1;
    mount(() => {
      const v = useCountUp(() => 0);
      probe = v();
      return null;
    });
    expect(probe).toBe(0);
  });

  it('VisibilityPanel too, until it shows the allow list’s search (UserSearch’s, which reads them)', () => {
    // The search mounts in an update, not at the mount, so its throw is caught where a page would
    // catch it, by an <Errored> above the panel: nobody catching it would stop Solid for good.
    const errors: unknown[] = [];
    mount(() => (
      <Errored
        fallback={(error) => {
          errors.push(error());
          return null;
        }}
      >
        <VisibilityPanel initialVisibility="list" initialAllowedUsers={[]} isSaving={false} saveError={null} onSave={() => {}} />
      </Errored>
    ));
    expect(errors).toEqual([]);
    (document.querySelector('button[aria-expanded]') as HTMLElement).click();
    flushSolid();
    expect(errors.map((e) => String((e as Error)?.message ?? e))).toEqual([expect.stringMatching(NO_PROVIDER)]);
  });

  it('each reads the nearest provider', async () => {
    const outer = createMockServices({ datasets: [] });
    const inner = createMockServices({ signedInAs: 'owner', storage: {} });
    let flagged = '';
    routed(() => (
      <ServicesProvider services={outer.services}>
        <ServicesProvider services={inner.services}>
          <CommunityCsvCard meta={meta()} />
          <ServerSelect value="guild-b" onChange={() => {}} />
          <PublishFromEditorPicker onPick={(p) => (flagged = p.label)} />
          <Collapsible header={<span>header</span>} storageKey="games:collapse:9">
            body
          </Collapsible>
          <VisibilityPanel initialVisibility="list" initialAllowedUsers={[]} isSaving={false} saveError={null} onSave={() => {}} />
        </ServicesProvider>
      </ServicesProvider>
    ));
    await flush();
    // the owner's servers, chip and options; the inner mock's datasets
    expect([...document.querySelectorAll('span')].map((s) => s.textContent)).toContain('SERVER-A');
    expect([...document.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['SERVER-A — Server A', 'SERVER-B — Server B']);
    expect((document.querySelector('select') as HTMLSelectElement).value).toBe('guild-b');
    expect(inner.control.calls()).toEqual(['ensureGuilds()']);
    expect(outer.control.calls()).toEqual([]);
    expect(text()).toContain('European landmarks');
    ([...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Harbours')) as HTMLElement).click();
    await flush();
    expect(flagged).toBe('Harbours');
    // Collapsible remembers in the inner storage
    ([...document.querySelectorAll('button')].find((b) => b.textContent?.includes('header')) as HTMLElement).click();
    expect(inner.control.storage()).toEqual({ 'games:collapse:9': '1' });
    expect(outer.control.storage()).toEqual({});
    // the allow list's search lists the inner provider's players
    (document.querySelector('button[aria-expanded]') as HTMLElement).click();
    flushSolid(); // the panel opens at the flush, and the field is in it
    (document.querySelector('input[placeholder="Add by name…"]') as HTMLElement).focus();
    await flush();
    expect([...document.querySelectorAll('div.cursor-pointer span.text-sm')].map((s) => s.textContent)).toEqual([
      'player-a',
      'player-b',
      'player-d',
      'player-c',
    ]);
  });
});

describe('Collapsible remembers in services.storage, under its own key, as recorded in localStorage', () => {
  /** A click, and Solid flushed: the next toggle starts from what this one shows. */
  const toggle = () => {
    (document.querySelector('button') as HTMLElement).click();
    flushSolid();
  };
  const open = () => document.body.textContent?.includes('body') ?? false;
  const collapsible = (props: { storageKey?: string; defaultOpen?: boolean }) => (
    <Collapsible header={<span>header</span>} {...props}>
      <span>body</span>
    </Collapsible>
  );

  it.skipIf(recording())('the key is the storageKey itself, the value "1" or "0"; localStorage is never touched', () => {
    const { services, control } = createMockServices();
    mount(() => <ServicesProvider services={services}>{collapsible({ storageKey: 'games:collapse:7' })}</ServicesProvider>);
    expect(open()).toBe(false);
    expect(control.storage()).toEqual({});
    toggle();
    expect(open()).toBe(true);
    expect(control.storage()).toEqual({ 'games:collapse:7': '1' });
    toggle();
    expect(control.storage()).toEqual({ 'games:collapse:7': '0' });
    toggle();
    // what was stored for the same three toggles (the goldens, recorded in localStorage)
    expect(control.storage()).toEqual(goldens.cases['Collapsible: remembering its state'].storage);
    expect(localStorage.length).toBe(0);
  });

  it('reads "1" as open and anything else as closed, over the default; without a key nothing is stored', () => {
    const { services, control } = createMockServices({ storage: { a: '1', b: '0', c: 'yes' } });
    mount(() => (
      <ServicesProvider services={services}>
        {collapsible({ storageKey: 'a' })}
        {collapsible({ storageKey: 'b', defaultOpen: true })}
        {collapsible({ storageKey: 'c', defaultOpen: true })}
        {collapsible({ storageKey: 'd', defaultOpen: true })}
        {collapsible({ defaultOpen: true })}
      </ServicesProvider>
    ));
    expect([...document.querySelectorAll('span')].filter((s) => s.textContent === 'body')).toHaveLength(3);
    const buttons = [...document.querySelectorAll('button')] as HTMLElement[];
    buttons[4].click();
    expect(control.storage()).toEqual({ a: '1', b: '0', c: 'yes' });
    buttons[3].click();
    expect(control.storage()).toEqual({ a: '1', b: '0', c: 'yes', d: '0' });
  });

  it('a storage that throws reads as unset and keeps the toggle working', () => {
    const { services } = createMockServices();
    const refusing = {
      ...services,
      storage: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('full');
        },
        removeItem: () => {},
      },
    };
    mount(() => <ServicesProvider services={refusing}>{collapsible({ storageKey: 'k', defaultOpen: true })}</ServicesProvider>);
    expect(open()).toBe(true);
    toggle();
    expect(open()).toBe(false);
  });
});

describe('the colours (D38)', () => {
  const src = dirname(fileURLToPath(import.meta.url));
  const read = (f: string) => readFileSync(join(src, f), 'utf8');

  it('CommunityCsvCard’s own-card ring is the accent green at 0.1, from its token', () => {
    const ring = 'shadow-[0_0_0_1px_rgb(var(--tpg-accent-green)_/_0.1)]';
    expect(colour(ring.replace(/^shadow-\[(.*)\]$/, '$1').replaceAll('_', ' '), CHANNELS)).toBe('0 0 0 1px rgb(34 197 94 / 0.1)');
    // and it is the class the card renders for your own CSV
    const { services } = createMockServices();
    routed(() => (
      <ServicesProvider services={services}>
        <CommunityCsvCard meta={meta()} isOwn />
      </ServicesProvider>
    ));
    expect(document.querySelector('div.rounded-lg')?.classList.contains(ring)).toBe(true);
  });

  it('the TS constants keep their values where an alpha is appended', () => {
    expect(THEMES[DEFAULT_THEME]['accent-yellow']).toBe('#eab308');
    expect(THEMES[DEFAULT_THEME]['text-muted']).toBe('#64748b');
    for (const f of ['features/Games/GameCard.tsx', 'features/Games/SeasonCard.tsx']) expect(read(f), f).toContain("THEMES[DEFAULT_THEME]['accent-yellow']");
    expect(read('features/Games/StandingsTable.tsx')).toContain("MEDAL[props.s.rank - 1] ?? THEMES[DEFAULT_THEME]['text-muted']");
  });
});

describe('the entry', () => {
  it('@tpg-kit/widgets exports the community and Games cards', async () => {
    const widgets = (await import('./index')) as Record<string, unknown>;
    for (const name of [
      'VisibilityPanel',
      'VisibilityBadge',
      'DisclaimerBanner',
      'CommunityCsvCard',
      'ServerSelect',
      'PublishFromEditorPicker',
      'ShareLinkButton',
      'Avatar',
      'Collapsible',
      'FormatChip',
      'GameCard',
      'OverviewCard',
      'Stat',
      'Hero',
      'LiveBadge',
      'SoonBadge',
      'PreGamePanel',
      'RoundLeaderboard',
      'RoundSelector',
      'SeasonCard',
      'StandingsTable',
      'SubmissionTag',
      'useCountUp',
    ])
      expect(typeof widgets[name], name).toBe('function');
    // the Games barrel brings GamesMap with the cards
    expect(typeof widgets.GamesMap).toBe('function');
  });
});
