// The redacted alias map as the Worker's GET /aliases sends it: canonical names and in-game
// aliases, never a Discord id. The types are @tpg-kit/tracker's (its alias-index.ts), which also
// indexes the map.
// aliases.types.test.ts pins them.

export type { AliasMapPayload, RedactedAlias } from '@tpg-kit/tracker';
