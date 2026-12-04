// The World Cup's manual roster matches, kept in localStorage: OVERRIDES_KEY and two storage
// helpers. @tpg-kit/worldcup's matchPlayers takes the overrides as data; the page keeps them here.

import type { MatchOverrides } from '@tpg-kit/worldcup';

const OVERRIDES_KEY = 'tpg_wc_player_overrides';

export function loadOverrides(): MatchOverrides {
  try {
    const raw = localStorage.getItem(OVERRIDES_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {};
}

export function saveOverride(wcName: string, sourceId: string | null | undefined) {
  const overrides = loadOverrides();
  if (sourceId === undefined) {
    delete overrides[wcName];
  } else {
    overrides[wcName] = sourceId;
  }
  try {
    localStorage.setItem(OVERRIDES_KEY, JSON.stringify(overrides));
  } catch {}
}
