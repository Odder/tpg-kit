// The target widgets where the equivalence cases can't look (they record the page after each step
// has settled) or don't go:
// - on a phone, the overlay's field has the focus when the tap that opens it is over: the tap
//   target, the keyboard on it, the "add more" link and a legacy chip. iOS shows the keyboard only for
//   a focus made inside the gesture, and the overlay mounts when Solid flushes, so the handler
//   flushes first. Looked at in the same task as the tap, before anything else runs;
// - the add field of a card with one target: opened by the link, it folds back into the link when
//   the count is one again after it was two, not only on Escape;
// - createRoundSource when the rounds request fails: no rounds, a warning, and Solid goes on.
import { MOCK_EPOCH } from '@tpg-kit/client/mock';
import { loadGeocoder, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { render } from '@solidjs/web';
import { setUiPlatform } from '@tpg-kit/ui';
import { createSignal, flush } from 'solid-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { $, $$, type Case, click, play, typeInto } from './equiv.test-utils';
import { DATA_URL, geodataFetch } from './geodata.test-utils';
import { createRoundSource, ServicesProvider } from './index';
import { createMockServices } from './mock';
import type { Services } from './services';
import { cases } from './targets.cases.test-utils';
import { kit } from './targets.kit.test-utils';
import type { RoundProvenance } from './types';

const all = cases(kit);
const the = (id: string) => {
  const c = all.find((x) => x.id === id);
  if (!c) throw new Error(`no case "${id}"`);
  return c;
};

// Set up as the cases' own test sets them up.
beforeAll(async () => {
  setUiPlatform({ storage: localStorage });
  setGeocoderPlatform({ baseUrl: DATA_URL, fetch: geodataFetch() });
  expect(await loadGeocoder()).toBe(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(MOCK_EPOCH);
});
afterAll(() => {
  vi.useRealTimers();
  setUiPlatform(null);
  setGeocoderPlatform(null);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

/** A case with its step at `index` followed, in the same task, by `look`: nothing has flushed since the step's event. */
const lookingAfter = (c: Case, index: number, look: () => void): Case => {
  if (!c.steps?.[index]) throw new Error(`"${c.id}" has no step ${index + 1}`);
  return {
    ...c,
    steps: c.steps.map((s, i) =>
      i === index
        ? {
            name: s.name,
            act: (log) => {
              const done = s.act(log);
              look();
              return done;
            },
          }
        : s,
    ),
  };
};
/** What has the focus: a field of the phone overlay, by its placeholder, with what is selected in it. */
const focused = () => {
  const e = document.activeElement as HTMLInputElement | null;
  if (!e || e.tagName !== 'INPUT') return `${e?.tagName.toLowerCase() ?? 'nothing'} has the focus`;
  const where = e.closest('.z-\\[9999\\]') ? 'the overlay’s field' : 'a field outside the overlay';
  return `${where} "${e.placeholder}", selected ${JSON.stringify(e.value.slice(e.selectionStart ?? 0, e.selectionEnd ?? 0))}`;
};

describe('TargetCard on a phone: the overlay’s field has the focus when the tap is over', () => {
  it.each([
    ['a tap on the tap target', 'TargetCard phone: the overlay, a coordinate typed', 0, 'the overlay’s field "Set target — type, paste or pick", selected ""'],
    [
      'Enter on the tap target',
      'TargetCard phone: Enter on the tap target, and the recents',
      0,
      'the overlay’s field "Set target — type, paste or pick", selected ""',
    ],
    [
      'Space on it, the second time it opens',
      'TargetCard phone: Enter on the tap target, and the recents',
      3,
      'the overlay’s field "Set target — type, paste or pick", selected ""',
    ],
    [
      'the "add more targets" link',
      'TargetCard phone: the overlay, a coordinate typed',
      3,
      'the overlay’s field "Add target — type, paste or pick", selected ""',
    ],
    [
      'a tap on a legacy chip, its coordinate selected',
      'TargetCard phone: a legacy chip edited in the overlay',
      0,
      'the overlay’s field "Set target — type, paste or pick", selected "48.8584, 2.2945"',
    ],
  ])('%s', async (_what, id, step, want) => {
    let got = '';
    await play(lookingAfter(the(id), step, () => void (got = focused())));
    expect(got).toBe(want);
  });
});

describe('TargetCard with one target: the add field', () => {
  const smartInput = () => $$('input').find((e) => /target — type, paste or pick$/.test(e.getAttribute('placeholder') ?? '')) ?? null;
  const link = () => $$('button').find((b) => b.textContent?.trim() === '+ add more targets') ?? null;
  const row = (label: string) =>
    [...($('.z-\\[9999\\]')?.querySelectorAll('div.group') ?? [])].find((e) => e.querySelector('.text-sm')?.textContent === label) ?? null;
  const chips = () => $$('div.group[title]').length;

  it('opened by the link, it folds back into the link once the count is one again', async () => {
    const seen: string[] = [];
    const look = (when: string) => seen.push(`${when}: ${chips()} chip(s), ${smartInput() ? 'the field' : ''}${link() ? 'the link' : ''}`);
    const c = the('TargetCard multi: the link folds back on Escape');
    await play({
      ...c,
      steps: [
        { name: 'look', act: () => void look('one target') },
        { name: 'add more', act: () => click(link()) },
        { name: 'look', act: () => void look('the link clicked') },
        { name: 'type another', act: () => typeInto(smartInput(), '41.8902, 12.4922') },
        { name: 'its row', act: () => click(row('Add target')) },
        { name: 'look', act: () => void look('a second target') },
        { name: 'remove the second', act: () => click($$('[title="Remove target"]')[1] ?? null) },
        { name: 'look', act: () => void look('one target again') },
      ],
    });
    expect(seen).toEqual([
      'one target: 1 chip(s), the link',
      'the link clicked: 1 chip(s), the field',
      'a second target: 2 chip(s), the field',
      'one target again: 1 chip(s), the link',
    ]);
  });
});

describe('createRoundSource: a rounds request that fails', () => {
  const settle = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
  const round = (gameId: number): RoundProvenance => ({
    kind: 'api',
    gameId,
    gameName: `game-${gameId}`,
    season: 1,
    round: 2,
    live: false,
    follow: false,
    sig: 's',
  });

  it('reads as no rounds, with a warning: the card has no neighbours to step to, and the page goes on', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const made = createMockServices({});
    const asked: number[] = [];
    const services: Services = {
      ...made.services,
      api: {
        ...made.services.api,
        games: {
          ...made.services.api.games,
          fetchRounds: async (id: number) => {
            asked.push(id);
            throw new Error('the rounds request failed');
          },
        },
      },
    };
    // a stored round wakes the source: it asks for that game's rounds without the dropdown opening
    const [provenance] = createSignal<RoundProvenance | null>(round(1));
    const [beat, setBeat] = createSignal(0);
    const root = document.createElement('div');
    document.body.append(root);
    function Host() {
      const source = createRoundSource({ provenance, onImport: () => {} });
      return (
        <p>
          {source.seasonRounds().length} rounds, previous: {source.neighbor(-1)?.label ?? 'none'}, next: {source.neighbor(1)?.label ?? 'none'}, beat {beat()}
        </p>
      );
    }
    const dispose = render(
      () => (
        <ServicesProvider services={services}>
          <Host />
        </ServicesProvider>
      ),
      root,
    );
    await settle();
    expect(asked).toEqual([1]);
    expect(root.textContent).toBe('0 rounds, previous: none, next: none, beat 0');
    expect(warned.mock.calls.map((call) => call[0])).toContain('[rounds] the rounds failed to load:');
    // an error left in the request would have stopped Solid: nothing would show this
    setBeat(1);
    flush();
    expect(root.textContent).toBe('0 rounds, previous: none, next: none, beat 1');
    dispose();
  });
});
