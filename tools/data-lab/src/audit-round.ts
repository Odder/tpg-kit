// AuditRound, audit.ts's round type. A module of its own so that rules.ts, which takes it, doesn't
// import audit.ts back: audit.ts imports rules.ts, and there are no cycles at any level, type-only
// imports included (docs/architecture.md). audit.ts re-exports it.
import type { Continent } from './continents';

export interface AuditRound {
  number: number;
  game: number;
  season: number;
  lat: number;
  lng: number;
  continent: Continent;
  country: string;
  /** Snapped in from just off the coast rather than a clean polygon hit. */
  coastal: boolean;
  endTs: number | null;
}
