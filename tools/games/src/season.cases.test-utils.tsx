// The cases for the Season Explorer and its stat book, played on the pages
// (season.equivalence.test.tsx), over the mock's
// synthetic season under the explorer's id (@tpg-kit/client/mock's MOCK_EXPLORER_SEASON: the cast's
// six players over five rounds, a tiebreak in round 2, a 5K in round 3, nobody finding round 4) and
// its five downloads.
import { flush } from 'solid-js';
import type { Case } from '../../../tooling/vitest/equiv.test-utils';
import { button, find, type Kit, keyOn, link, logLocation, logTitle, now, one, pageCase, press, step, switchFor } from './cases.test-utils';
import { tickIntervals } from './games.world.test-utils';
import { clickFeature } from './map-probe.test-utils';

const BASE = '/games/mystery-gauntlet-season-1';
const column = (n: number) => one(`button[title^="R${n} · "]`);
/** Open the player picker, then pick: two clicks, and the list is there at Solid's flush after the first. */
const pick = (name: string) => {
  press(one('button.lb-combo-trigger'));
  flush();
  press(find('button.lb-combo-opt', name, { prefix: true }));
};
const nav = (label: string) => find('nav[aria-label="Stat book"] a', label, { prefix: true });

export function seasonCases(k: Kit): Case[] {
  return [
    // ─── the explorer ───
    pageCase(k, 'the explorer opens on the final: round view, the timeline, every layer', { url: BASE }, () => [
      logTitle(),
      step('the previous round', () => press(one('button[aria-label="Previous round"]'))),
      step('round 2 on the timeline: the tiebreak', () => press(column(2))),
      step('the closest photos', () => press(switchFor('Closest photo they had'))),
      step('replaced posts', () => press(switchFor('Replaced posts'))),
      step("the crowd's median", () => press(switchFor("The crowd's median guess"))),
      step('no lines', () => press(switchFor('Lines to the target'))),
      step('highlight player-b', () => press(find('button', 'player-b', { within: find('section', 'Results', { prefix: true }) }))),
      step('the arrow keys: right', () => keyOn(one('div[role="group"]'), 'ArrowRight')),
      step('Home', () => keyOn(one('div[role="group"]'), 'Home')),
      step('End', () => keyOn(one('div[role="group"]'), 'End')),
      logLocation(),
    ]),
    pageCase(k, 'the explorer plays the season round by round, then stops at the end', { url: BASE }, () => [
      now('play: back to round 1', () => press(one('button[aria-label="Play the season"]'))),
      now('a tick: round 2', () => tickIntervals()),
      now('a tick: round 3', () => tickIntervals()),
      now('pause', () => press(one('button[aria-label="Pause"]'))),
      now('play on', () => press(one('button[aria-label="Play the season"]'))),
      now('a tick: round 4', () => tickIntervals()),
      now('a tick: round 5', () => tickIntervals()),
      now('a tick: the end', () => tickIntervals()),
      logLocation(),
    ]),
    pageCase(k, 'the explorer at round 1, before the submissions thread', { url: `${BASE}?r=1` }, () => [
      step('next round', () => press(one('button[aria-label="Next round"]'))),
      logLocation(),
    ]),
    pageCase(k, "a player's season: placements on the timeline, another player, a round", { url: `${BASE}?v=player&p=player-c` }, () => [
      logTitle(),
      step('pick player-e', () => pick('player-e')),
      step('round 2', () => press(column(2))),
      step('open the round', () => press(find('button', 'Open', { prefix: true }))),
      logLocation(),
      step('open player-a from the results', () => press(one('button[aria-label="Open player-a\'s season"]'))),
      logLocation(),
      step('the stats for this player', () => press(link('Stats'))),
      logLocation(),
    ]),
    pageCase(k, "the season view: the spots, a target's menu, then the target opens its round", { url: `${BASE}?v=season` }, () => [
      step('no spots', () => press(switchFor('Most-played spots'))),
      step("right-click round 3's target: its menu", () => clickFeature('contextmenu', 'se-season-targets-batched-marker-layer', { index: 2 })),
      step("round 3's target opens its round", () => clickFeature('click', 'se-season-targets-batched-marker-layer', { index: 2 })),
      logLocation(),
    ]),
    pageCase(k, 'an unknown round and player in the URL: the final and the first finalist', { url: `${BASE}?r=9&p=nobody&v=player` }, () => []),
    pageCase(k, "the explorer when the season can't be loaded", { url: BASE, edit: (c) => c.fail('GET /seasons/:id.json', { status: 500 }) }, () => [
      logTitle(),
    ]),

    // ─── the stat book ───
    pageCase(k, 'the stat book: standings, then every section', { url: `${BASE}/stats` }, () => [
      logTitle(),
      ...['Whole season', 'Game logs', 'Rounds', 'Finding', 'Accuracy', 'Timing', 'Survival', 'Records', 'Downloads'].flatMap((label) => [
        step(label, () => press(nav(label))),
        logLocation(`where ${label} is`),
      ]),
      step('back to the map', () => press(link('Map'))),
      logLocation(),
    ]),
    pageCase(k, 'the whole season: each shading, everyone, its CSV', { url: `${BASE}/stats?t=grid` }, () => [
      ...['Distance', '3-round race', 'Posted', 'Placement'].map((label) => step(label, () => press(find('button[role="radio"]', label)))),
      step('everyone', () => {
        const select = one('select') as HTMLSelectElement;
        select.value = 'all';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }),
      step('the CSV', () => press(button('CSV'))),
      step('a player', () => press(find('a', 'player-c'))),
      logLocation(),
    ]),
    pageCase(k, "player-c's game log: another player, a sort, the CSV", { url: `${BASE}/stats?t=players&p=player-c` }, () => [
      step('pick player-a', () => pick('player-a')),
      logLocation(),
      step('sort by a column', () => press(find('th button', 'Round', { prefix: true }))),
      logLocation(),
      step('sort again', () => press(find('th button', 'Round', { prefix: true }))),
      logLocation(),
      step('the CSV', () => press(button('CSV'))),
      step('to the map', () => press(link('Follow on the map'))),
      logLocation(),
    ]),
    pageCase(k, 'the rounds table: filters and a sort', { url: `${BASE}/stats?t=rounds` }, () => [
      step("the host's photos", () => press(button("Host's photos"))),
      step('nobody found it', () => press(button('Nobody found it'))),
      step('had a 5K', () => press(button('Had a 5K'))),
      step('all again', () => {
        press(button("Host's photos"));
        press(button('Nobody found it'));
        press(button('Had a 5K'));
      }),
      step('a round opens on the map', () => press(one('a[title^="Round 4 "]'))),
      logLocation(),
    ]),
    pageCase(k, 'the downloads: every file, and all of them in one zip', { url: `${BASE}/stats?t=data` }, () => [
      step('what the columns mean', () => {
        for (const d of document.querySelectorAll('details')) (d as HTMLDetailsElement).open = true;
      }),
      step('download everything', () => press(button('Download everything'))),
    ]),
    pageCase(
      k,
      "the downloads when a file can't be fetched",
      { url: `${BASE}/stats?t=data`, edit: (c) => c.fail('GET /seasons/:id/files/:name', { status: 500 }) },
      () => [step('download everything', () => press(button('Download everything')))],
    ),
    pageCase(
      k,
      "the downloads when the list can't load",
      { url: `${BASE}/stats?t=data`, edit: (c) => c.fail('GET /seasons/:id/files.json', { status: 500 }) },
      () => [],
    ),
    pageCase(
      k,
      "the stat book when the season can't be loaded",
      { url: `${BASE}/stats`, edit: (c) => c.fail('GET /seasons/:id.json', { status: 500 }) },
      () => [logTitle()],
    ),
  ];
}
