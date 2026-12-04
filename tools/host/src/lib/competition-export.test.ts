// competitionToText's default row context: @tpg-kit/format takes the unit as an option and defaults
// to km, so the host passes the shell's distanceUnit(). The Standings page calls it without a context,
// so a host whose unit is miles gets miles.
import { defaultExportContext } from '@tpg-kit/format';
import type { HostRound, Standings } from '@tpg-kit/scoring';
import { describe, expect, it, vi } from 'vitest';
import { competitionToText } from './competition-export';

const unit = vi.hoisted(() => ({ value: 'km' as 'km' | 'miles' }));
vi.mock('@tpg-kit/shell/settings', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  distanceUnit: () => unit.value,
}));

const round = {
  id: 'r1',
  index: 1,
  status: 'locked',
  outcome: {
    rows: [{ name: 'player-a', players: ['player-a'], playerIds: ['p-a'], coord: { lat: 1, lng: 2 }, distanceKm: 10, rank: 1, points: 900, breakdown: [] }],
  },
} as unknown as HostRound;
const standings = { roundCount: 1, rows: [] } as unknown as Standings;
const rowFormat = { header: '', row: '{name} {distance}' };
const text = (ctx?: ReturnType<typeof defaultExportContext>) => competitionToText('Cup', [round], standings, { mode: 'standard' }, rowFormat, ctx);

describe('competitionToText', () => {
  it("writes distances in the settings store's unit when given no context", () => {
    unit.value = 'miles';
    expect(text()).toBe(text(defaultExportContext({ unit: 'miles' })));
    expect(text()).not.toBe(text(defaultExportContext({ unit: 'km' })));
    unit.value = 'km';
    expect(text()).toBe(text(defaultExportContext({ unit: 'km' })));
  });
});
