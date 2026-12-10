// The equivalence cases of the pilots (the Fair Draw badges, the two warning modals and
// AddPointModal). pilots.equivalence.test.tsx plays them and compares with the goldens, or writes the
// goldens from them when it records. A case may only use props and events.
//
// Every name and label here is synthetic (D24). The drand values are public (QuickNet's chain hash,
// genesis and a recorded round's signature, as in @tpg-kit/fairdraw's tests). No number shown here
// reaches 1,000 where a component calls toLocaleString(), so the recordings don't depend on the
// machine's locale.
import type { JSX } from '@solidjs/web';
import { createSignal } from 'solid-js';
import { $, $$, type Case, click, key, type Log, typeInto } from './equiv.test-utils';

/** The components the cases play on (the Kit). */
// biome-ignore lint/suspicious/noExplicitAny: the components are taken as they are.
type C = (props: any) => JSX.Element;
export interface Kit {
  AirgapBadge: C;
  EntropyProgress: C;
  ManualBeacon: C;
  BackendSuggestionModal: C;
  VoronoiWarningModal: C;
  AddPointModal: C;
  /** The hook itself, which the modal's gate comes from. */
  useVoronoiGate: (opts: { wanted: () => boolean; setWanted: (v: boolean) => void; pointCount: () => number }) => {
    active: () => boolean;
    request: (checked: boolean) => void;
    warningOpen: () => boolean;
    acceptWarning: () => void;
    dismissWarning: () => void;
    pointCount: () => number;
  };
}

/** QuickNet (drand's 3-second chain): its hash, and round 29168212 with its public signature. */
const CHAIN_HASH = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';
const ROUND = 29168212;
const SIGNATURE = 'a0ed66451bb6fe6ab626cac2bbbe4bea66e70e8fc7f6bd1138aef8a1e0cab8a9d6f0c2b240e24f54be805c31fd719c13';
/** ROUND's scheduled time in ms: genesis 1692803367 + (ROUND - 1) × 3 s. Round n is ROUND_MS + 3000 × (n - ROUND). */
const ROUND_MS = (1692803367 + (ROUND - 1) * 3) * 1000;
/** Made-up randomness values (64 hex digits, no long digit runs). */
const HEX_A = 'ab'.repeat(32);
const HEX_B = 'cd'.repeat(32);
const HEX_C = 'ef'.repeat(32);

