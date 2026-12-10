// New-context setup wizard — the friendly replacement for the bare name
// prompt. One question per screen, big option cards, and a teach-note on
// every step saying where the setting lives for later. The wrap-up is a
// guided tour: what got set up (with clickable "→ page" links) and an
// illustrated "how a round flows" rhythm. Assumes ZERO prior knowledge.
//
// All choices stay local until Create — the pure builders live in
// lib/host/context-wizard.ts so the config and tour content are testable.

import { createSignal, createStore, For, Match, Show, snapshot, Switch } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import { createContext, createContextFromConfig } from '../stores/host';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { buildWizardContext, defaultWizardChoices, wizardSummary, roundFlowPhases, type WizardChoices, type WizardIcon } from '../lib/context-wizard';

// ─── Icon set (stroke style matches the app's nav/card icons) ─

const ICON_PATHS: Record<WizardIcon, string> = {
  trophy:
    'M16.5 18.75h-9m9 0a3 3 0 013 3h-15a3 3 0 013-3m9 0v-3.375c0-.621-.503-1.125-1.125-1.125h-.871M7.5 18.75v-3.375c0-.621.504-1.125 1.125-1.125h.872m5.007 0H9.497m5.007 0a7.454 7.454 0 01-.982-3.172M9.497 14.25a7.454 7.454 0 00.981-3.172M5.25 4.236c-.982.143-1.954.317-2.916.52A6.003 6.003 0 007.73 9.728M5.25 4.236V4.5c0 2.108.966 3.99 2.48 5.228M5.25 4.236V2.721C7.456 2.41 9.71 2.25 12 2.25c2.291 0 4.545.16 6.75.47v1.516M7.73 9.728a6.726 6.726 0 002.748 1.35m8.272-6.842V4.5c0 2.108-.966 3.99-2.48 5.228m2.48-5.492a46.32 46.32 0 012.916.52 6.003 6.003 0 01-5.395 4.972m0 0a6.726 6.726 0 01-2.749 1.35m0 0a6.772 6.772 0 01-3.044 0',
  skull: 'M13 7a4 4 0 11-8 0 4 4 0 018 0zM9 14a6 6 0 00-6 6v1h12v-1a6 6 0 00-6-6zm12-2h-6',
  globe:
    'M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  map: 'M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7',
  scale: 'M3 6l3 1m0 0l-3 9a5.002 5.002 0 006.001 0M6 7l3 9M6 7l6-2m6 2l3-1m-3 1l-3 9a5.002 5.002 0 006.001 0M18 7l3 9m-3-9l-6-2m0-2v2m0 16V5m0 16H9m3 0h3',
  clock: 'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z',
  megaphone:
    'M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z',
  play: 'M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664zM21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  target: 'M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0zM15 11a3 3 0 11-6 0 3 3 0 016 0z',
  clipboard: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4',
  check: 'M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z',
  bell: 'M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9',
  flag: 'M3 21v-4m0 0V5a2 2 0 012-2h6.5l1 1H21l-3 6 3 6h-8.5l-1-1H5a2 2 0 00-2 2z',
  chart:
    'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z',
  link: 'M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1',
};

export function Icon(props: { name: WizardIcon; class?: string }) {
  return (
    <svg class={props.class ?? 'w-5 h-5'} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" d={ICON_PATHS[props.name]} />
    </svg>
  );
}

// ─── Small building blocks ───────────────────────────────────

