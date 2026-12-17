// Pick a player for one end of a chain. Built on the shared SmartInput: type to
// search (exact → starts with → contains → fuzzy), or take a suggestion.

import { createMemo, Show } from 'solid-js';
import { SmartInput, type SmartInputRow } from '@tpg-kit/ui';
import { normalizeHandle } from '@tpg-kit/tracker';
import { searchTracker } from '@tpg-kit/shell/tracker';
import { useConnections } from './state';

interface Props {
  label: string;
  value: number | null;
  color: string;
  onChange: (p: number | null) => void;
  /** Leave this person out of the suggestions (the other end of the chain). */
  exclude?: number | null;
}

export function PlayerPicker(props: Props) {
  const c = useConnections();

  function sub(p: number): string {
    const deg = c.degree(p);
    const k = c.islandOf(p);
    const where = k < 0 ? '' : c.islandSize(k) <= 1 ? 'a loner' : k === 0 ? 'main continent' : `island of ${c.islandSize(k)}`;
    return [`${deg.toLocaleString('en-US')} ${deg === 1 ? 'contact' : 'contacts'}`, where].filter(Boolean).join(' · ');
  }

  function rows(raw: string): SmartInputRow[] {
    const people = c.people();
    if (!people) return [];
    const q = normalizeHandle(raw);
    const row = (p: number, section: string): SmartInputRow => ({
      section,
      label: people.names[p],
      sub: sub(p),
      run: () => props.onChange(p),
    });

    if (!q) {
      // Nothing typed: the best-connected players are a fun place to start.
      const order = [...Array(people.count).keys()]
        .filter((p) => p !== props.exclude)
        .sort((a, b) => c.degree(b) - c.degree(a))
        .slice(0, 6);
      return order.map((p) => row(p, 'Most connected'));
    }

    const scored: { p: number; score: number }[] = [];
    for (let p = 0; p < people.count; p++) {
      if (p === props.exclude) continue;
      const h = normalizeHandle(people.names[p]);
      const key = people.keys[p];
      const score = h === q || key === q ? 3 : h.startsWith(q) || key.startsWith(q) ? 2 : h.includes(q) ? 1 : 0;
      if (score) scored.push({ p, score });
    }
    scored.sort((a, b) => b.score - a.score || people.guesses[b.p] - people.guesses[a.p]);
    const out = scored.slice(0, 8).map((s) => row(s.p, 'Players'));

    // Fuzzy fallback (typos, alias spellings) via the tracker's own search.
    if (out.length < 8) {
      const seen = new Set(scored.map((s) => s.p));
      const res = searchTracker(raw, 12);
      for (const h of [res.exact?.h, ...res.candidates.map((x) => x.h)]) {
        const p = h ? people.byHandle.get(h) : undefined;
        if (p === undefined || seen.has(p) || p === props.exclude) continue;
        seen.add(p);
        out.push(row(p, 'Did you mean'));
        if (out.length >= 8) break;
      }
    }
    return out;
  }

  // The player picked, as something a Show can hand its content (player 0 is somebody).
  const picked = createMemo(() => (props.value === null ? null : { p: props.value }));

  return (
    <div>
      <div class="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">{props.label}</div>
      <Show
        when={picked()}
        fallback={
          <SmartInput
            placeholder="Search a player…"
            rows={rows}
            hint={(raw) => (raw.trim() && rows(raw).length === 0 ? `No player matches "${raw.trim()}".` : null)}
          />
        }
      >
        {(one) => (
          <div class="flex items-center gap-2 px-3 py-2 rounded-lg bg-bg-tertiary/60 border border-white/10">
            <span class="w-2.5 h-2.5 rounded-full shrink-0" style={{ 'background-color': props.color }} />
            <div class="min-w-0 flex-1">
              <div class="text-sm text-text-primary truncate">{c.nameOf(one().p)}</div>
              <div class="text-[11px] text-text-muted truncate">{sub(one().p)}</div>
            </div>
            <button class="text-text-muted hover:text-text-primary p-1 -mr-1" title="Clear" onClick={() => props.onChange(null)}>
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}
      </Show>
    </div>
  );
}
