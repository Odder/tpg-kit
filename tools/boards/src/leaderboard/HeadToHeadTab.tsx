// Head to head — pick two competitors and compare them, World-Cup style:
// their actual record in this competition (from the baked rounds), exact
// win/loss odds from public coverage, percentile distances, and a map of who
// wins where. The coverage parts reuse the shared field analysis; the record
// works even when no coverage data matched.

import { type Accessor, createMemo, createSignal, For, Show } from 'solid-js';
import { rowKey, type LeaderboardSnapshot } from '@tpg-kit/board';
import { rowOf, poolBounds, type FieldState, type FieldStrength } from '@tpg-kit/board';
import { computeMatchupStats, percentileDistance } from '@tpg-kit/worldcup';
import { coverageMatchupUrl, type AnalyseLinkOptions } from '@tpg-kit/board';
import { toolLinkOptions } from '@tpg-kit/shell';
import { TerritoryMap, fmtPct } from '@tpg-kit/widgets';
import { FlagName } from '@tpg-kit/ui';
import { PlayerCombobox, type ComboOption } from '@tpg-kit/widgets';
import { SectionLabel } from './parts';
import { fieldStandings, isGauntlet } from '@tpg-kit/board';
import { fmtDist } from '../distances';

/** Where the coverage link opens: the analysisLinks flag (the shell's), from this site's origin. */
const linkOptions = (): AnalyseLinkOptions => ({ ...toolLinkOptions(), origin: window.location.origin });

// Fixed sides — always red vs blue, so a matchup never compares two lookalike
// player colours (e.g. purple vs light-purple) when the field is large.
const COLOR_A = '#3b82f6'; // blue
const COLOR_B = '#ef4444'; // red
const COLOR_DRAW = '#64748b';
const PCTS = [10, 25, 50, 75, 90];

