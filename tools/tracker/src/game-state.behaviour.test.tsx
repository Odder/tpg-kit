// The Game State page keeps the game picked while the documents still hold it: rendered again with
// one more document, it stays on that game; rendered without it, it shows the first. The golden
// picks games but never renders the documents again after a pick.
import { flush } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { click, type Log, play, type Step, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import { button, pageCase, step } from './cases.test-utils';
import { onTheTestSite, portKit } from './equivalence.test-utils';
import { PASTED } from './game-state.cases.test-utils';

vi.mock('@tpg-kit/shell/settings', async () => (await import('./tracker.mocks.test-utils')).settingsMock());
vi.mock('maplibre-gl', async () => (await import('./tracker.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./tracker.mocks.test-utils')).mapMock(await o()));

const unpin = pinDefaultLocale();
const { default: TrackerGameState } = await import('./TrackerGameState');
const kit = portKit({ TrackerGameState });
onTheTestSite({ unpin, proximity: false });

/** One more game, pasted after the three. */
const ANOTHER = `---
tpgVersion: "0.2.0"
id: "game_c"
title: "Another Game"
mode: standard
participants:
  - id: "player-e"
    name: "Player E"
rounds: []
`;
/** The documents without the game with no rounds (the third of the three). */
const WITHOUT_IT = PASTED.slice(0, PASTED.lastIndexOf('---'));

const render = (name: string, text: string): Step =>
  step(name, () => {
    typeInto(document.querySelector('textarea'), text);
    // Two events, one after the other: the typing shows at the flush between them.
    flush();
    click(button('Render'));
  });
/** The game picker's entry drawn as picked: its title and mode. */
const picked = (name: string): Step => ({
  name,
  act: (log: Log) => {
    const on = [...document.querySelectorAll('button')].find((b) => b.className.includes('bg-accent-purple/15'));
    log(`picked, ${name}: ${on ? (on.textContent ?? '').replace(/\s+/g, ' ').trim() : 'no picker'}`);
  },
});

describe('the Game State page', () => {
  it('keeps the game picked while the documents hold it, and shows the first once they don’t', async () => {
    const { log } = await play(
      pageCase(kit, 'TrackerGameState', 'game', { url: '/tracker/game' }, () => [
        render('three documents', PASTED),
        picked('rendered'),
        step('the game with no rounds', () => click(button('Loose Gamestandard · 0 rounds'))),
        picked('after a click'),
        render('one more document', PASTED + ANOTHER),
        picked('with one more'),
        render('without the game picked', WITHOUT_IT),
        picked('without it'),
      ]),
    );
    expect(log.filter((l) => l.startsWith('picked, '))).toEqual([
      'picked, rendered: Pasted Cupstandard · 2 rounds',
      'picked, after a click: Loose Gamestandard · 0 rounds',
      'picked, with one more: Loose Gamestandard · 0 rounds',
      'picked, without it: Pasted Cupstandard · 2 rounds',
    ]);
  });
});
