import { type Accessor, createMemo, For, Show } from 'solid-js';
import { computeMatchupStats, percentileDistance } from '@tpg-kit/worldcup';
import { formatDistance } from '@tpg-kit/shell/settings';
import { type WCViewProps, Panel, PlayerLink, TriBar, WinMap, fmtPct, COLOR_A, COLOR_B, COLOR_DRAW } from './shared';

interface HeadToHeadProps extends WCViewProps {
  /** Lifted pairing so other tabs can deep-link a matchup. */
  a: Accessor<string>;
  b: Accessor<string>;
  setA: (name: string) => void;
  setB: (name: string) => void;
}

/** Pick any two players: exact odds, coverage comparison, and a win-region map. */
export function HeadToHeadTab(props: HeadToHeadProps) {
  const playersByGroup = createMemo(() => {
    const d = props.data();
    if (!d) return [];
    return [...d.groups.keys()].sort().map((g) => ({
      group: g,
      members: d.groups.get(g)!,
    }));
  });

  // Default to the two title favorites once odds exist.
  const selectedA = createMemo(() => {
    if (props.a()) return props.a();
    const o = props.odds();
    if (!o || o.players.length === 0) return '';
    return [...o.players].sort((a, b) => b.pChampion - a.pChampion)[0]?.name ?? '';
  });
  const selectedB = createMemo(() => {
    if (props.b()) return props.b();
    const o = props.odds();
    if (!o || o.players.length < 2) return '';
    const sorted = [...o.players].sort((a, b) => b.pChampion - a.pChampion);
    return sorted.find((p) => p.name !== selectedA())?.name ?? '';
  });

  const rowA = createMemo(() => props.rowByName().get(selectedA()) ?? null);
  const rowB = createMemo(() => props.rowByName().get(selectedB()) ?? null);

  const stats = createMemo(() => {
    const seedCount = props.seeds().length;
    if (!selectedA() || !selectedB() || seedCount === 0) return null;
    return computeMatchupStats(rowA(), rowB(), seedCount);
  });

  const PCTS = [10, 25, 50, 75, 90];
  const percentiles = (row: Float64Array | null) => (row ? PCTS.map((p) => percentileDistance(row, p)) : null);
  const pctsA = createMemo(() => percentiles(rowA()));
  const pctsB = createMemo(() => percentiles(rowB()));

  const playerSelect = (value: () => string, onChange: (v: string) => void, color: string) => (
    <select
      onChange={(e) => onChange(e.currentTarget.value)}
      class="bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1.5 text-sm
             focus:outline-none focus:border-accent-blue/50 w-full"
      style={{ color }}
    >
      <For each={playersByGroup()}>
        {(g) => (
          <optgroup label={g.group}>
            <For each={g.members}>
              {(name) => {
                // Each option's own "am I the pick", as the Tournament's matchup has it: a new pick writes
                // the two options it touches, not every option's unchanged state again.
                const picked = createMemo(() => name === value());
                return (
                  <option value={name} selected={picked()}>
                    {name}
                  </option>
                );
              }}
            </For>
          </optgroup>
        )}
      </For>
    </select>
  );

  return (
    <div class="space-y-4">
      <Panel
        title="Head to head"
        info={`Exact win/loss odds for a best-of-1 — every land seed in the pool is scored for both players, closer point takes it. The percentile table shows each player's closest-point distance distribution (p50 = their median against a random land target).`}
      >
        <Show when={playersByGroup().length > 0} fallback={<p class="text-sm text-text-muted">Waiting for live data…</p>}>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
            {playerSelect(selectedA, props.setA, COLOR_A)}
            {playerSelect(selectedB, props.setB, COLOR_B)}
          </div>

          <Show when={stats()} fallback={<p class="text-sm text-text-muted">Pick two players.</p>}>
            <div class="flex items-baseline justify-between text-sm mb-1.5">
              <span class="font-semibold" style={{ color: COLOR_A }}>
                <PlayerLink name={selectedA()} nav={props.nav} /> <span class="font-mono">{fmtPct(stats()!.win)}</span>
              </span>
              <Show when={stats()!.draw >= 0.0005}>
                <span class="text-xs font-mono" style={{ color: COLOR_DRAW }}>
                  tie {fmtPct(stats()!.draw)}
                </span>
              </Show>
              <span class="font-semibold text-right" style={{ color: COLOR_B }}>
                <span class="font-mono">{fmtPct(stats()!.loss)}</span> <PlayerLink name={selectedB()} nav={props.nav} />
              </span>
            </div>
            <TriBar win={stats()!.win} draw={stats()!.draw} loss={stats()!.loss} class="h-3" />

            {/* Coverage percentiles */}
            <div class="mt-4 overflow-x-auto">
              <table class="w-full text-xs border-collapse">
                <thead>
                  <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                    <th class="py-1.5 text-left">Closest-point distance</th>
                    <For each={PCTS}>{(p) => <th class="py-1.5 text-right">p{p}</th>}</For>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/5">
                  <tr>
                    <td class="py-1.5 font-medium" style={{ color: COLOR_A }}>
                      <PlayerLink name={selectedA()} nav={props.nav} />
                    </td>
                    <For each={pctsA() ?? []}>{(v) => <td class="py-1.5 text-right font-mono tabular-nums text-text-secondary">{formatDistance(v)}</td>}</For>
                    <Show when={!pctsA()}>
                      <td colspan={5} class="py-1.5 text-right text-text-muted">
                        no tracker data
                      </td>
                    </Show>
                  </tr>
                  <tr>
                    <td class="py-1.5 font-medium" style={{ color: COLOR_B }}>
                      <PlayerLink name={selectedB()} nav={props.nav} />
                    </td>
                    <For each={pctsB() ?? []}>{(v) => <td class="py-1.5 text-right font-mono tabular-nums text-text-secondary">{formatDistance(v)}</td>}</For>
                    <Show when={!pctsB()}>
                      <td colspan={5} class="py-1.5 text-right text-text-muted">
                        no tracker data
                      </td>
                    </Show>
                  </tr>
                </tbody>
              </table>
            </div>
          </Show>
        </Show>
      </Panel>

      <Show when={stats()}>
        <Panel
          title="Who wins where"
          info="Every dot is one possible target location, colored by who'd take it — the landmass shape comes free since the seeds are uniform on land."
          headerRight={
            <div class="flex items-center gap-3 text-[10px] text-text-secondary">
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block" style={{ background: COLOR_A }} />
                <PlayerLink name={selectedA()} nav={props.nav} />
              </span>
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block" style={{ background: COLOR_DRAW }} />
                dead heat
              </span>
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block" style={{ background: COLOR_B }} />
                <PlayerLink name={selectedB()} nav={props.nav} />
              </span>
            </div>
          }
        >
          <WinMap seeds={props.seeds} perSeed={() => stats()?.perSeed ?? null} />
        </Panel>
      </Show>
    </div>
  );
}
