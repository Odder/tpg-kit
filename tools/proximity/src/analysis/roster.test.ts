// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { memberTargets, type LabCompetitor } from './roster';

const comp = (name: string, members: { id: string; name: string }[]): LabCompetitor => ({
  id: `c-${name}`,
  name,
  color: '#fff',
  members: members.map((m) => ({ ...m, source: null, enabled: true, points: [] })),
});

describe('memberTargets — where a map point can be added', () => {
  it('names a player after themselves, and a team member after both', () => {
    const targets = memberTargets([
      comp('Ann', [{ id: 'm1', name: 'Ann' }]),
      comp('Blue team', [
        { id: 'm2', name: 'Bo' },
        { id: 'm3', name: 'Cy' },
      ]),
    ]);
    expect(targets.map((t) => t.label)).toEqual(['Ann', 'Blue team · Bo', 'Blue team · Cy']);
    expect(targets.map((t) => t.memberId)).toEqual(['m1', 'm2', 'm3']);
    expect(targets[1].compId).toBe('c-Blue team');
  });

  it('reaches every member, benched ones included — you can stock a bench', () => {
    const team = comp('Duo', [
      { id: 'm1', name: 'A' },
      { id: 'm2', name: 'B' },
    ]);
    team.members[1].enabled = false;
    expect(memberTargets([team])).toHaveLength(2);
  });

  it('falls back to readable labels when things are unnamed', () => {
    expect(memberTargets([comp('', [{ id: 'm1', name: '' }])])[0].label).toBe('Player');
    expect(
      memberTargets([
        comp('', [
          { id: 'm1', name: '' },
          { id: 'm2', name: '' },
        ]),
      ]).map((t) => t.label),
    ).toEqual(['Team · member', 'Team · member']);
  });

  it('is empty without a roster — the page falls back to the loaded dataset', () => {
    expect(memberTargets([])).toEqual([]);
  });
});
