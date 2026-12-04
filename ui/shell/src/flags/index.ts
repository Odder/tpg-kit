// @tpg-kit/shell/flags: the site's feature flags (D47).
//
// A flag is for working code that stays in the tree because we want it back later. It is
// deliberately NOT the tool for a user preference (the settings), a dev-only power tool
// (`isLocalhost()` from @tpg-kit/shell/env) or a per-competition choice (the host context).
//
// Flags are declared in manifests (`flags`), each with its shipped value and a handover note;
// the shell declares `analysisLinks`. The registry and the parsing are framework-free
// (./registry.ts); this entry is the reactive part. Any flag can be flipped for one browser through
// the URL (`?flags=a,-b`, remembered under localStorage `tpg_flags`; `?flags=` clears them).
//
// Gate at the smallest honest choke point (the derived value the feature hangs off, plus the UI that
// shows it) rather than sprinkling checks through every call site.

import * as state from './state';

export { FLAGS, flagSnapshot, parseFlagOverrides } from './state';
export type { Overrides } from './registry';

/**
 * Every flag name, for the types (D47: declaration merging). The shell declares its own here; a tool
 * that declares flags in its manifest adds their names too:
 *
 *   declare module '@tpg-kit/shell/flags' {
 *     interface FlagRegistry { fairDraw: true; botHook: true }
 *   }
 *
 * The value type doesn't matter; the key is the name. Only flags a manifest declares are ever on: a
 * name added here without a declaration reads off.
 */
export interface FlagRegistry {
  analysisLinks: true;
}

/** A flag's name: a key of FlagRegistry. */
export type FlagName = Extract<keyof FlagRegistry, string>;

/** Is this feature on? Reactive — safe to read inside components and memos. */
export const flagEnabled: (name: FlagName) => boolean = state.flagEnabled;

/** Flip a flag for this browser; `null` restores the shipped default. */
export const setFlagOverride: (name: FlagName, on: boolean | null) => void = state.setFlagOverride;