const byText = (selector: string, text: string) => $$(selector).find((e) => e.textContent?.trim() === text) ?? null;
const button = (text: string) => byText('button', text);
const shiftEnter = (e: Element | null) => e?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }));

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (c: Case) => out.push(c);

  // ─── AirgapBadge ───
  add({ id: 'AirgapBadge', view: () => <k.AirgapBadge /> });

  // ─── EntropyProgress: before the draw (rounds arriving), while fetching, and live ───
  const five = [0, 1, 2, 3, 4].map((i) => ROUND + i);
  add({ id: 'EntropyProgress one round, not fetching', view: () => <k.EntropyProgress rounds={[ROUND]} nowMs={ROUND_MS + 60_000} /> });
  add({ id: 'EntropyProgress five rounds, none published', view: () => <k.EntropyProgress rounds={five} nowMs={ROUND_MS - 1000} /> });
  add({ id: 'EntropyProgress five rounds, two published', view: () => <k.EntropyProgress rounds={five} nowMs={ROUND_MS + 3000} /> });
  add({ id: 'EntropyProgress five rounds, all published', view: () => <k.EntropyProgress rounds={five} nowMs={ROUND_MS + 12_000} fetching={null} /> });
  add({ id: 'EntropyProgress fetching three of five', view: () => <k.EntropyProgress rounds={five} nowMs={ROUND_MS} fetching={{ done: 3, total: 5 }} /> });
  add({ id: 'EntropyProgress one round, fetching it', view: () => <k.EntropyProgress rounds={[ROUND]} nowMs={ROUND_MS} fetching={{ done: 0, total: 1 }} /> });
  add({ id: 'EntropyProgress fetching nothing', view: () => <k.EntropyProgress rounds={five} nowMs={ROUND_MS} fetching={{ done: 0, total: 0 }} /> });
  // two thirds: the bars' widths round (67%), they don't truncate
  add({ id: 'EntropyProgress three rounds, two published', view: () => <k.EntropyProgress rounds={five.slice(0, 3)} nowMs={ROUND_MS + 3000} /> });
  add({
    id: 'EntropyProgress fetching two of three',
    view: () => <k.EntropyProgress rounds={five.slice(0, 3)} nowMs={ROUND_MS} fetching={{ done: 2, total: 3 }} />,
  });
  {
    const [now, setNow] = createSignal(ROUND_MS - 1000);
    const [fetching, setFetching] = createSignal<{ done: number; total: number } | null>(null);
    add({
      id: 'EntropyProgress live: the clock moves, then a fetch runs',
      before: () => {
        setNow(ROUND_MS - 1000);
        setFetching(null);
      },
      view: () => <k.EntropyProgress rounds={five} nowMs={now()} fetching={fetching()} />,
      steps: [
        { name: 'three published', act: () => void setNow(ROUND_MS + 6000) },
        { name: 'all published', act: () => void setNow(ROUND_MS + 60_000) },
        { name: 'fetching one of five', act: () => void setFetching({ done: 1, total: 5 }) },
        { name: 'fetching five of five', act: () => void setFetching({ done: 5, total: 5 }) },
        { name: 'fetch over', act: () => void setFetching(null) },
      ],
    });
  }

  // ─── ManualBeacon: one round and three, offline, pastes that work and ones that don't ───
  const three = [ROUND, ROUND + 1, ROUND + 2];
  const beacon =
    (rounds: number[], extra: Record<string, unknown> = {}) =>
    (log: Log) => <k.ManualBeacon rounds={rounds} chainHash={CHAIN_HASH} onVerify={(r: string[]) => log(`verify ${JSON.stringify(r)}`)} {...extra} />;
  const verify = { name: 'click verify', act: () => click($('button')) }; // its only button
  add({ id: 'ManualBeacon one round', view: beacon([ROUND]), steps: [verify] });
  add({ id: 'ManualBeacon one round, offline', view: beacon([ROUND], { offline: true }) });
  add({
    id: 'ManualBeacon one round: bare randomness',
    view: beacon([ROUND]),
    steps: [{ name: 'type it', act: () => typeInto($('textarea'), `  ${HEX_A.toUpperCase()}  `) }, verify],
  });
  add({
    id: "ManualBeacon one round: the round's JSON, with its signature",
    view: beacon([ROUND]),
    steps: [{ name: 'paste the page', act: () => typeInto($('textarea'), JSON.stringify({ round: ROUND, signature: SIGNATURE })) }, verify],
  });
  add({
    id: "ManualBeacon one round: something that isn't a round",
    view: beacon([ROUND]),
    steps: [{ name: 'type junk', act: () => typeInto($('textarea'), 'no randomness here') }, verify],
  });
  add({ id: 'ManualBeacon three rounds, offline', view: beacon(three, { offline: true }) });
  add({
    id: 'ManualBeacon three rounds: two of them, and one this draw does not need',
    view: beacon(three),
    steps: [
      {
        name: 'paste',
        act: () =>
          typeInto(
            $('textarea'),
            [
              { round: ROUND + 2, randomness: HEX_C },
              { round: ROUND, randomness: HEX_A },
              { round: ROUND + 7, randomness: HEX_B },
            ]
              .map((b) => JSON.stringify(b))
              .join('\n'),
          ),
      },
      verify,
    ],
  });
  add({
    id: 'ManualBeacon three rounds: all of them, in any order',
    view: beacon(three),
    steps: [
      {
        name: 'paste',
        act: () =>
          typeInto(
            $('textarea'),
            `page one ${JSON.stringify({ round: ROUND + 1, randomness: HEX_B })} … ${JSON.stringify({ round: ROUND + 2, randomness: HEX_C })} ${JSON.stringify({ round: ROUND, randomness: HEX_A })}`,
          ),
      },
      verify,
    ],
  });
  add({
    id: 'ManualBeacon three rounds: two wrong ones only',
    view: beacon(three),
    steps: [
      {
        name: 'paste',
        act: () =>
          typeInto($('textarea'), `${JSON.stringify({ round: ROUND + 8, randomness: HEX_A })}${JSON.stringify({ round: ROUND + 9, randomness: HEX_B })}`),
      },
    ],
  });
  add({
    id: 'ManualBeacon busy',
    view: beacon([ROUND], { busy: true }),
    steps: [{ name: 'type it', act: () => typeInto($('textarea'), HEX_B) }, verify],
  });

  // ─── BackendSuggestionModal (Modal underneath: Escape, the backdrop, ×) ───
  for (const viewport of ['desktop', 'phone'] as const)
    for (const gpu of [false, true]) {
      const tag = `${viewport}${gpu ? ', with WebGPU' : ''}`;
      add({
        id: `BackendSuggestionModal ${tag}: switch`,
        viewport,
        view: (log) => (
          <k.BackendSuggestionModal
            isOpen
            combinations={640}
            onSwitchDelusional={() => log('delusional')}
            onSwitchGpu={gpu ? () => log('gpu') : undefined}
            onDismiss={() => log('dismiss')}
          />
        ),
        steps: [
          { name: 'Delusional', act: () => click(button('Switch to Delusional')) },
          ...(gpu ? [{ name: 'WebGPU', act: () => click(button('Switch to WebGPU')) }] : []),
          { name: 'continue with WASM', act: () => click(button('Continue with WASM anyway')) },
          { name: 'Escape', act: () => void key(document.body, 'Escape') },
        ],
      });
    }
  {
    const [open, setOpen] = createSignal(false);
    add({
      id: 'BackendSuggestionModal opens and is dismissed',
      before: () => void setOpen(false),
      view: (log) => (
        <k.BackendSuggestionModal
          isOpen={open()}
          combinations={999}
          onSwitchDelusional={() => log('delusional')}
          onDismiss={() => {
            log('dismiss');
            setOpen(false);
          }}
        />
      ),
      steps: [
        { name: 'open', act: () => void setOpen(true) },
        { name: 'dismiss', act: () => click(button('Continue with WASM anyway')) },
      ],
    });
  }

  // ─── VoronoiWarningModal, over a gate built from signals (the hook has its own tests) ───
  for (const viewport of ['desktop', 'phone'] as const)
    for (const [how, act] of [
      ['never mind', () => click(button('Never mind'))],
      ['build it anyway', () => click(button('Build it anyway'))],
      ['Escape', () => void key(document.body, 'Escape')],
    ] as const) {
      const [open, setOpen] = createSignal(true);
      add({
        id: `VoronoiWarningModal ${viewport}: ${how}`,
        viewport,
        before: () => void setOpen(true),
        view: (log) => (
          <k.VoronoiWarningModal
            gate={{
              active: () => false,
              request: (checked: boolean) => log(`request ${checked}`),
              warningOpen: open,
              acceptWarning: () => {
                log('accept');
                setOpen(false);
              },
              dismissWarning: () => {
                log('dismiss');
                setOpen(false);
              },
              pointCount: () => 750,
            }}
          />
        ),
        steps: [{ name: how, act }],
      });
    }
  add({
    id: 'VoronoiWarningModal closed',
    view: () => (
      <k.VoronoiWarningModal
        gate={{ active: () => false, request: () => {}, warningOpen: () => false, acceptWarning: () => {}, dismissWarning: () => {}, pointCount: () => 0 }}
      />
    ),
  });

  // ─── useVoronoiGate itself, at its threshold: 50,000 points switch on freely, 50,001 ask first.
  // The gate's state is shown as plain text (no toLocaleString), and every setWanted call is logged.
  {
    const [count, setCount] = createSignal(50_000);
    let gate: ReturnType<Kit['useVoronoiGate']> | undefined;
    const g = () => gate!;
    add({
      id: 'useVoronoiGate at 50,000 and 50,001 points',
      before: () => void setCount(50_000),
      view: (log) => {
        function Probe() {
          const [wanted, setWanted] = createSignal(false);
          gate = k.useVoronoiGate({
            wanted,
            setWanted: (v) => {
              log(`setWanted ${v}`);
              setWanted(v);
            },
            pointCount: count,
          });
          return (
            <p>
              {gate.active() ? 'on' : 'off'} / {gate.warningOpen() ? 'warning' : 'no warning'} / {String(gate.pointCount())}
            </p>
          );
        }
        return <Probe />;
      },
      steps: [
        { name: 'turn it on at 50,000', act: () => g().request(true) },
        { name: 'turn it off', act: () => g().request(false) },
        { name: 'grow to 50,001', act: () => void setCount(50_001) },
        { name: 'turn it on: the warning', act: () => g().request(true) },
        { name: 'dismiss', act: () => g().dismissWarning() },
        { name: 'turn it on again: the warning', act: () => g().request(true) },
        { name: 'accept', act: () => g().acceptWarning() },
        { name: 'grow to 50,002: off until asked again', act: () => void setCount(50_002) },
        { name: 'shrink to 50,000: on (no warning needed)', act: () => void setCount(50_000) },
      ],
    });
  }

  // ─── AddPointModal: a preset coordinate, manual entry, the lists, the keyboard ───
  const EIFFEL = { lat: 48.8584, lng: 2.2945 };
  const addPoint = (extra: Record<string, unknown>) => (log: Log) => (
    <k.AddPointModal
      onSave={(c: unknown, d: string, l?: string) => log(`save ${JSON.stringify([c, d, l ?? null])}`)}
      onCancel={() => log('cancel')}
      {...extra}
    />
  );
  const descInput = () => $$('input').find((e) => e.getAttribute('placeholder')?.startsWith('e.g.')) ?? null;
  const coordInput = () => $$('input').find((e) => e.getAttribute('placeholder')?.startsWith('40.7128')) ?? null;
  const save = { name: 'click Add Point', act: () => click(button('Add Point')) };
  add({ id: 'AddPointModal closed', view: addPoint({ coordinate: null }) });
  add({
    id: 'AddPointModal preset: a description, then Enter',
    view: addPoint({ coordinate: EIFFEL }),
    steps: [
      { name: 'type a description', act: () => typeInto(descInput(), '  Tower top  ') },
      { name: 'Shift+Enter', act: () => void shiftEnter(descInput()) },
      { name: 'Enter', act: () => void key(descInput(), 'Enter') },
    ],
  });
  add({
    id: 'AddPointModal preset with lists: the second list',
    view: addPoint({ coordinate: EIFFEL, showListSelection: true, listAName: 'North list', listBName: 'South list' }),
    steps: [
      { name: 'pick the second', act: () => click(button('South list')) },
      save,
      { name: 'pick the first', act: () => click(button('North list')) },
      save,
    ],
  });
  add({
    id: 'AddPointModal preset with lists, default names',
    view: addPoint({ coordinate: EIFFEL, showListSelection: true }),
    steps: [{ name: 'pick B', act: () => click(button('List B')) }, save],
  });
  add({
    id: 'AddPointModal manual: nothing, junk, then a coordinate',
    view: addPoint({ coordinate: null, manualEntry: true }),
    steps: [
      save,
      { name: 'type junk', act: () => typeInto(coordInput(), 'not a place') },
      save,
      { name: 'type a coordinate', act: () => typeInto(coordInput(), '40.6892, -74.0445') },
      { name: 'and a description', act: () => typeInto(descInput(), 'Harbour') },
      { name: 'Enter', act: () => void key(coordInput(), 'Enter') },
    ],
  });
  add({
    id: 'AddPointModal: Escape cancels',
    view: addPoint({ coordinate: EIFFEL }),
    steps: [{ name: 'Escape', act: () => void key(document.body, 'Escape') }],
  });
  add({
    id: 'AddPointModal: Cancel and the backdrop cancel',
    view: addPoint({ coordinate: null, manualEntry: true }),
    steps: [
      { name: 'Cancel', act: () => click(button('Cancel')) },
      { name: 'backdrop', act: () => click($('.bg-black\\/50')) },
    ],
  });
  {
    const [coordinate, setCoordinate] = createSignal<{ lat: number; lng: number } | null>(null);
    add({
      id: 'AddPointModal opens on a point, and reopens empty',
      before: () => void setCoordinate(null),
      view: addPoint({
        get coordinate() {
          return coordinate();
        },
      }),
      steps: [
        { name: 'open on a point', act: () => void setCoordinate(EIFFEL) },
        { name: 'type a description', act: () => typeInto(descInput(), 'first') },
        { name: 'close', act: () => void setCoordinate(null) },
        { name: 'open on another', act: () => void setCoordinate({ lat: -33.8568, lng: 151.2153 }) },
        // an input's value is a property, which the recording doesn't show: saving shows it reset
        save,
      ],
    });
  }

  return out;
}
