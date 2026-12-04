// New-context wizard: turn a handful of friendly answers into a fully
// pre-configured HostConfig, plus the wrap-up tour content (what got set up,
// where to change it, and how a round flows). Pure — the modal renders what
// this module returns, so the guidance can never drift from the choices.

import type { HostConfig, AnnouncementTemplate } from '@tpg-kit/scoring';
import { defaultContext, defaultAnnouncement, reminderAnnouncement, resultsAnnouncement } from '@tpg-kit/browser/host';
import { FORMULA_PRESETS } from '@tpg-kit/scoring';

// ─── Choices ─────────────────────────────────────────────────

export type WizardArea = 'land' | 'world' | 'countries' | 'custom';
export type WizardScoring = 'classic' | 'distance' | 'golf';

export interface WizardChoices {
  name: string;
  format: 'standard' | 'gauntlet';
  /** Gauntlet only: how many get knocked out per round. */
  eliminate?: { mode: 'count' | 'percent'; value: number };
  area: WizardArea;
  scoring: WizardScoring;
  /** Round rhythm — both optional (unset = infer per round, 48 h fallback). */
  durationHours?: number;
  startTimeOfDay?: string;
  announcements: { newRound: boolean; reminder: boolean; results: boolean };
  publicLeaderboard: boolean;
}

export function defaultWizardChoices(): WizardChoices {
  return {
    name: '',
    format: 'standard',
    area: 'land',
    scoring: 'classic',
    durationHours: 48,
    announcements: { newRound: true, reminder: true, results: true },
    publicLeaderboard: false,
  };
}

// ─── Config builder ──────────────────────────────────────────

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

function wizardAnnouncements(c: WizardChoices): AnnouncementTemplate[] {
  const out: AnnouncementTemplate[] = [];
  if (c.announcements.newRound) out.push(defaultAnnouncement());
  if (c.announcements.reminder) out.push(reminderAnnouncement());
  if (c.announcements.results) out.push(resultsAnnouncement());
  return out;
}

/** Build the pre-configured context a wizard run creates. */
export function buildWizardContext(choices: WizardChoices): HostConfig {
  const ctx = defaultContext(choices.name.trim() || 'New TPG');

  // Where targets land — the buffer AND its library generator stay in step.
  ctx.generation.area = choices.area;
  for (const g of ctx.generators ?? []) g.settings.area = choices.area;

  // Competition format. Standard stays undefined (the app-wide default).
  if (choices.format === 'gauntlet') {
    const elim = choices.eliminate ?? { mode: 'count' as const, value: 1 };
    ctx.format = {
      mode: 'gauntlet',
      eliminateMode: elim.mode,
      ...(elim.mode === 'count'
        ? { eliminateCount: Math.max(1, Math.round(elim.value)) }
        : { eliminatePercent: Math.min(99, Math.max(1, Math.round(elim.value))) }),
      basis: 'round',
    };
  }

  // Scoring preset. 'classic' IS the default formula — leave it untouched.
  if (choices.scoring === 'distance') {
    const preset = FORMULA_PRESETS.find((p) => p.id === 'distance-only')!;
    ctx.scoring = { ...ctx.scoring, formula: clone(preset.formula) };
  } else if (choices.scoring === 'golf') {
    ctx.scoring = {
      ...ctx.scoring,
      formula: { terms: [{ id: 'meters', kind: 'meters', enabled: true }] },
      lowerWins: true,
    };
  }

  // Round rhythm (prefill for new rounds; each round can still differ).
  if (choices.durationHours || choices.startTimeOfDay) {
    ctx.roundDefaults = {
      ...(choices.durationHours ? { durationHours: choices.durationHours } : {}),
      ...(choices.startTimeOfDay ? { startTimeOfDay: choices.startTimeOfDay } : {}),
    };
  }

  ctx.message = { ...ctx.message, announcements: wizardAnnouncements(choices) };
  return ctx;
}

// ─── Wrap-up tour content ────────────────────────────────────

/** Icon keys — the modal maps these to inline SVG paths. */
export type WizardIcon =
  | 'trophy'
  | 'skull'
  | 'globe'
  | 'map'
  | 'scale'
  | 'clock'
  | 'megaphone'
  | 'play'
  | 'target'
  | 'clipboard'
  | 'check'
  | 'bell'
  | 'flag'
  | 'chart'
  | 'link';

export interface SummaryRow {
  icon: WizardIcon;
  label: string;
  /** Route of the page where this can be changed later. */
  page: string;
  pageLabel: string;
}

const AREA_LABELS: Record<WizardArea, string> = {
  land: 'Targets land anywhere on land',
  world: 'Targets land anywhere on Earth — ocean included',
  countries: 'Targets land in the countries you pick',
  custom: 'Targets land inside your own areas',
};

const SCORING_LABELS: Record<WizardScoring, string> = {
  classic: 'Classic TPG points — distance + placement + bonuses',
  distance: 'Distance only — closer is more points',
  golf: 'Golf — meters are the score, lowest total wins',
};

