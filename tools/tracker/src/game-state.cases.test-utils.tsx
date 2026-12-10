// The equivalence cases for the tracker's Game State page: the TPG game-state standard's four
// EXAMPLES (@tpg-kit/game-state's) and pasted documents, with what a person does on them: step through
// the rounds, hide the lines, pick a game, open the warnings, right-click a submission or a member's
// photo, clear. game-state.equivalence.test.tsx plays them on the page. The map is the probe
// (map-probe.test-utils.tsx): its props go into the frames, the layers' calls into the log.
import { type Case, click, type Step, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import { button, checkbox, find, type Kit, logTitle, pageCase, step } from './cases.test-utils';
import { closeMenu, rightClick } from './map-probe.test-utils';
import type { Setup, World } from './tracker.world.test-utils';

const URL = '/tracker/game';

/** Two seasons of one game and a game with no season, pasted as three documents: the game picker. */
export const PASTED = `tpgVersion: "0.2.0"
id: "game_a1"
title: "Pasted Cup"
mode: standard
season: 1
startsAt: "2026-03-01T18:00:00Z"
endsAt: "2026-03-01T19:00:00Z"
participants:
  - id: "player-a"
    name: "Player A"
  - id: "player-b"
    name: "Player B"
    members: ["Player B1", "Player B2"]
rounds:
  - id: "r1"
    title: "Round 1"
    targets:
      - type: point
        at: { lat: 48.1, lon: 11.6 }
    submissions:
      - by: "player-a"
        photos:
          - at: { lat: 48.3, lon: 11.2 }
      - by: "player-b"
        photos:
          - at: { lat: 47.9, lon: 11.9 }
  - id: "r2"
    title: "Round 2"
    targets:
      - type: point
        at: { lat: -33.9, lon: 151.2 }
    submissions: []
---
tpgVersion: "0.2.0"
id: "game_a2"
title: "Pasted Cup"
mode: gauntlet
season: 2
startsAt: "2026-04-01T18:00:00Z"
endsAt: null
participants:
  - id: "player-c"
    name: "Player C"
rounds:
  - id: "r1"
    title: "Opening"
    targets:
      - type: line
        path: [{ lat: 10, lon: 10 }, { lat: 12, lon: 14 }]
    submissions:
      - by: "player-c"
        photos:
          - at: { lat: 11, lon: 12.5 }
        score: 5
---
tpgVersion: "0.2.0"
id: "game_b"
title: "Loose Game"
mode: standard
participants:
  - id: "player-d"
    name: "Player D"
rounds: []
`;

const BROKEN = `tpgVersion: "0.2.0"
id: [unclosed
title: "Broken"`;

/** A document that reads, with warnings: a photo off the globe, a line of one point, an unknown target type. */
const WARNED = `tpgVersion: "0.2.0"
id: "game_w"
title: "Warned Game"
mode: standard
mystery: true
participants:
  - id: "player-a"
    name: "Player A"
rounds:
  - id: "r1"
    title: "Round 1"
    targets:
      - type: area
        area: [{ lat: 0, lon: 0 }, { lat: 0, lon: 4 }, { lat: 3, lon: 2 }]
      - type: line
        path: [{ lat: 1, lon: 1 }]
      - type: circle
    submissions:
      - by: "player-a"
        photos:
          - at: { lat: 95, lon: 1 }
`;

const example = (label: string) => button(label, { prefix: true });
const textarea = () => document.querySelector('textarea');
const paste = (text: string) => typeInto(textarea(), text);

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (id: string, setup: Setup, steps: (world: () => World) => Step[]) => out.push(pageCase(k, 'TrackerGameState', id, { url: URL, ...setup }, steps));

  add('nothing loaded: the hint', {}, () => [logTitle()]);

  add('the Standard example: one point target, scores, a right-click, the lines off and on', {}, () => [
    step('load the Standard example', () => click(example('Standard'))),
    step('right-click Player B', () => rightClick('tgs-submissions-batched-marker-layer', { index: 1 })),
    step('close the menu', () => closeMenu()),
    step('hide the lines', () => click(checkbox('Lines'))),
    step('show the lines', () => click(checkbox('Lines'))),
  ]);

  add("the Teams example: a midpoint aggregate, the members' photos and their spokes", {}, () => [
    step('load the Teams example', () => click(example('Teams'))),
    step('right-click a team', () => rightClick('tgs-submissions-batched-marker-layer', { index: 0 })),
    step("right-click a member's photo", () => rightClick('tgs-photos-batched-marker-layer', { index: 1 })),
    step('the next round', () => click(button('Next ›'))),
  ]);

  add('the Decreasing lines example: line targets, every round in turn', {}, () => [
    step('load the Decreasing lines example', () => click(example('Decreasing lines'))),
    step('the next round', () => click(button('Next ›'))),
    step('the next round again', () => click(button('Next ›'))),
    step('back one', () => click(button('‹ Prev'))),
    step('the first round from the list', () => click(button('Round 1', { prefix: true }))),
    step('right-click a submission', () => rightClick('tgs-submissions-batched-marker-layer', { index: 0 })),
  ]);

  add('the Point / line / area example, then Clear', {}, () => [
    step('load the Point / line / area example', () => click(example('Point / line / area'))),
    step('the next round', () => click(button('Next ›'))),
    step('the last round', () => click(button('Next ›'))),
    step('clear', () => click(button('Clear'))),
  ]);

  add('three pasted documents: the game picker by season, an in-progress game, a game with no rounds', {}, () => [
    step('paste', () => paste(PASTED)),
    step('render', () => click(button('Render'))),
    step('the next round: pending', () => click(button('Next ›'))),
    step('the second season', () => click(button('Pasted Cupgauntlet · 1 rounds'))),
    step('the game with no rounds', () => click(button('Loose Gamestandard · 0 rounds'))),
    step('the first game again', () => click(button('Pasted Cupstandard · 2 rounds'))),
  ]);

  add("a document that can't be read, then one with warnings", {}, () => [
    step('paste a broken one', () => paste(BROKEN)),
    step('render', () => click(button('Render'))),
    step('paste one with warnings', () => paste(WARNED)),
    step('render', () => click(button('Render'))),
    step('open the warnings', () => click(find('h3', 'Warnings', { prefix: true }).closest('div.cursor-pointer'))),
    step('clear', () => click(button('Clear'))),
  ]);

  return out;
}
