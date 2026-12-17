import { createSignal, For, Show } from 'solid-js';
import { lockedRounds, competitionFormat, working, exportFormat } from '../stores/host';
import type { Standings } from '@tpg-kit/scoring';
import type { BracketStandings, SwissStandings, GroupStandings } from '@tpg-kit/scoring';
import { competitionToText, competitionToKML } from '../lib/competition-export';
import { downloadFile } from '@tpg-kit/browser';
import { exportFileMeta } from '@tpg-kit/format';
import { copyToClipboard } from '@tpg-kit/browser';
import { FlagName } from '@tpg-kit/ui';

export function rankPrefix(rank: number): string {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return `#${rank}`;
}

/** Standard / gauntlet cumulative points table + whole-competition text export. */
export function ScoreStandings(props: { st: Standings }) {
  const [copied, setCopied] = createSignal(false);
  let copiedTimer: ReturnType<typeof setTimeout>;
  const buildText = () => competitionToText(working.name, lockedRounds(), props.st, competitionFormat(), exportFormat());

  async function copyAll() {
    if (await copyToClipboard(buildText())) {
      setCopied(true);
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setCopied(false), 1500);
    }
  }
  function downloadAll() {
    const text = buildText();
    const { ext, mime } = exportFileMeta(text);
    downloadFile(text, `tpg-competition.${ext === 'tsv' || ext === 'csv' ? 'txt' : ext}`, mime);
  }
  function downloadMap() {
    downloadFile(competitionToKML(working.name, lockedRounds()), 'tpg-competition.kml', 'application/vnd.google-earth.kml+xml');
  }

  return (
    <div class="space-y-2">
      <div class="text-[11px] text-text-muted">
        After {props.st.roundCount} round{props.st.roundCount === 1 ? '' : 's'}
      </div>
      <div class="space-y-0.5">
        <For each={props.st.rows}>
          {(row) => (
            <details class={`px-2.5 py-1.5 bg-bg-tertiary/50 rounded-lg ${row.eliminatedRound ? 'opacity-60' : ''}`}>
              <summary class="flex items-center justify-between gap-2 text-xs cursor-pointer list-none">
                <span class="flex items-center gap-2 min-w-0">
                  <span class="flex-shrink-0 w-7">{rankPrefix(row.rank)}</span>
                  <span class="font-medium text-text-primary truncate">
                    <FlagName text={row.name} />
                  </span>
                  <Show when={row.eliminatedRound}>
                    <span class="px-1 py-0.5 text-[9px] rounded bg-accent-red/15 text-accent-red flex-shrink-0">out R{row.eliminatedRound}</span>
                  </Show>
                </span>
                <span class="font-semibold text-accent-green flex-shrink-0">{Math.round(row.total).toLocaleString('en-US')}</span>
              </summary>
              <div class="mt-1.5 pl-9 flex flex-wrap gap-x-3 gap-y-0.5">
                <For each={row.perRound}>
                  {(pts, i) => (
                    <span class="text-[10px] text-text-muted">
                      R{i() + 1}: <span class="text-text-secondary">{Math.round(pts).toLocaleString('en-US')}</span>
                    </span>
                  )}
                </For>
              </div>
            </details>
          )}
        </For>
      </div>
      <div class="flex items-center gap-2 pt-1">
        <button
          class="flex-1 px-2.5 py-1.5 rounded-lg text-xs text-text-secondary bg-bg-tertiary border border-white/10 hover:text-text-primary transition-colors"
          onClick={copyAll}
        >
          {copied() ? 'Copied!' : 'Copy standings'}
        </button>
        <button
          class="flex-1 px-2.5 py-1.5 rounded-lg text-xs text-text-secondary bg-bg-tertiary border border-white/10 hover:text-text-primary transition-colors"
          onClick={downloadAll}
        >
          Download
        </button>
        <button
          class="flex-1 px-2.5 py-1.5 rounded-lg text-xs text-text-secondary bg-bg-tertiary border border-white/10 hover:text-text-primary transition-colors"
          onClick={downloadMap}
          title="All rounds as a KML map — one layer per round"
        >
          Download map
        </button>
      </div>
    </div>
  );
}

