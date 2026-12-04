import { describe, it, expect } from 'vitest';
import { BOARD_TABS, boardPageDescription, boardPageTitle, boardTabLabel, parseBoardPath } from './page-meta';
import { BOARD_TABS as REEXPORTED } from './snapshot';

describe('board tab registry', () => {
  it('is the same list the app imports from ./snapshot', () => {
    expect(REEXPORTED).toBe(BOARD_TABS);
  });

  it('gives every page it lists its own line, naming the board', () => {
    const lines = BOARD_TABS.map((t) => boardPageDescription('Spain TPG', t.id));
    expect(new Set(lines).size).toBe(BOARD_TABS.length);
    for (const line of lines) expect(line).toContain('Spain TPG');
  });
});

describe('parseBoardPath', () => {
  it('reads the slug and the tab', () => {
    expect(parseBoardPath('/leaderboard/balkan-tpg')).toEqual({ slug: 'balkan-tpg', tab: 'overview' });
    expect(parseBoardPath('/leaderboard/balkan-tpg/map')).toEqual({ slug: 'balkan-tpg', tab: 'map' });
    // Tab sub-state (/map/full) is still the map.
    expect(parseBoardPath('/leaderboard/balkan-tpg/map/full')).toEqual({ slug: 'balkan-tpg', tab: 'map' });
    // An unknown tab lands where the board itself lands.
    expect(parseBoardPath('/leaderboard/balkan-tpg/nope')).toEqual({ slug: 'balkan-tpg', tab: 'overview' });
  });

  it('ignores anything that is not a board page', () => {
    expect(parseBoardPath('/leaderboard')).toBeNull();
    expect(parseBoardPath('/games/balkan-tpg')).toBeNull();
    expect(parseBoardPath('/leaderboard/-bad-slug')).toBeNull();
    expect(parseBoardPath('/leaderboard/x')).toBeNull(); // too short
  });

  it('accepts exactly the slugs the publish flow accepts', () => {
    // What the publish flow's isValidSlug (@tpg-kit/client) answers for each.
    const slugs: [string, boolean][] = [
      ['balkan-tpg', true],
      ['ab', true],
      ['a1', true],
      ['x'.repeat(49), true],
      ['x', false],
      ['-nope', false],
      ['Upper', false],
      ['has space', false],
      ['y'.repeat(50), false],
    ];
    for (const [slug, valid] of slugs) {
      expect(parseBoardPath(`/leaderboard/${slug}`) !== null).toBe(valid);
    }
  });
});

describe('boardPageTitle', () => {
  it('names the board, then the page', () => {
    expect(boardPageTitle('Balkan TPG', 'map')).toBe('Balkan TPG — Map');
    expect(boardPageTitle('Balkan TPG', 'h2h')).toBe('Balkan TPG — Head to head');
  });

  it('falls back to the landing page for a bare or unknown tab', () => {
    expect(boardPageTitle('Balkan TPG')).toBe('Balkan TPG — Overview');
    expect(boardPageTitle('Balkan TPG', 'nope')).toBe('Balkan TPG — Overview');
  });

  it('survives a missing title', () => {
    expect(boardPageTitle('  ', 'map')).toBe('Leaderboard — Map');
    expect(boardPageTitle(undefined, 'map')).toBe('Leaderboard — Map');
  });
});

describe('boardPageDescription', () => {
  it('says what the page is, by board name', () => {
    expect(boardPageDescription('Spain TPG', 'overview')).toBe('View the results of Spain TPG.');
    expect(boardPageDescription('Spain TPG', 'map')).toBe('View the targets and submissions of Spain TPG on a map.');
  });

  it('describes the landing page for a bare or unknown tab', () => {
    const overview = boardPageDescription('Spain TPG', 'overview');
    expect(boardPageDescription('Spain TPG')).toBe(overview);
    expect(boardPageDescription('Spain TPG', 'nope')).toBe(overview);
  });

  it('carries nothing that goes stale between publishes', () => {
    const d = BOARD_TABS.map((t) => boardPageDescription('Spain TPG', t.id)).join(' ');
    expect(d).not.toMatch(/\d+\s+(round|player)/i);
    expect(d).not.toMatch(/season|finished|still running/i);
  });

  it('survives a missing title', () => {
    expect(boardPageDescription(undefined, 'rounds')).toContain('View the results of Leaderboard');
  });
});

describe('boardTabLabel', () => {
  it('labels every registered page', () => {
    for (const tab of BOARD_TABS) expect(boardTabLabel(tab.id)).toBe(tab.label);
  });
});
