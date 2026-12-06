// Mounting the host's round pages and pieces for their cases (round.cases.test-utils.ts), as
// frame.mount.test-utils.tsx mounts the frame: each tab a fresh module registry, so this module is
// imported in the tab's own registry (the tab's `load`) and its JSX, render() and router are the
// pages' copies. The cases module itself touches only the DOM.
//
// Two views: the app's (the sign-in gate around the page, inside the test's Frame), or a bench: one of the
// round's pieces the frame doesn't show on these pages (they're the Submissions, Leaderboard and
// Communications pages' pieces), mounted on its own with what its page would
// hand it, and what it hands back written into the DOM (`data-bench`).
import { parseDelimitedSubmissions as parseDelimited } from '@tpg-kit/import';
import { createRouter, memoryHistory } from '@solidjs/router';
import { type JSX, render } from '@solidjs/web';
import { createSignal, flush } from 'solid-js';
import { caseSite } from './site-cases.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the pages' components are taken as they are
type Component = (props: any) => JSX.Element;

/** What a tab mounts: the page, the gate and the frame, and the round's pieces. */
export interface RoundParts {
  Host: Component;
  RequireAuth: Component;
  Frame: Component;
  CsvImportModal: Component;
  KmlTrackerModal: Component;
  TokenInput: Component;
  FormulaModal: Component;
  ScoreAsControl: Component;
  EliminationsCard: Component;
  PairingsCard: Component;
}

export type Bench = 'csv' | 'kml' | 'tokens' | 'formula' | 'scoreAs' | 'cards';

export interface Mounted {
  where(): string;
  go(url: string): void;
  /** This tab's Solid, flushed: what a browser does between two events (the cases fire theirs in one go). */
  flush(): void;
  dispose(): void;
}

const out = (name: string, value: unknown) => <pre data-bench={name}>{JSON.stringify(value)}</pre>;

/** A spreadsheet paste: a header row, a player column and one coordinate column, one row it can't read. */
export const CSV_ONE_COLUMN = 'Player,Where,Note\nplayer-a,"41.9, 12.5",first\nplayer-b,"-33.9, 18.4",\nplayer-c,nowhere,late\n';
/** The same with latitude and longitude apart. */
export const CSV_LAT_LNG = 'name\tlat\tlng\nplayer-a\t41.9\t12.5\nplayer-b\t-33.9\t18.4\n';

function CsvBench(props: { Modal: Component }) {
  const [table, setTable] = createSignal<ReturnType<typeof parseDelimited> | null>(null);
  const [open, setOpen] = createSignal(false);
  const [imported, setImported] = createSignal<unknown[]>([]);
  const [closed, setClosed] = createSignal(0);
  return (
    <div>
      <button
        type="button"
        onClick={() => {
          setTable(parseDelimited(CSV_ONE_COLUMN));
          setOpen(true);
        }}
      >
        bench: paste a sheet
      </button>
      <button
        type="button"
        onClick={() => {
          setTable(parseDelimited(CSV_LAT_LNG));
          setOpen(true);
        }}
      >
        bench: paste a sheet with lat and lng
      </button>
      {out('imported', imported())}
      {out('closed', closed())}
      <props.Modal
        open={open()}
        table={table}
        onClose={() => {
          setOpen(false);
          setClosed((n) => n + 1);
        }}
        onImport={(messages: unknown[]) => setImported(messages)}
      />
    </div>
  );
}

function KmlBench(props: { Modal: Component }) {
  const [open, setOpen] = createSignal(true);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        bench: open
      </button>
      {out('open', open())}
      <props.Modal isOpen={open()} onClose={() => setOpen(false)} slug="cup-a" />
    </div>
  );
}

