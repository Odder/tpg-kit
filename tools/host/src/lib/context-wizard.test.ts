import { describe, it, expect } from 'vitest';
import { buildWizardContext, defaultWizardChoices, wizardSummary, roundFlowPhases, type WizardChoices } from './context-wizard';
import { defaultScoring } from '@tpg-kit/browser/host';
import { FORMULA_PRESETS } from '@tpg-kit/scoring';

const choices = (patch: Partial<WizardChoices> = {}): WizardChoices => ({
  ...defaultWizardChoices(),
  name: 'Euro TPG',
  ...patch,
});

describe('buildWizardContext', () => {
  it('standard format leaves format undefined (the app-wide default)', () => {
    const ctx = buildWizardContext(choices());
    expect(ctx.format).toBeUndefined();
    expect(ctx.name).toBe('Euro TPG');
  });

  it('gauntlet by count sets the elimination fields', () => {
    const ctx = buildWizardContext(choices({ format: 'gauntlet', eliminate: { mode: 'count', value: 2 } }));
    expect(ctx.format).toEqual({
      mode: 'gauntlet',
      eliminateMode: 'count',
      eliminateCount: 2,
      basis: 'round',
    });
  });

  it('gauntlet by percent clamps into 1-99', () => {
    const ctx = buildWizardContext(choices({ format: 'gauntlet', eliminate: { mode: 'percent', value: 250 } }));
    expect(ctx.format?.eliminatePercent).toBe(99);
    expect(ctx.format?.eliminateCount).toBeUndefined();
  });

  it('patches the area into BOTH the buffer and the library generator', () => {
    const ctx = buildWizardContext(choices({ area: 'countries' }));
    expect(ctx.generation.area).toBe('countries');
    expect(ctx.generators?.every((g) => g.settings.area === 'countries')).toBe(true);
  });

  it('classic scoring keeps the stock default formula', () => {
    const ctx = buildWizardContext(choices({ scoring: 'classic' }));
    expect(ctx.scoring).toEqual(defaultScoring());
    expect(ctx.scoring.lowerWins).toBeUndefined();
  });

  it('distance scoring uses the Distance Only preset (cloned, not shared)', () => {
    const ctx = buildWizardContext(choices({ scoring: 'distance' }));
    const preset = FORMULA_PRESETS.find((p) => p.id === 'distance-only')!;
    expect(ctx.scoring.formula).toEqual(preset.formula);
    expect(ctx.scoring.formula).not.toBe(preset.formula);
  });

  it('golf scoring is a meters term with lowerWins', () => {
    const ctx = buildWizardContext(choices({ scoring: 'golf' }));
    expect(ctx.scoring.lowerWins).toBe(true);
    expect(ctx.scoring.formula.terms).toEqual([{ id: 'meters', kind: 'meters', enabled: true }]);
  });

  it('round rhythm lands in roundDefaults; unset leaves it undefined', () => {
    const withRhythm = buildWizardContext(choices({ durationHours: 24, startTimeOfDay: '18:00' }));
    expect(withRhythm.roundDefaults).toEqual({ durationHours: 24, startTimeOfDay: '18:00' });

    const without = buildWizardContext(choices({ durationHours: undefined, startTimeOfDay: undefined }));
    expect(without.roundDefaults).toBeUndefined();
  });

  it('announcement flags pick exactly the seeded drafts', () => {
    const all = buildWizardContext(choices());
    expect(all.message.announcements?.map((a) => a.name)).toEqual(['New round', 'Reminder', 'Results']);

    const noReminder = buildWizardContext(choices({ announcements: { newRound: true, reminder: false, results: true } }));
    expect(noReminder.message.announcements?.map((a) => a.name)).toEqual(['New round', 'Results']);
    // The survivors keep real template content.
    expect(noReminder.message.announcements?.[0].template).toContain('{targets}');
    // seededDefaults stays true so load-time backfill never re-adds the opt-outs.
    expect(noReminder.message.seededDefaults).toBe(true);
  });

  it('blank name falls back sanely', () => {
    expect(buildWizardContext(choices({ name: '   ' })).name).toBe('New TPG');
  });
});

describe('wizardSummary', () => {
  it('points every choice at the right page', () => {
    const rows = wizardSummary(choices({ format: 'gauntlet', eliminate: { mode: 'count', value: 1 }, area: 'countries' }));
    const byPage = (p: string) => rows.filter((r) => r.page === p);
    expect(byPage('/host/setup').length).toBeGreaterThanOrEqual(2); // format + rhythm
    expect(byPage('/host/generators')).toHaveLength(1);
    // The formula is edited on the Leaderboard page, not Setup.
    expect(byPage('/host/leaderboard').map((r) => r.icon)).toEqual(['scale']);
    expect(byPage('/host/communications')).toHaveLength(1);
    expect(rows[0].label).toContain('Gauntlet');
  });

  it('says so when every draft is deselected', () => {
    const rows = wizardSummary(choices({ announcements: { newRound: false, reminder: false, results: false } }));
    expect(rows.find((r) => r.page === '/host/communications')?.label).toContain('No message drafts');
  });
});

describe('roundFlowPhases', () => {
  it('plain standard = 8 items in 3 phases, no pre-steps, no notes', () => {
    const flow = roundFlowPhases(choices({ area: 'land' }));
    expect(flow.pre).toEqual([]);
    expect(flow.phases).toHaveLength(3);
    expect(flow.phases.flatMap((p) => p.items)).toHaveLength(8);
    expect(flow.phases.every((p) => p.note === undefined)).toBe(true);
  });

  it('gauntlet + countries + leaderboard adds the pre-step, publish item and roster note', () => {
    const flow = roundFlowPhases(choices({ format: 'gauntlet', area: 'countries', publicLeaderboard: true }));
    expect(flow.pre).toHaveLength(1);
    expect(flow.pre[0].label).toContain('countries');
    const finish = flow.phases.find((p) => p.id === 'finish')!;
    expect(finish.items.some((i) => i.label.toLowerCase().includes('leaderboard'))).toBe(true);
    expect(finish.note).toContain('lock the roster');
  });

  it('custom area names the paste step', () => {
    const flow = roundFlowPhases(choices({ area: 'custom' }));
    expect(flow.pre[0].label).toContain('Paste your areas');
  });

  it('follows the round bar: lock, then the next round, both from the bar; no "start the round" page', () => {
    const flow = roundFlowPhases(choices());
    const items = flow.phases.flatMap((p) => p.items);
    expect(items.map((i) => i.label)).not.toContain('Start the round');
    const finish = flow.phases.find((p) => p.id === 'finish')!.items;
    expect(finish[0]).toMatchObject({ label: 'Lock the results' });
    expect(finish[0].hint).toContain('round bar');
    expect(finish.at(-1)).toMatchObject({ label: 'Start the next round' });
    expect(flow.tip).toContain('bar at the top');
  });

  it('mentions connecting a game on the TPG bot, on Setup, only when the bot can be used', () => {
    expect(roundFlowPhases(choices()).pre).toEqual([]);
    const pre = roundFlowPhases(choices(), { bot: true }).pre;
    expect(pre).toHaveLength(1);
    expect(pre[0].label).toContain('TPG bot');
    expect(pre[0].hint).toContain('Setup');
  });
});
