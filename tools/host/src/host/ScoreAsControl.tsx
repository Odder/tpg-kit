import type { JSX } from '@solidjs/web';
import { createMemo, createSignal, For, Show, untrack } from 'solid-js';
import type { Coordinate } from '@tpg-kit/geo';
import type { ScoreAs } from '@tpg-kit/import';
import { parseCoordinate, formatCoordinate } from '@tpg-kit/geo';
import { formatDistance } from '@tpg-kit/shell/settings';
import { FlagName } from '@tpg-kit/ui';
import { ScoreAsIcon } from '@tpg-kit/ui';

/** Another submission a coordinate can be scored as — one entry of one message. */
export interface ScoreAsCandidate {
  fingerprint: string;
  entry: number;
  player: string;
  /** Where it scores (it may carry a ruling of its own). */
  at: Coordinate;
  /** Distance from the coordinate being ruled on, km — the list's sort key. */
  awayKm: number;
  /** Formatted distance from `at` to the round's target, when there is one. */
  targetLabel: string | null;
  excluded: boolean;
}

interface ScoreAsControlProps {
  /** The coordinate's current ruling. */
  value: ScoreAs | undefined;
  /** False when a set ruling couldn't be honoured (link gone / loop). */
  resolved: boolean;
  /** Formatted distance to the target as scored, and as submitted. */
  scoredDistance: string | null;
  submittedDistance: string | null;
  candidates: ScoreAsCandidate[];
  onChange: (value: ScoreAs | null) => void;
  /**
   * Whether the editor is open. Owned by the parent: every change rewrites the
   * entry, which re-renders the card (and this control) — local state would
   * snap the editor shut mid-edit.
   */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Left side of the trigger row (where the coordinate is: "in California"). */
  leading: JSX.Element;
}

/** How many of the nearest submissions to list before a search narrows it. */
const NEAREST = 6;

/**
 * "Score as" for one submitted coordinate: measure it from a different spot
 * (any coordinate format, or right-click the map), or from wherever another
 * submission scores — which ties the two. The submission itself never moves.
 *
 * Collapsed to a quiet link by default; a set ruling collapses to one summary
 * line with Edit / clear.
 */