function TokenBench(props: { Input: Component }) {
  const [value, setValue] = createSignal('Round {round}: {name}\\t{points}');
  const [active, setActive] = createSignal<string | null>(null);
  const [focused, setFocused] = createSignal(0);
  // biome-ignore lint/suspicious/noExplicitAny: the page's TokenInputApi
  let api: any;
  return (
    <div>
      <button type="button" onClick={() => api.insert('{rank}')}>
        bench: insert {'{rank}'}
      </button>
      <button type="button" onClick={() => api.applyModifier('{points:1}')}>
        bench: format the chip
      </button>
      <button type="button" onClick={() => setValue('{name} · {unknownToken}\\n')}>
        bench: set the template
      </button>
      {out('value', value())}
      {out('active', active())}
      {out('focused', focused())}
      <props.Input
        value={value()}
        onInput={setValue}
        onFocus={() => setFocused((n) => n + 1)}
        placeholder="Type a row"
        api={(a: unknown) => (api = a)}
        onActiveToken={setActive}
        scorer="closest"
      />
    </div>
  );
}

function FormulaBench(props: { Modal: Component }) {
  const [open, setOpen] = createSignal(true);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        bench: open
      </button>
      {out('open', open())}
      <props.Modal open={open()} onClose={() => setOpen(false)} />
    </div>
  );
}

/** Three other submissions a coordinate could be scored as, the nearest last. */
const CANDIDATES = [
  { fingerprint: 'fp-b', entry: 0, player: 'player-b', at: { lat: 42, lng: 12.6 }, awayKm: 55.2, targetLabel: '61.0 km', excluded: false },
  { fingerprint: 'fp-c', entry: 0, player: 'player-c', at: { lat: 40, lng: 10 }, awayKm: 250.4, targetLabel: null, excluded: true },
  { fingerprint: 'fp-d', entry: 1, player: 'player-d', at: { lat: 41.6, lng: 12.4 }, awayKm: 12.75, targetLabel: '9.10 km', excluded: false },
];

function ScoreAsBench(props: { Control: Component }) {
  const [value, setValue] = createSignal<unknown>(undefined);
  const [open, setOpen] = createSignal(false);
  return (
    <div>
      {out('value', value() ?? null)}
      {out('open', open())}
      <props.Control
        value={value()}
        resolved={true}
        scoredDistance={value() ? '12.75 km' : null}
        submittedDistance="61.0 km"
        candidates={CANDIDATES}
        onChange={(v: unknown) => setValue(v ?? undefined)}
        open={open()}
        onOpenChange={setOpen}
        leading={<span>from: player-a</span>}
      />
    </div>
  );
}

function bench(parts: RoundParts, which: Bench): JSX.Element {
  switch (which) {
    case 'csv':
      return <CsvBench Modal={parts.CsvImportModal} />;
    case 'kml':
      return <KmlBench Modal={parts.KmlTrackerModal} />;
    case 'tokens':
      return <TokenBench Input={parts.TokenInput} />;
    case 'formula':
      return <FormulaBench Modal={parts.FormulaModal} />;
    case 'scoreAs':
      return <ScoreAsBench Control={parts.ScoreAsControl} />;
    case 'cards':
      return (
        <div>
          <parts.EliminationsCard />
          <parts.PairingsCard standalone />
        </div>
      );
  }
}

export function mount(parts: RoundParts, url: string, opts: { bench?: Bench } = {}): Mounted {
  // The sign-in stays the case's (the gate is the frame's cases'), read through a getter as frame.mount's.
  const site = caseSite();
  const [user] = createSignal(site.user);
  Object.defineProperty(site, 'user', { configurable: true, enumerable: true, get: user });
  // One router for the mount, on a memory history that starts at `url`. The page is the router's
  // layout, as the app's frame is; the one route under it matches everything and renders nothing.
  const history = memoryHistory(url);
  const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history });
  const root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  const { Host, RequireAuth, Frame } = parts;
  const dispose = render(
    () => (
      <Router>
        {() => (
          <Frame>
            <RequireAuth>{opts.bench ? bench(parts, opts.bench) : <Host />}</RequireAuth>
          </Frame>
        )}
      </Router>
    ),
    root,
  );
  // What mounted shows before this returns, as it did when a render was synchronous.
  flush();
  return {
    where: () => history.get(),
    flush,
    go: (to) => {
      history.set({ value: to, scroll: false });
      flush();
    },
    dispose: () => {
      dispose();
      flush();
      root.remove();
    },
  };
}