export function HeadToHeadTab(props: { snapshot: LeaderboardSnapshot; field: Accessor<FieldState>; onPlayerClick: (key: string) => void }) {
  const st = createMemo(() => fieldStandings(props.snapshot));
  const competitors = () => st()?.rows ?? props.snapshot.competitors.map((c, i) => ({ key: c.key, name: c.name, rank: i + 1 }));
  const nameOf = createMemo(() => new Map(props.snapshot.competitors.map((c) => [c.key, c.name])));

  // Default pairing: the top two of the standings.
  const [a, setA] = createSignal('');
  const [b, setB] = createSignal('');
  const keyA = createMemo(() => a() || competitors()[0]?.key || '');
  const keyB = createMemo(() => b() || competitors().find((c) => c.key !== keyA())?.key || '');
  const colorA = () => COLOR_A;
  const colorB = () => COLOR_B;

  // ── Actual record in this competition (works without coverage data) ──
  const record = createMemo(() => {
    const rounds: { index: number; winner: 'a' | 'b' | 'tie'; label: string }[] = [];
    let winsA = 0,
      winsB = 0;
    for (const r of props.snapshot.rounds) {
      const ra = r.rows.find((row) => rowKey(row) === keyA());
      const rb = r.rows.find((row) => rowKey(row) === keyB());
      if (!ra || !rb) continue;
      const winner = ra.distanceKm < rb.distanceKm ? 'a' : rb.distanceKm < ra.distanceKm ? 'b' : 'tie';
      if (winner === 'a') winsA++;
      if (winner === 'b') winsB++;
      rounds.push({
        index: r.index,
        winner,
        label: `${r.name ?? `Round ${r.index}`}: ${fmtDist(ra.distanceKm)} vs ${fmtDist(rb.distanceKm)}`,
      });
    }
    return { rounds, winsA, winsB };
  });

  // ── Coverage-based odds (needs the field analysis) ──
  const fs = (): FieldStrength | null => {
    const f = props.field();
    return f.status === 'ready' ? f.fs : null;
  };
  const stats = createMemo(() => {
    const f = fs();
    if (!f || !keyA() || !keyB() || f.seeds.length === 0) return null;
    const rowA = rowOf(f, keyA());
    const rowB = rowOf(f, keyB());
    if (!rowA && !rowB) return null;
    return computeMatchupStats(rowA, rowB, f.seeds.length);
  });
  const pcts = (key: () => string) =>
    createMemo(() => {
      const f = fs();
      const row = f ? rowOf(f, key()) : null;
      return row ? PCTS.map((p) => percentileDistance(row, p)) : null;
    });
  const pctsA = pcts(keyA);
  const pctsB = pcts(keyB);

  // Per-seed outcome → the pair's colors, plotted on the shared territory map.
  const seedColors = createMemo<string[] | null>(() => {
    const s = stats();
    if (!s) return null;
    const palette = [colorA(), COLOR_DRAW, colorB()];
    return Array.from(s.perSeed, (o) => palette[o]);
  });
  const mapBounds = createMemo(() => {
    const f = fs();
    return f ? poolBounds(f) : null;
  });

  const options = createMemo<ComboOption[]>(() => competitors().map((c) => ({ key: c.key, label: c.name })));
  const picker = (value: () => string, onChange: (v: string) => void, color: () => string) => (
    <PlayerCombobox options={options()} value={value()} onChange={onChange} color={color()} large />
  );

  return (
    <div class="space-y-4 lb-reveal" style={{ '--lb-delay': '140ms' }}>
      {/* ── Pairing + this competition's record ── */}
      <div class="lb-panel p-4 md:p-5">
        <SectionLabel class="mb-3">Head to head</SectionLabel>
        <div class="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-3">
          {picker(keyA, setA, colorA)}
          <span class="lb-label lb-label-soft justify-self-center">vs</span>
          {picker(keyB, setB, colorB)}
        </div>

        <Show when={record().rounds.length > 0} fallback={<p class="text-xs text-text-muted italic mt-4">These two haven't met in a scored round yet.</p>}>
          <div class="mt-4">
            <div class="flex items-baseline justify-between text-sm mb-1.5">
              <span class="font-semibold" style={{ color: colorA() }}>
                <span class="lb-name-link" onClick={() => props.onPlayerClick(keyA())}>
                  <FlagName text={nameOf().get(keyA())} />
                </span>{' '}
                <span class="font-mono">{record().winsA}</span>
              </span>
              <span class="lb-label lb-label-soft">
                closer in {record().rounds.length} shared round{record().rounds.length === 1 ? '' : 's'}
              </span>
              <span class="font-semibold text-right" style={{ color: colorB() }}>
                <span class="font-mono">{record().winsB}</span>{' '}
                <span class="lb-name-link" onClick={() => props.onPlayerClick(keyB())}>
                  <FlagName text={nameOf().get(keyB())} />
                </span>
              </span>
            </div>
            {/* One chip per shared round, colored by who took it. The record is worked out anew for every
                snapshot and every pair: a chip is kept by its round. */}
            <div class="flex flex-wrap gap-1.5">
              <For each={record().rounds} keyed={(rr) => rr.index}>
                {(rr) => (
                  <span
                    class="lb-h2h-round"
                    style={{
                      'border-color': rr().winner === 'tie' ? COLOR_DRAW : rr().winner === 'a' ? colorA() : colorB(),
                      color: rr().winner === 'tie' ? COLOR_DRAW : rr().winner === 'a' ? colorA() : colorB(),
                    }}
                    title={rr().label}
                  >
                    R{rr().index}
                  </span>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>

      {/* ── Coverage odds ── */}
      <Show when={props.field().status === 'loading'}>
        <div class="lb-panel px-4 py-2.5 flex items-center gap-2.5 text-xs text-text-secondary">
          <span class="animate-spin w-3.5 h-3.5 border-2 border-accent-blue border-t-transparent rounded-full shrink-0" />
          Rating the matchup from public coverage… <span class="text-text-muted truncate">{(props.field() as { phase: string }).phase}</span>
        </div>
      </Show>
      <Show when={props.field().status === 'empty'}>
        <div class="lb-panel px-4 py-2.5 text-xs text-text-muted">Coverage comparison unavailable — no public sheets matched these players.</div>
      </Show>

      <Show when={stats()}>
        {(s) => (
          <div class="lb-panel p-4 md:p-5">
            <SectionLabel class="mb-3">
              Coverage odds
              <span class="lb-label-soft normal-case tracking-normal">
                · a single random round from {fs()?.poolSource === 'area' ? "this game's target area" : 'world land'}, closer point wins
              </span>
            </SectionLabel>

            <div class="flex items-baseline justify-between text-sm mb-1.5">
              <span class="font-semibold" style={{ color: colorA() }}>
                <FlagName text={nameOf().get(keyA())} /> <span class="font-mono">{fmtPct(s().win)}</span>
              </span>
              <Show when={s().draw >= 0.0005}>
                <span class="text-xs font-mono" style={{ color: COLOR_DRAW }}>
                  tie {fmtPct(s().draw)}
                </span>
              </Show>
              <span class="font-semibold text-right" style={{ color: colorB() }}>
                <span class="font-mono">{fmtPct(s().loss)}</span> <FlagName text={nameOf().get(keyB())} />
              </span>
            </div>
            <div class="flex h-3 rounded-full overflow-hidden bg-white/5">
              <div style={{ width: `${s().win * 100}%`, background: colorA() }} />
              <div style={{ width: `${s().draw * 100}%`, background: COLOR_DRAW }} />
              <div style={{ width: `${s().loss * 100}%`, background: colorB() }} />
            </div>

            {/* Percentile distances */}
            <div class="mt-4 overflow-x-auto">
              <table class="w-full text-xs border-collapse">
                <thead>
                  <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                    <th class="py-1.5 text-left font-medium">Closest-point distance</th>
                    <For each={PCTS}>{(p) => <th class="py-1.5 text-right font-medium">p{p}</th>}</For>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/5">
                  <For
                    each={[
                      { key: keyA, color: colorA, values: pctsA },
                      { key: keyB, color: colorB, values: pctsB },
                    ]}
                  >
                    {(row) => (
                      <tr>
                        <td class="py-1.5 font-medium" style={{ color: row.color() }}>
                          <FlagName text={nameOf().get(row.key())} />
                        </td>
                        <Show
                          when={row.values()}
                          fallback={
                            <td colspan={PCTS.length} class="py-1.5 text-right text-text-muted">
                              no coverage data
                            </td>
                          }
                        >
                          {(vs) => <For each={vs()}>{(v) => <td class="py-1.5 text-right font-mono tabular-nums text-text-secondary">{fmtDist(v)}</td>}</For>}
                        </Show>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Show>

      {/* ── Who wins where ── */}
      <Show when={seedColors()}>
        <div class="lb-panel p-4">
          <div class="flex items-center justify-between mb-2.5 flex-wrap gap-2">
            <SectionLabel>Who wins where</SectionLabel>
            <div class="flex items-center gap-3 text-[10px] text-text-secondary">
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block" style={{ background: colorA() }} />
                <FlagName text={nameOf().get(keyA())} />
              </span>
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block" style={{ background: COLOR_DRAW }} />
                dead heat
              </span>
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block" style={{ background: colorB() }} />
                <FlagName text={nameOf().get(keyB())} />
              </span>
            </div>
          </div>
          <TerritoryMap seeds={() => fs()?.seeds ?? []} colors={seedColors} bounds={mapBounds} />
          <p class="text-[10px] text-text-muted mt-2">
            Every dot is one possible target, colored by whose pins sit closer.
            {isGauntlet(props.snapshot) ? ' In a gauntlet this is exactly the duel that decides who survives longer.' : ''}
          </p>
        </div>
      </Show>

      {/* ── Open the full coverage in the closest tool ── */}
      <Show when={keyA() && keyB()}>
        <a
          class="lb-panel p-4 flex items-center justify-between gap-3 group no-underline"
          href={coverageMatchupUrl(nameOf().get(keyA()) ?? '', nameOf().get(keyB()) ?? '', linkOptions())}
          target="_blank"
          rel="noopener"
        >
          <div class="min-w-0">
            <div class="text-sm text-text-primary font-medium">See the full coverage</div>
            <div class="text-xs text-text-muted">
              Open{' '}
              <span class="font-medium" style={{ color: colorA() }}>
                <FlagName text={nameOf().get(keyA())} />
              </span>{' '}
              vs{' '}
              <span class="font-medium" style={{ color: colorB() }}>
                <FlagName text={nameOf().get(keyB())} />
              </span>{' '}
              in the closest tool.
            </div>
          </div>
          <span class="lb-analyse shrink-0 group-hover:opacity-100">Open ↗</span>
        </a>
      </Show>
    </div>
  );
}
