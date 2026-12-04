// Shared types for the Community Library feature.
//
// Mirrored on the Worker side at apps/worker/src/types.ts. Keep the
// two in sync — bump `schema_version` if either side breaks compatibility.

/** How the user's display name was resolved at upload time. */
export type DisplayNameSource =
  // Metas stored while a now-retired name service was in use carry two more
  // values, which nothing writes or reads any more: they come through as strings.
  'discord_global' | 'discord_username' | 'anonymous' | (string & {});

/** Who can see a published CSV. */
export type Visibility = 'public' | 'private' | 'list';

/**
 * Metadata stored alongside each published CSV in R2 as
 * `csvs/{discord_id}.meta.json`. Returned verbatim by the list endpoint
 * (with `allowed_users` stripped for non-owners).
 */
export interface CommunityCsvMeta {
  schema_version: 1;
  discord_id: string;
  display_name: string;
  display_name_source: DisplayNameSource;
  /** Discord username (the @handle), stamped server-side. Lets a CSV be matched
   *  by username + display name + aliases. Absent on older metas. */
  username?: string;
  point_count: number;
  /** ISO 3166-1 alpha-2 codes, sorted, deduped. */
  countries: string[];
  country_count: number;
  /** Continent codes: AF, AN, AS, EU, NA, OC, SA. Sorted, deduped. */
  continents: string[];
  continent_count: number;
  last_updated_ms: number;
  /**
   * Who can see this CSV. Optional for backwards-compat with meta files
   * written before permissions existed — those are treated as 'public'.
   */
  visibility?: Visibility;
  /**
   * Discord IDs allowed to view when visibility === 'list'. Owner-only —
   * the Worker strips this from any response where the requester is not
   * the owner, so non-owners never see it.
   */
  allowed_users?: string[];
  /**
   * Optional Discord guild id this CSV is associated with — set by the owner to
   * tag which server it belongs to. Public (not stripped): the library floats +
   * badges CSVs whose server the viewer is in. Doesn't restrict visibility.
   */
  server?: string;
}

/** A community CSV as it appears in the library list. */
export type CommunityCsvListEntry = CommunityCsvMeta;

/** Authenticated user as the SPA represents them in the auth store. */
export interface CommunitySessionUser {
  discord_id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
}

/** What the SPA POSTs to the Worker on upload. */
export interface CommunityUploadPayload {
  /** The canonical CSV string. The Worker will re-canonicalize as the trust boundary. */
  csv: string;
  /** Client-computed stats. The Worker trusts these for display purposes. */
  point_count: number;
  countries: string[];
  continents: string[];
  /** Optional — defaults to 'public' on the Worker side. */
  visibility?: Visibility;
  /** Required when visibility === 'list', otherwise ignored. */
  allowed_users?: string[];
}

/** Body for PATCH /csvs/me — partial meta update for visibility/allow-list. */
export interface CommunityMetaPatchPayload {
  visibility?: Visibility;
  allowed_users?: string[];
  /** Guild id to tag this CSV with; null or '' clears the tag. */
  server?: string | null;
}
