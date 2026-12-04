// Hard limits enforced server-side. The SPA enforces the same limits in
// src/lib/community/validate-csv.ts for UX, but the Worker is the actual
// trust boundary — the client could lie about its row count or skip
// validation entirely.

export const MAX_BYTES = 1_048_576; // 1 MiB after canonicalization
export const MAX_ROWS = 20_000;

// Minimum interval between uploads from the same user. Pairs with the SPA's
// 3s debounce on the live-link sync — a normal stream of edits will never
// hit this, but a buggy or malicious client gets bounced with 429.
export const MIN_UPLOAD_INTERVAL_MS = 5_000;

// Maximum number of Discord users that can be on a single CSV's allow list.
// Generous for friend-group sharing, low enough to keep meta files compact.
// The allow-list rule is the client's too, so it's shared (@tpg-kit/import, D72).
export { MAX_ALLOWED_USERS } from '@tpg-kit/import/allow-list';