/** "Here's what I set up" — one clickable row per choice. */
export function wizardSummary(c: WizardChoices): SummaryRow[] {
  const rows: SummaryRow[] = [];

  rows.push(
    c.format === 'gauntlet'
      ? {
          icon: 'skull',
          label: `Gauntlet — the worst ${
            c.eliminate?.mode === 'percent' ? `${c.eliminate.value}%` : `${c.eliminate?.value ?? 1} player${(c.eliminate?.value ?? 1) === 1 ? '' : 's'}`
          } drop out each round`,
          page: '/host/setup',
          pageLabel: 'Setup',
        }
      : {
          icon: 'trophy',
          label: 'Standard — everyone plays every round, points add up',
          page: '/host/setup',
          pageLabel: 'Setup',
        },
  );

  rows.push({
    icon: c.area === 'countries' || c.area === 'custom' ? 'map' : 'globe',
    label: AREA_LABELS[c.area],
    page: '/host/generators',
    pageLabel: 'Generators',
  });

  // The formula is edited where its results are: the Leaderboard page.
  rows.push({
    icon: 'scale',
    label: SCORING_LABELS[c.scoring],
    page: '/host/leaderboard',
    pageLabel: 'Leaderboard',
  });

  if (c.durationHours || c.startTimeOfDay) {
    const dur = c.durationHours
      ? c.durationHours % 24 === 0
        ? `${c.durationHours / 24} day${c.durationHours === 24 ? '' : 's'}`
        : `${c.durationHours} hours`
      : null;
    rows.push({
      icon: 'clock',
      label: `Rounds run for ${dur ?? 'a flexible time'}${c.startTimeOfDay ? `, starting around ${c.startTimeOfDay}` : ''}`,
      page: '/host/setup',
      pageLabel: 'Setup',
    });
  }

  const picked = [c.announcements.newRound && 'New round', c.announcements.reminder && 'Reminder', c.announcements.results && 'Results'].filter(
    Boolean,
  ) as string[];
  rows.push({
    icon: 'megaphone',
    label: picked.length ? `Message drafts ready: ${picked.join(' · ')}` : 'No message drafts — write your own when you need them',
    page: '/host/communications',
    pageLabel: 'Communications',
  });

  return rows;
}

export interface FlowItem {
  icon: WizardIcon;
  label: string;
  /** Which page it happens on (short, human). */
  hint: string;
}

export interface FlowPhase {
  id: 'kickoff' | 'running' | 'finish';
  title: string;
  accent: 'blue' | 'orange' | 'green';
  items: FlowItem[];
  /** Optional small footnote under the phase (e.g. gauntlet roster lock). */
  note?: string;
}

export interface RoundFlow {
  /** One-time steps before the first round (countries/custom setup, a game on the TPG bot). */
  pre: FlowItem[];
  phases: FlowPhase[];
  /** One line under the rhythm: the round bar keeps track of it, so nobody has to. */
  tip: string;
}

/**
 * "How a round flows" — the recurring rhythm, tailored to the choices. It's the
 * walk the round bar (NextStepBar) leads through: targets → announce → submissions
 * → review → lock → results → the next round. `bot`: the TPG bot can be used
 * (the botHook flag), so connecting a game is mentioned.
 */
export function roundFlowPhases(c: WizardChoices, options: { bot?: boolean } = {}): RoundFlow {
  const pre: FlowItem[] = [];
  if (c.area === 'countries') {
    pre.push({ icon: 'map', label: 'Pick your countries first', hint: 'Generators page' });
  } else if (c.area === 'custom') {
    pre.push({ icon: 'map', label: 'Paste your areas first', hint: 'Generators page' });
  }
  if (options.bot) {
    pre.push({ icon: 'link', label: 'Running it on the TPG bot? Connect the game first', hint: 'Setup page — the bot then posts and collects for you' });
  }

  const finish: FlowItem[] = [
    { icon: 'flag', label: 'Lock the results', hint: 'The round bar, at the top of the page' },
    { icon: 'trophy', label: 'Post the results', hint: 'Communications page' },
  ];
  if (c.publicLeaderboard) {
    finish.push({
      icon: 'chart',
      label: 'Update the public leaderboard',
      hint: 'Leaderboard page — needs a Discord sign-in the first time',
    });
  }
  finish.push({ icon: 'play', label: 'Start the next round', hint: 'The round bar, at the top of the page' });

  return {
    pre,
    tip: "You don't have to remember any of this: the bar at the top of the Round, Submissions and Communications pages always shows the next step.",
    phases: [
      {
        id: 'kickoff',
        title: 'Kick off',
        accent: 'blue',
        items: [
          { icon: 'target', label: 'Draw the targets', hint: 'Round page' },
          { icon: 'megaphone', label: 'Announce it on Discord', hint: 'Communications page' },
        ],
      },
      {
        id: 'running',
        title: 'While it runs',
        accent: 'orange',
        items: [
          { icon: 'clipboard', label: 'Paste submissions from the thread', hint: 'Submissions page' },
          { icon: 'check', label: 'Review them', hint: 'Submissions page' },
          { icon: 'bell', label: 'Nudge whoever is missing', hint: 'Communications page' },
        ],
      },
      {
        id: 'finish',
        title: 'Wrap it up',
        accent: 'green',
        items: finish,
        ...(c.format === 'gauntlet'
          ? { note: 'Gauntlet tip: after round 1, lock the roster on the Setup page so stray submissions can’t add new players.' }
          : {}),
      },
    ],
  };
}
