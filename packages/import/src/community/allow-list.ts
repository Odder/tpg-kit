// The allow-list rule (D72): who may be on a community CSV's or a board's allow list.
// One rule, so the Worker, which enforces it (apps/worker lib/validate-permissions.ts
// and lib/limits.ts), and the client, which checks it before sending, never disagree.
// The Worker imports the two values below in those two files; the client checks a list
// against them before it sends one.

/** A Discord user id: a snowflake, 17-20 ASCII digits, so a name or stray text is never taken for one. */
export const DISCORD_ID_RE = /^\d{17,20}$/;

/** The most Discord users one allow list holds: generous for a group of friends, small enough to keep metas compact. */
export const MAX_ALLOWED_USERS = 50;