export function ScoreAsControl(props: ScoreAsControlProps) {
  // Seeded from the ruling once, so an editor that's mounted open lands on the ruling's own view.
  // Untracked on purpose: these are what the host is typing, and must not follow the ruling (applying
  // a spot would put its formatted coordinate over the text they typed). openEditor sets them afresh.
  const initial = untrack(() => props.value);
  const open = () => props.open;
  const setOpen = (v: boolean) => props.onOpenChange(v);
  const [tab, setTab] = createSignal<'spot' | 'link'>(initial?.kind === 'link' ? 'link' : 'spot');
  const [spotText, setSpotText] = createSignal(initial?.kind === 'spot' ? formatCoordinate(initial.coord.lat, initial.coord.lng, 6) : '');
  const [search, setSearch] = createSignal('');
  const [draftNote, setDraftNote] = createSignal(initial?.note ?? '');

  const parsedSpot = createMemo(() => parseCoordinate(spotText()));
  const note = () => (props.value ? props.value.note ?? '' : draftNote());

  function openEditor() {
    const v = props.value;
    setTab(v?.kind === 'link' ? 'link' : 'spot');
    setSpotText(v?.kind === 'spot' ? formatCoordinate(v.coord.lat, v.coord.lng, 6) : '');
    setDraftNote(v?.note ?? '');
    setSearch('');
    setOpen(true);
  }

  /** Apply a ruling, carrying the note over. */
  function apply(rule: { kind: 'spot'; coord: Coordinate } | { kind: 'link'; fingerprint: string; entry: number }) {
    const n = note().trim();
    props.onChange({ ...rule, ...(n ? { note: n } : {}) } as ScoreAs);
  }

  function commitSpot() {
    const coord = parsedSpot();
    if (coord) apply({ kind: 'spot', coord });
  }

  function commitNote(text: string) {
    const n = text.trim();
    const v = props.value;
    if (!v) { setDraftNote(text); return; }
    if ((v.note ?? '') === n) return;
    const { note: _drop, ...rest } = v;
    props.onChange((n ? { ...rest, note: n } : rest) as ScoreAs);
  }

  function clear() {
    props.onChange(null);
    setOpen(false);
  }

  const linked = createMemo(() => {
    const v = props.value;
    if (v?.kind !== 'link') return null;
    return props.candidates.find(c => c.fingerprint === v.fingerprint && c.entry === v.entry) ?? null;
  });

  const shown = createMemo(() => {
    const q = search().trim().toLowerCase();
    const sorted = [...props.candidates].sort((a, b) => a.awayKm - b.awayKm);
    return q ? sorted.filter(c => c.player.toLowerCase().includes(q)) : sorted.slice(0, NEAREST);
  });

  const isSelected = (c: ScoreAsCandidate) =>
    props.value?.kind === 'link' && props.value.fingerprint === c.fingerprint && props.value.entry === c.entry;

  const tabClass = (on: boolean) =>
    `px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
      on ? 'bg-accent-cyan/80 text-white' : 'text-text-secondary hover:text-text-primary hover:bg-white/5'
    }`;

  return (
    <div class="space-y-1.5" onClick={e => e.stopPropagation()}>
      <div class="flex items-center gap-2">
        <div class="flex-1 min-w-0">{props.leading}</div>
        <Show when={!props.value && !open()}>
          <button
            type="button"
            class="flex items-center gap-1 text-[11px] text-text-muted hover:text-accent-cyan transition-colors flex-shrink-0"
            title="Score this coordinate from somewhere else, or tie it with another submission — it stays where it is on every map"
            onClick={openEditor}
          >
            <ScoreAsIcon class="w-3.5 h-3.5" />
            Score as…
          </button>
        </Show>
      </div>

      {/* Set, collapsed: one summary line. */}
      <Show when={props.value && !open()}>
        <Show
          when={props.resolved}
          fallback={
            <div class="flex items-start gap-2 px-2 py-1.5 rounded-md bg-accent-orange/10 border border-accent-orange/30 text-[11px] text-accent-orange">
              <ScoreAsIcon class="w-3.5 h-3.5 flex-shrink-0 mt-px" />
              <span class="flex-1">
                Scored as a submission that's no longer in this round (or the links loop) — scoring where it was submitted for now.
              </span>
              <button type="button" class="hover:text-text-primary" onClick={openEditor}>Edit</button>
              <button type="button" class="hover:text-text-primary" title="Remove the ruling" onClick={clear}>✕</button>
            </div>
          }
        >
          <div class="flex items-start gap-2 px-2 py-1.5 rounded-md bg-accent-cyan/10 border border-accent-cyan/30 text-[11px]">
            <ScoreAsIcon class="w-3.5 h-3.5 flex-shrink-0 mt-px text-accent-cyan" />
            <div class="flex-1 min-w-0 space-y-0.5">
              <div class="text-text-primary">
                <Show
                  when={props.value?.kind === 'link'}
                  fallback={<>Scored as <span class="font-mono">{props.value?.kind === 'spot' ? formatCoordinate(props.value.coord.lat, props.value.coord.lng, 5) : ''}</span></>}
                >
                  Scored as <span class="font-semibold"><FlagName text={linked()?.player ?? 'another submission'} /></span>'s submission — they tie
                </Show>
              </div>
              <Show when={props.scoredDistance}>
                <div class="text-text-muted">
                  {props.scoredDistance} from target
                  <Show when={props.submittedDistance}> · submitted {props.submittedDistance}</Show>
                </div>
              </Show>
              <Show when={props.value?.note}>
                <div class="text-text-secondary italic truncate" title={props.value?.note}>“{props.value?.note}”</div>
              </Show>
            </div>
            <button type="button" class="text-text-muted hover:text-text-primary" onClick={openEditor}>Edit</button>
            <button type="button" class="text-text-muted hover:text-accent-red" title="Remove the ruling — score where it was submitted" onClick={clear}>✕</button>
          </div>
        </Show>
      </Show>

      {/* Editor */}
      <Show when={open()}>
        <div class="px-2.5 py-2 rounded-md bg-bg-tertiary/60 border border-accent-cyan/30 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 text-[11px] font-medium text-accent-cyan">
              <ScoreAsIcon class="w-3.5 h-3.5" />
              Score as
            </div>
            <div class="inline-flex gap-0.5 p-0.5 bg-bg-secondary rounded-lg">
              <button type="button" class={tabClass(tab() === 'spot')} onClick={() => setTab('spot')}>Location</button>
              <button type="button" class={tabClass(tab() === 'link')} onClick={() => setTab('link')}>Another submission</button>
            </div>
          </div>

          <Show
            when={tab() === 'link'}
            fallback={
              <div class="space-y-1">
                <div class="flex gap-1.5">
                  <input
                    class={`flex-1 min-w-0 px-2 py-1 bg-bg-secondary border rounded text-xs font-mono text-text-primary placeholder-text-muted focus:outline-none ${
                      spotText() && !parsedSpot() ? 'border-accent-red/60' : 'border-white/10 focus:border-accent-cyan/50'
                    }`}
                    placeholder="Where to measure from — any coordinate format"
                    value={spotText()}
                    onInput={e => setSpotText(e.currentTarget.value)}
                    onKeyDown={e => { if (e.key === 'Enter') commitSpot(); }}
                  />
                  <button
                    type="button"
                    class="px-2 py-1 rounded text-xs font-medium bg-accent-cyan/80 text-white disabled:opacity-40 hover:bg-accent-cyan transition-colors"
                    disabled={!parsedSpot()}
                    onClick={commitSpot}
                  >
                    Set
                  </button>
                </div>
                <div class="text-[10px] text-text-muted">…or right-click the map → <span class="text-text-secondary">Score as here</span>.</div>
              </div>
            }
          >
            <div class="space-y-1">
              <Show when={props.candidates.length > NEAREST}>
                <input
                  class="w-full px-2 py-1 bg-bg-secondary border border-white/10 rounded text-xs text-text-primary placeholder-text-muted focus:outline-none focus:border-accent-cyan/50"
                  placeholder={`Search ${props.candidates.length} submissions…`}
                  value={search()}
                  onInput={e => setSearch(e.currentTarget.value)}
                />
              </Show>
              <Show
                when={shown().length > 0}
                fallback={<div class="text-[11px] text-text-muted py-1">{search() ? 'No one by that name.' : 'No other submissions in this round yet.'}</div>}
              >
                <div class="max-h-44 overflow-y-auto rounded border border-white/5 divide-y divide-white/5">
                  <For each={shown()}>
                    {c => (
                      <button
                        type="button"
                        class={`w-full flex items-center gap-2 px-2 py-1.5 text-left text-[11px] transition-colors ${
                          isSelected(c) ? 'bg-accent-cyan/15' : 'hover:bg-white/5'
                        } ${c.excluded ? 'opacity-60' : ''}`}
                        onClick={() => apply({ kind: 'link', fingerprint: c.fingerprint, entry: c.entry })}
                      >
                        <span class="flex-1 min-w-0 truncate text-text-primary"><FlagName text={c.player} /></span>
                        <Show when={c.excluded}><span class="text-text-muted">excluded</span></Show>
                        <span class="text-text-muted flex-shrink-0">{formatDistance(c.awayKm)} away</span>
                        <Show when={c.targetLabel}>
                          <span class="text-text-secondary flex-shrink-0">· {c.targetLabel} to target</span>
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
              <div class="text-[10px] text-text-muted">Nearest first. Scores wherever that one scores — the two tie.</div>
            </div>
          </Show>

          <input
            class="w-full px-2 py-1 bg-bg-secondary border border-white/10 rounded text-xs text-text-primary placeholder-text-muted focus:outline-none focus:border-accent-cyan/50"
            placeholder="Note for the board (optional) — e.g. same statue, per rule 4"
            value={note()}
            onBlur={e => commitNote(e.currentTarget.value)}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          />

          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] text-text-muted">The submission stays where it is on every map — only scoring moves.</span>
            <div class="flex items-center gap-2 flex-shrink-0">
              <Show when={props.value}>
                <button type="button" class="text-[11px] text-text-muted hover:text-accent-red" onClick={clear}>Remove</button>
              </Show>
              <button type="button" class="text-[11px] font-medium text-accent-cyan hover:text-text-primary" onClick={() => setOpen(false)}>Done</button>
            </div>
          </div>
        </div>
      </Show>
    </div>
  );
}