/** Big tactile option card — the one-question-per-screen answer unit. */
function OptionCard(props: { icon: WizardIcon; label: string; blurb: string; selected: boolean; multi?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      class={`relative w-full text-left px-4 py-3.5 rounded-xl border transition-all
        ${
          props.selected
            ? 'border-accent-blue/60 bg-accent-blue/10 shadow-[0_0_0_1px_rgba(59,130,246,0.35)]'
            : 'border-white/10 bg-bg-tertiary/60 hover:border-white/25 hover:bg-bg-tertiary'
        }`}
      onClick={() => props.onClick()}
    >
      <div class="flex items-start gap-3">
        <div
          class={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 transition-colors
            ${props.selected ? 'bg-accent-blue/25 text-accent-blue' : 'bg-white/5 text-text-muted'}`}
        >
          <Icon name={props.icon} />
        </div>
        <div class="min-w-0 pr-6">
          <div class={`text-sm font-semibold ${props.selected ? 'text-text-primary' : 'text-text-primary/90'}`}>{props.label}</div>
          <div class="text-xs text-text-muted mt-0.5 leading-relaxed">{props.blurb}</div>
        </div>
      </div>
      {/* Selection indicator: radio dot or checkbox tick, top-right */}
      <div
        class={`absolute top-3 right-3 w-[18px] h-[18px] flex items-center justify-center
          ${props.multi ? 'rounded-md' : 'rounded-full'} border transition-colors
          ${props.selected ? 'border-accent-blue bg-accent-blue text-white' : 'border-white/25 bg-transparent'}`}
      >
        <Show when={props.selected}>
          <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7" />
          </svg>
        </Show>
      </div>
    </button>
  );
}

/** The per-step "you can change this later" one-liner. */
function TeachNote(props: { children: string }) {
  return (
    <div class="flex items-center gap-2 text-[11px] text-text-muted mt-4">
      <svg class="w-3.5 h-3.5 flex-shrink-0 text-accent-blue/70" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
      <span>{props.children}</span>
    </div>
  );
}

/** Step headline: tiny kicker + the one big question. */
function StepHead(props: { step: number; total: number; question: string; sub?: string }) {
  return (
    <div class="mb-5">
      <div class="text-[10px] font-semibold uppercase tracking-widest text-text-muted">
        Step {props.step} of {props.total}
      </div>
      <h2 class="text-xl font-semibold text-text-primary mt-1">{props.question}</h2>
      <Show when={props.sub}>
        <p class="text-sm text-text-secondary mt-1">{props.sub}</p>
      </Show>
    </div>
  );
}

const ACCENTS = {
  blue: { text: 'text-accent-blue', bg: 'bg-accent-blue/15', line: 'bg-accent-blue/25' },
  orange: { text: 'text-accent-orange', bg: 'bg-accent-orange/15', line: 'bg-accent-orange/25' },
  green: { text: 'text-accent-green', bg: 'bg-accent-green/15', line: 'bg-accent-green/25' },
} as const;

/** The wrap-up "how a round flows" poster: icon rail + phase groups. */
function RoundFlowTour(props: { choices: WizardChoices }) {
  const flow = () => roundFlowPhases(props.choices, { bot: flagEnabled('botHook') });
  return (
    <div class="space-y-4">
      <Show when={flow().pre.length > 0}>
        <div class="px-3 py-2.5 rounded-lg border border-accent-purple/30 bg-accent-purple/10">
          <For each={flow().pre}>
            {(item) => (
              <div class="flex items-center gap-2.5 text-xs">
                <span class="text-accent-purple">
                  <Icon name={item.icon} class="w-4 h-4" />
                </span>
                <span class="font-medium text-text-primary">{item.label}</span>
                <span class="text-text-muted">· {item.hint}</span>
              </div>
            )}
          </For>
        </div>
      </Show>

      <For each={flow().phases}>
        {(phase, phaseIndex) => {
          const accent = ACCENTS[phase.accent];
          return (
            <div>
              <div class="flex items-center gap-2 mb-2">
                <span class={`text-[10px] font-bold uppercase tracking-widest ${accent.text}`}>
                  {phaseIndex() + 1} · {phase.title}
                </span>
                <span class={`flex-1 h-px ${accent.line}`} />
              </div>
              <div class="space-y-0">
                <For each={phase.items}>
                  {(item, itemIndex) => (
                    <div class="flex gap-3">
                      {/* Icon rail with connecting line */}
                      <div class="flex flex-col items-center">
                        <div class={`w-8 h-8 rounded-full flex items-center justify-center ${accent.bg} ${accent.text}`}>
                          <Icon name={item.icon} class="w-4 h-4" />
                        </div>
                        <Show when={itemIndex() < phase.items.length - 1}>
                          <div class={`w-px flex-1 min-h-2 ${accent.line}`} />
                        </Show>
                      </div>
                      <div class="pb-3 pt-1 min-w-0">
                        <div class="text-sm font-medium text-text-primary leading-tight">{item.label}</div>
                        <div class="text-[11px] text-text-muted mt-0.5">{item.hint}</div>
                      </div>
                    </div>
                  )}
                </For>
              </div>
              <Show when={phase.note}>
                <div class="ml-11 -mt-1 mb-1 px-2.5 py-1.5 rounded-md bg-white/5 border border-white/10 text-[11px] text-text-secondary">{phase.note}</div>
              </Show>
            </div>
          );
        }}
      </For>

      <div class="flex items-start gap-2 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-[11px] text-text-secondary">
        <svg class="w-3.5 h-3.5 mt-px flex-shrink-0 text-accent-blue/70" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        <span>{flow().tip}</span>
      </div>
    </div>
  );
}

// ─── The wizard ──────────────────────────────────────────────

const QUESTION_STEPS = 7; // name, format, area, scoring, rhythm, announcements, leaderboard

interface NewContextWizardProps {
  isOpen: boolean;
  onClose: () => void;
}

export function NewContextWizard(props: NewContextWizardProps) {
  const navigate = useNavigate();
  // Fresh run every time the modal opens: each piece of the wizard's state starts over when
  // `isOpen` changes, and is the host's from there.
  const fresh =
    <T,>(value: () => T) =>
    () => {
      props.isOpen;
      return value();
    };
  const [step, setStep] = createSignal<number>(fresh(() => 0));
  const [choices, setChoices] = createStore<WizardChoices>(fresh(defaultWizardChoices), defaultWizardChoices());
  /** Sets one of the choices. */
  const choose = <K extends keyof WizardChoices>(key: K, value: WizardChoices[K]) =>
    setChoices((c) => {
      c[key] = value;
    });
  // Rhythm step local UI state (value+unit → durationHours).
  const [durValue, setDurValue] = createSignal<number>(fresh(() => 2));
  const [durUnit, setDurUnit] = createSignal<'hours' | 'days'>(fresh(() => 'days' as const));
  // Format picks a scoring DEFAULT (gauntlet → golf), but never overrides a
  // scoring the user chose themselves on the later step.
  const [scoringTouched, setScoringTouched] = createSignal<boolean>(fresh(() => false));

  const pickFormat = (format: 'standard' | 'gauntlet') => {
    const touched = scoringTouched();
    setChoices((c) => {
      c.format = format;
      if (format === 'gauntlet' && !c.eliminate) c.eliminate = { mode: 'count', value: 1 };
      // Gauntlets are classically played as golf (lowest total survives).
      if (!touched) c.scoring = format === 'gauntlet' ? 'golf' : 'classic';
    });
  };

  const pickScoring = (scoring: WizardChoices['scoring']) => {
    setScoringTouched(true);
    choose('scoring', scoring);
  };

  const isLast = () => step() === QUESTION_STEPS; // wrap-up index
  const canNext = () => (step() === 0 ? choices.name.trim().length > 0 : true);

  const next = () => {
    if (!canNext()) return;
    if (step() === 4) {
      // Leaving the rhythm step: fold value+unit into hours.
      const hours = durUnit() === 'days' ? durValue() * 24 : durValue();
      choose('durationHours', hours > 0 ? hours : undefined);
    }
    setStep((s) => Math.min(QUESTION_STEPS, s + 1));
  };
  const back = () => setStep((s) => Math.max(0, s - 1));

  const finish = (destination?: string) => {
    createContextFromConfig(buildWizardContext(snapshot(choices)));
    props.onClose();
    if (destination) navigate(destination);
  };

  const startBlank = () => {
    createContext(choices.name.trim() || 'New context');
    props.onClose();
  };

  /** Where the primary CTA should take them (countries/custom → Generators). */
  const primaryDestination = () => (choices.area === 'countries' || choices.area === 'custom' ? '/host/generators' : '/host/setup');

  return (
    <Modal isOpen={props.isOpen} onClose={props.onClose} size="md">
      <div class="px-5 md:px-7 pt-4 pb-5">
        {/* Progress dots */}
        <div class="flex items-center justify-between mb-5">
          <div class="flex items-center gap-1.5">
            <For each={Array.from({ length: QUESTION_STEPS + 1 })}>
              {(_, i) => (
                <div
                  class={`h-1.5 rounded-full transition-all duration-300 ${
                    i() === step() ? 'w-6 bg-accent-blue' : i() < step() ? 'w-1.5 bg-accent-blue/50' : 'w-1.5 bg-white/15'
                  }`}
                />
              )}
            </For>
          </div>
          <button
            class="p-1 rounded-lg text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors"
            onClick={() => props.onClose()}
            title="Close"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div class="md:max-h-[65vh] md:overflow-y-auto md:pr-1 animate-fade-in" data-step={step()}>
          <Switch>
            {/* ── 1 · Name ── */}
            <Match when={step() === 0}>
              <StepHead
                step={1}
                total={QUESTION_STEPS}
                question="What's your TPG called?"
                sub="I'll walk you through the setup — seven quick questions, and you can change every answer later."
              />
              <input
                type="text"
                placeholder="Euro TPG"
                class="w-full px-4 py-3 rounded-xl bg-bg-tertiary border border-white/10 text-base text-text-primary placeholder-text-muted focus:outline-none focus:border-accent-blue/50"
                value={choices.name}
                onInput={(e) => choose('name', e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') next();
                }}
                autofocus
              />
              <button class="mt-4 text-xs text-text-muted hover:text-text-secondary underline underline-offset-2" onClick={startBlank}>
                Skip the questions — start with a blank context
              </button>
            </Match>

            {/* ── 2 · Format ── */}
            <Match when={step() === 1}>
              <StepHead step={2} total={QUESTION_STEPS} question="How does your competition work?" />
              <div class="grid md:grid-cols-2 gap-2">
                <OptionCard
                  icon="trophy"
                  label="Standard"
                  blurb="Everyone plays every round — points add up across the season."
                  selected={choices.format === 'standard'}
                  onClick={() => pickFormat('standard')}
                />
                <OptionCard
                  icon="skull"
                  label="Gauntlet"
                  blurb="The lowest-placing players are knocked out after each round, until one remains."
                  selected={choices.format === 'gauntlet'}
                  onClick={() => pickFormat('gauntlet')}
                />
              </div>
              <Show when={choices.format === 'gauntlet'}>
                <div class="mt-3 px-4 py-3 rounded-xl border border-white/10 bg-bg-tertiary/60 flex items-center gap-3 flex-wrap animate-fade-in">
                  <span class="text-sm text-text-secondary">Knocked out per round:</span>
                  <input
                    type="number"
                    min="1"
                    class="w-16 px-2 py-1.5 rounded-md bg-bg-secondary border border-white/10 text-sm text-text-primary text-center focus:outline-none focus:border-accent-blue/50"
                    value={choices.eliminate?.value ?? 1}
                    onInput={(e) =>
                      choose('eliminate', {
                        mode: choices.eliminate?.mode ?? 'count',
                        value: Math.max(1, Number(e.currentTarget.value) || 1),
                      })
                    }
                  />
                  <div class="flex rounded-md overflow-hidden border border-white/10">
                    <For
                      each={
                        [
                          { id: 'count', label: 'players' },
                          { id: 'percent', label: '%' },
                        ] as const
                      }
                    >
                      {(opt) => (
                        <button
                          class={`px-2.5 py-1.5 text-xs transition-colors ${
                            (choices.eliminate?.mode ?? 'count') === opt.id
                              ? 'bg-accent-blue text-white'
                              : 'bg-bg-secondary text-text-secondary hover:text-text-primary'
                          }`}
                          onClick={() => choose('eliminate', { mode: opt.id, value: choices.eliminate?.value ?? 1 })}
                        >
                          {opt.label}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
              <TeachNote>
                Standard and Gauntlet are the two ways to run a competition — you can switch between them, and tune the elimination, on the Setup page at any
                point.
              </TeachNote>
            </Match>

            {/* ── 3 · Area ── */}
            <Match when={step() === 2}>
              <StepHead step={3} total={QUESTION_STEPS} question="Where can a round's target land?" />
              <div class="grid md:grid-cols-2 gap-2">
                <OptionCard
                  icon="map"
                  label="Anywhere on land"
                  blurb="Any country, no oceans. The classic choice."
                  selected={choices.area === 'land'}
                  onClick={() => choose('area', 'land')}
                />
                <OptionCard
                  icon="globe"
                  label="Whole world"
                  blurb="Truly anywhere — ocean included. Brutal but fun."
                  selected={choices.area === 'world'}
                  onClick={() => choose('area', 'world')}
                />
                <OptionCard
                  icon="target"
                  label="Specific countries"
                  blurb="Only the countries you pick — great for themed seasons."
                  selected={choices.area === 'countries'}
                  onClick={() => choose('area', 'countries')}
                />
                <OptionCard
                  icon="clipboard"
                  label="My own areas"
                  blurb="Your own map shapes (GeoJSON) — cities, islands, anything."
                  selected={choices.area === 'custom'}
                  onClick={() => choose('area', 'custom')}
                />
              </div>
              <TeachNote>
                {choices.area === 'countries'
                  ? "I'll take you to pick your countries on the Generators page right after this."
                  : choices.area === 'custom'
                    ? "I'll take you to paste your areas on the Generators page right after this."
                    : 'Fine-tuning — regions, odds, no-go zones — lives on the Generators page.'}
              </TeachNote>
            </Match>

            {/* ── 4 · Scoring ── */}
            <Match when={step() === 3}>
              <StepHead step={4} total={QUESTION_STEPS} question="How do players score?" />
              <div class="space-y-2">
                <OptionCard
                  icon="trophy"
                  label="Classic TPG points"
                  blurb="Distance + placement + bonuses for nailing it. The formula most TPGs run."
                  selected={choices.scoring === 'classic'}
                  onClick={() => pickScoring('classic')}
                />
                <OptionCard
                  icon="target"
                  label="Distance only"
                  blurb="Closer photo = more points. Simple and transparent."
                  selected={choices.scoring === 'distance'}
                  onClick={() => pickScoring('distance')}
                />
                <OptionCard
                  icon="scale"
                  label="Golf"
                  blurb="Your distance in meters IS your score — lowest total wins the season."
                  selected={choices.scoring === 'golf'}
                  onClick={() => pickScoring('golf')}
                />
              </div>
              <TeachNote>Every point rule is tweakable on the Leaderboard page, next to the results — I'm just giving you a solid start.</TeachNote>
            </Match>

            {/* ── 5 · Rhythm ── */}
            <Match when={step() === 4}>
              <StepHead step={5} total={QUESTION_STEPS} question="How long does a round usually run?" />
              <div class="px-4 py-4 rounded-xl border border-white/10 bg-bg-tertiary/60 space-y-3">
                <div class="flex items-center gap-2 flex-wrap text-sm text-text-secondary">
                  <span>Rounds run for</span>
                  <input
                    type="number"
                    min="1"
                    class="w-16 px-2 py-1.5 rounded-md bg-bg-secondary border border-white/10 text-sm text-text-primary text-center focus:outline-none focus:border-accent-blue/50"
                    value={durValue()}
                    onInput={(e) => setDurValue(Math.max(1, Number(e.currentTarget.value) || 1))}
                  />
                  <div class="flex rounded-md overflow-hidden border border-white/10">
                    <For
                      each={
                        [
                          { id: 'hours', label: 'hours' },
                          { id: 'days', label: 'days' },
                        ] as const
                      }
                    >
                      {(opt) => (
                        <button
                          class={`px-2.5 py-1.5 text-xs transition-colors ${
                            durUnit() === opt.id ? 'bg-accent-blue text-white' : 'bg-bg-secondary text-text-secondary hover:text-text-primary'
                          }`}
                          onClick={() => setDurUnit(opt.id)}
                        >
                          {opt.label}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
                <div class="flex items-center gap-2 flex-wrap text-sm text-text-secondary">
                  <span>and usually start around</span>
                  <input
                    type="time"
                    class="px-2 py-1.5 rounded-md bg-bg-secondary border border-white/10 text-sm text-text-primary focus:outline-none focus:border-accent-blue/50"
                    value={choices.startTimeOfDay ?? ''}
                    onInput={(e) => choose('startTimeOfDay', e.currentTarget.value || undefined)}
                  />
                  <span class="text-text-muted text-xs">(optional)</span>
                </div>
              </div>
              <TeachNote>Just a default for prefilling round times — it lives on the Setup page, and each round's own times are on the Round page.</TeachNote>
            </Match>

            {/* ── 6 · Announcements ── */}
            <Match when={step() === 5}>
              <StepHead
                step={6}
                total={QUESTION_STEPS}
                question="Which Discord messages should I draft for you?"
                sub="Pick any — these become ready-to-post drafts with the round's details filled in."
              />
              <div class="space-y-2">
                <OptionCard
                  icon="megaphone"
                  label="New round"
                  blurb="Announces the target(s) with map links when a round starts."
                  selected={choices.announcements.newRound}
                  multi
                  onClick={() =>
                    setChoices((c) => {
                      c.announcements.newRound = !c.announcements.newRound;
                    })
                  }
                />
                <OptionCard
                  icon="bell"
                  label="Reminder"
                  blurb="Pings whoever hasn't submitted before the round ends."
                  selected={choices.announcements.reminder}
                  multi
                  onClick={() =>
                    setChoices((c) => {
                      c.announcements.reminder = !c.announcements.reminder;
                    })
                  }
                />
                <OptionCard
                  icon="trophy"
                  label="Results"
                  blurb="Posts the podium once the round is scored."
                  selected={choices.announcements.results}
                  multi
                  onClick={() =>
                    setChoices((c) => {
                      c.announcements.results = !c.announcements.results;
                    })
                  }
                />
              </div>
              <TeachNote>I'll write sensible drafts — reword them anytime on the Communications page.</TeachNote>
            </Match>

            {/* ── 7 · Leaderboard ── */}
            <Match when={step() === 6}>
              <StepHead
                step={7}
                total={QUESTION_STEPS}
                question="Planning to share a live leaderboard with your players?"
                sub="A public page anyone can open — standings, the map, round history."
              />
              <div class="grid md:grid-cols-2 gap-2">
                <OptionCard
                  icon="chart"
                  label="Yes, sounds great"
                  blurb="I'll show you how publishing works once your first round is scored."
                  selected={choices.publicLeaderboard}
                  onClick={() => choose('publicLeaderboard', true)}
                />
                <OptionCard
                  icon="check"
                  label="Not for now"
                  blurb="You can always publish later — nothing is locked in."
                  selected={!choices.publicLeaderboard}
                  onClick={() => choose('publicLeaderboard', false)}
                />
              </div>
              <TeachNote>Publishing lives on the Leaderboard page and needs a quick Discord sign-in.</TeachNote>
            </Match>

            {/* ── Wrap-up: the guided tour ── */}
            <Match when={isLast()}>
              <div class="mb-5">
                <h2 class="text-xl font-semibold text-text-primary">You're set{choices.name.trim() ? `, ${choices.name.trim()}` : ''}!</h2>
                <p class="text-sm text-text-secondary mt-1">Here's what I set up — tap any line to jump straight to where it lives.</p>
              </div>

              <div class="space-y-1 mb-6">
                <For each={wizardSummary(choices)}>
                  {(row) => (
                    <button
                      class="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left hover:bg-white/5 transition-colors group"
                      onClick={() => finish(row.page)}
                      title={`Create and open ${row.pageLabel}`}
                    >
                      <span class="text-text-muted group-hover:text-text-secondary">
                        <Icon name={row.icon} class="w-4 h-4" />
                      </span>
                      <span class="flex-1 text-xs text-text-secondary group-hover:text-text-primary min-w-0">{row.label}</span>
                      <span class="text-[11px] text-accent-blue flex-shrink-0">→ {row.pageLabel}</span>
                    </button>
                  )}
                </For>
              </div>

              <div class="mb-2 text-[10px] font-semibold uppercase tracking-widest text-text-muted">How a round flows</div>
              <RoundFlowTour choices={choices} />
            </Match>
          </Switch>
        </div>

        {/* Footer */}
        <div class="flex items-center justify-between gap-2 mt-6 pt-4 border-t border-white/10">
          <Show when={step() > 0} fallback={<span />}>
            <Button variant="ghost" size="sm" onClick={back}>
              ← Back
            </Button>
          </Show>
          <Show
            when={isLast()}
            fallback={
              <Button size="sm" onClick={next} disabled={!canNext()}>
                Next →
              </Button>
            }
          >
            <div class="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => finish()}>
                Just create
              </Button>
              <Button size="sm" onClick={() => finish(primaryDestination())}>
                {choices.area === 'countries' || choices.area === 'custom' ? 'Create & open Generators' : 'Create & open Setup'}
              </Button>
            </div>
          </Show>
        </div>
      </div>
    </Modal>
  );
}
