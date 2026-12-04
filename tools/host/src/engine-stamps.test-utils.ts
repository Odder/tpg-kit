// The engine a round names (D50), which the goldens leave out: a round the host
// locks (and the round in play it publishes) names the engine that scored it, `HostRound.scoredBy`, and a
// board it bakes carries that as the round's `engine`. The cases take both off what they write, wherever
// it shows (a stored context, a board's snapshot, a context's YAML and the hash of it a backup keeps), and
// keep them aside in `stamps`, each with its round and whether that round was locked, and a locked round
// that names none as a stamp missing: each golden test checks they're all this engine, on locked rounds
// (or a board's live one), so a stamp on the wrong round or none at all shows. With them taken off, a
// golden doesn't change with the engine's version.
import { createHash } from 'node:crypto';
import { contextFromYaml } from '@tpg-kit/scoring';

/** Where a stamp was taken off: a stored context, a board's snapshot, a YAML (a download) or a backup's manifest. */
export type StampedIn = 'record' | 'snapshot' | 'yaml' | 'manifest';

/** A round as a case wrote it: the engine it names (undefined: a locked round that names none), where, which, and locked or not. */
export interface Stamp {
  in: StampedIn;
  /** The round's id (a board's snapshot: its index). */
  round: string | number;
  /** Locked as it was written (a board's snapshot: not its live round). */
  locked: boolean;
  engine: unknown;
}

/** Every stamp the cases took off, in order, and every locked round they wrote without one. */
export const stamps: Stamp[] = [];

/** Forget the stamps (a fresh play). */
export function clearStamps(): void {
  stamps.length = 0;
  aliases.clear();
}

type Loose = Record<string, unknown>;
const isObject = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);

/** Take the stamps off a context's rounds, in place: `config.rounds[i].scoredBy`. */
export function unstampConfig(config: unknown, where: StampedIn = 'record'): void {
  if (!isObject(config) || !Array.isArray(config.rounds)) return;
  for (const round of config.rounds) {
    if (!isObject(round)) continue;
    const locked = round.status === 'locked';
    if (!('scoredBy' in round)) {
      if (locked) stamps.push({ in: where, round: round.id as string, locked, engine: undefined });
      continue;
    }
    stamps.push({ in: where, round: round.id as string, locked, engine: round.scoredBy });
    delete round.scoredBy;
  }
}

/** The same, on a stored record (one context's: `{ config: … }`), in place. */
export function unstampRecord(record: unknown): void {
  if (isObject(record)) unstampConfig(record.config);
}

/**
 * Take the engine off each round of a board's snapshot (parsed from JSON), in place. `baked`: the host baked
 * it (it names the engine that baked it, D48), so a round without one is a stamp missing; a board the world
 * was seeded with names none.
 */
export function unstampSnapshot(snapshot: unknown, baked = false): void {
  if (!isObject(snapshot) || !Array.isArray(snapshot.rounds)) return;
  for (const round of snapshot.rounds) {
    if (!isObject(round)) continue;
    const locked = round.live !== true;
    if (!('engine' in round)) {
      // Every round the host bakes with rows was scored: the ones locked, and the live one as the bake scored
      // it. A live round with none wasn't (a bot's, whose rows the live board reads from its feed).
      const scored = locked || (Array.isArray(round.rows) && round.rows.length > 0);
      if (baked && scored) stamps.push({ in: 'snapshot', round: round.index as number, locked, engine: undefined });
      continue;
    }
    stamps.push({ in: 'snapshot', round: round.index as number, locked, engine: round.engine });
    delete round.engine;
  }
}

// A round's stamp, as contextToYaml writes it: three lines under the round, the name and version JSON-quoted.
const YAML_STAMP = /\n( *)scoredBy:\n\1 {2}name: ("(?:[^"\\]|\\.)*")\n\1 {2}version: ("(?:[^"\\]|\\.)*")(?=\n)/g;

/** A context's YAML (contextToYaml's) without its rounds' stamps: which round each was on, read from the YAML itself. */
export function unstampYaml(yaml: string, where: StampedIn = 'yaml'): string {
  const rounds = contextFromYaml(yaml)?.rounds ?? [];
  const stamped = rounds.filter((r) => r.scoredBy);
  let at = 0;
  const out = yaml.replace(YAML_STAMP, (_all, _pad, name: string, version: string) => {
    const round = stamped[at++];
    stamps.push({ in: where, round: round?.id ?? '?', locked: round?.status === 'locked', engine: { name: JSON.parse(name), version: JSON.parse(version) } });
    return '';
  });
  if (at !== stamped.length) throw new Error(`engine-stamps: ${stamped.length} stamped rounds in a YAML, ${at} stamps taken off`);
  for (const r of rounds) if (r.status === 'locked' && !r.scoredBy) stamps.push({ in: where, round: r.id, locked: true, engine: undefined });
  return out;
}

const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** The hash a backup keeps of a stamped YAML, and the one the same YAML has without its stamps. */
const aliases = new Map<string, string>();

/**
 * A backup manifest (JSON: its `yaml` and `contentHash`, the YAML's sha256) without the stamps in its
 * YAML, its hash the YAML's without them. The hash is remembered, so `unaliasHashes` can put the same one
 * wherever else it shows (the scheduler's note of what it last uploaded).
 */
export function unstampManifest(json: string): string {
  let manifest: Loose;
  try {
    manifest = JSON.parse(json) as Loose;
  } catch {
    return json;
  }
  if (!isObject(manifest) || typeof manifest.yaml !== 'string') return json;
  const yaml = unstampYaml(manifest.yaml, 'manifest');
  if (yaml === manifest.yaml) return json;
  const hash = manifest.contentHash;
  const unstamped: Loose = { ...manifest, yaml };
  if (typeof hash === 'string' && hash === sha(manifest.yaml)) {
    unstamped.contentHash = sha(yaml);
    aliases.set(hash, sha(yaml));
  }
  return JSON.stringify(unstamped);
}

/** `text` with every hash of a stamped YAML that `unstampManifest` saw put back to the unstamped one's. */
export function unaliasHashes(text: string): string {
  let out = text;
  for (const [stamped, plain] of aliases) out = out.split(stamped).join(plain);
  return out;
}