/** Round-by-round knockout bracket → champion. */
export function BracketView(props: { st: BracketStandings }) {
  return (
    <div class="space-y-2">
      <Show when={props.st.championName}>
        <div class="px-2.5 py-1.5 rounded-lg bg-accent-green/10 border border-accent-green/20 text-sm text-accent-green font-semibold">
          🏆 Champion: <FlagName text={props.st.championName ?? undefined} />
        </div>
      </Show>
      <For each={props.st.rounds}>
        {(r) => (
          <div class="space-y-1">
            <div class="text-[11px] font-medium text-text-secondary">{r.label}</div>
            <For each={r.matches}>
              {(m) => (
                <div class="flex items-center justify-between gap-2 px-2.5 py-1 bg-bg-tertiary/50 rounded-lg text-xs">
                  <Show
                    when={m.b !== null}
                    fallback={
                      <span class="text-text-secondary truncate">
                        <FlagName text={m.aName} /> <span class="text-text-muted">— bye</span>
                      </span>
                    }
                  >
                    <span class="flex items-center gap-1.5 min-w-0">
                      <span class={`truncate ${m.winner === m.a ? 'text-accent-green font-semibold' : 'text-text-muted line-through'}`}>
                        <FlagName text={m.aName} />
                      </span>
                      <span class="text-text-muted flex-shrink-0">vs</span>
                      <span class={`truncate ${m.winner === m.b ? 'text-accent-green font-semibold' : 'text-text-muted line-through'}`}>
                        <FlagName text={m.bName ?? undefined} />
                      </span>
                    </span>
                  </Show>
                </div>
              )}
            </For>
          </div>
        )}
      </For>
    </div>
  );
}

/** Swiss W-L table. */
export function SwissTable(props: { st: SwissStandings }) {
  return (
    <div class="space-y-2">
      <div class="text-[11px] text-text-muted">
        Round {Math.min(props.st.roundsPlayed + 1, props.st.totalRounds)} of {props.st.totalRounds} · {props.st.roundsPlayed} played
      </div>
      <div class="space-y-0.5">
        <For each={props.st.rows}>
          {(row) => (
            <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-bg-tertiary/50 rounded-lg text-xs">
              <span class="flex items-center gap-2 min-w-0">
                <span class="flex-shrink-0 w-7">{rankPrefix(row.rank)}</span>
                <span class="font-medium text-text-primary truncate">{row.name}</span>
              </span>
              <span class="flex items-center gap-2 flex-shrink-0">
                <span class="font-semibold text-text-primary">
                  {row.wins}–{row.losses}
                </span>
                <Show when={row.byes > 0}>
                  <span class="text-[10px] text-text-muted">({row.byes} bye)</span>
                </Show>
              </span>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

/** Per-team round-robin tables. */
export function GroupTables(props: { st: GroupStandings }) {
  return (
    <div class="space-y-3">
      <div class="text-[11px] text-text-muted">
        {props.st.roundsPlayed} of {props.st.totalRounds} rounds played
      </div>
      <For each={props.st.groups}>
        {(g) => (
          <div class="space-y-1">
            <div class="text-[11px] font-medium text-text-secondary">{g.group}</div>
            <For each={g.rows}>
              {(row) => (
                <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-bg-tertiary/50 rounded-lg text-xs">
                  <span class="flex items-center gap-2 min-w-0">
                    <span class="flex-shrink-0 w-7">{rankPrefix(row.rank)}</span>
                    <span class="font-medium text-text-primary truncate">
                      <FlagName text={row.name} />
                    </span>
                  </span>
                  <span class="font-semibold text-text-primary flex-shrink-0">
                    {row.wins}–{row.losses}
                  </span>
                </div>
              )}
            </For>
          </div>
        )}
      </For>
    </div>
  );
}
