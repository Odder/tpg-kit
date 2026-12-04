// Parser + light validator for the TPG Game-State Standard.
//
// Accepts YAML or JSON (JSON is valid YAML, so one path handles both), and a
// stream of multiple documents separated by `---`. Validation mirrors the spec:
// required fields, target shapes, coordinate ranges, and the two referential
// rules that JSON Schema can't express (submission.by, photo.by). We stay
// tolerant — referential/range problems become warnings and still render.
import { parseAllDocuments } from 'yaml';
import type { Coordinate } from '@tpg-kit/base';
import type { ParseResult, StdGame, StdParticipant, StdPhoto, StdRound, StdSubmission, StdTarget } from './types';

interface Ctx {
  errors: string[];
  warnings: string[];
}

function asObject(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function coord(v: unknown, where: string, ctx: Ctx): Coordinate | null {
  const o = asObject(v);
  if (!o) {
    ctx.warnings.push(`${where}: expected a { lat, lon } object`);
    return null;
  }
  const lat = Number(o.lat);
  const lon = Number(o.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    ctx.warnings.push(`${where}: lat/lon must be numbers`);
    return null;
  }
  if (lat < -90 || lat > 90) ctx.warnings.push(`${where}: lat ${lat} is out of range [-90, 90]`);
  if (lon < -180 || lon > 180) ctx.warnings.push(`${where}: lon ${lon} is out of range [-180, 180]`);
  // Standard `lon` → app `lng`.
  return { lat, lng: lon };
}

function coordList(v: unknown, where: string, ctx: Ctx): Coordinate[] {
  return asArray(v)
    .map((c, i) => coord(c, `${where}[${i}]`, ctx))
    .filter((c): c is Coordinate => c !== null);
}

function buildTarget(v: unknown, where: string, ctx: Ctx): StdTarget | null {
  const o = asObject(v);
  if (!o) {
    ctx.warnings.push(`${where}: target is not an object`);
    return null;
  }
  switch (o.type) {
    case 'point': {
      const at = coord(o.at, `${where}.at`, ctx);
      return at ? { type: 'point', at } : null;
    }
    case 'line': {
      const path = coordList(o.path, `${where}.path`, ctx);
      if (path.length < 2) {
        ctx.warnings.push(`${where}: line needs ≥ 2 points`);
        return null;
      }
      return { type: 'line', path };
    }
    case 'area': {
      const area = coordList(o.area, `${where}.area`, ctx);
      if (area.length < 3) {
        ctx.warnings.push(`${where}: area needs ≥ 3 points`);
        return null;
      }
      return { type: 'area', area };
    }
    default:
      ctx.warnings.push(`${where}: unknown target type "${String(o.type)}"`);
      return null;
  }
}

function buildPhoto(v: unknown, where: string, ctx: Ctx): StdPhoto | null {
  const o = asObject(v);
  if (!o) {
    ctx.warnings.push(`${where}: photo is not an object`);
    return null;
  }
  const at = coord(o.at, `${where}.at`, ctx);
  if (!at) return null;
  return {
    url: asString(o.url) ?? '',
    at,
    by: asString(o.by),
    ext: asObject(o.ext) ?? undefined,
  };
}

function buildSubmission(v: unknown, where: string, ctx: Ctx): StdSubmission | null {
  const o = asObject(v);
  if (!o) {
    ctx.warnings.push(`${where}: submission is not an object`);
    return null;
  }
  const by = asString(o.by);
  if (!by) {
    ctx.warnings.push(`${where}: submission is missing "by"`);
    return null;
  }
  const photos = asArray(o.photos)
    .map((p, i) => buildPhoto(p, `${where}.photos[${i}]`, ctx))
    .filter((p): p is StdPhoto => p !== null);
  return {
    by,
    photos,
    aggregate: asString(o.aggregate),
    score: typeof o.score === 'number' ? o.score : undefined,
    ext: asObject(o.ext) ?? undefined,
  };
}

function buildRound(v: unknown, where: string, ctx: Ctx): StdRound | null {
  const o = asObject(v);
  if (!o) {
    ctx.warnings.push(`${where}: round is not an object`);
    return null;
  }
  const id = asString(o.id) ?? '';
  return {
    id,
    title: asString(o.title) ?? id ?? 'Round',
    startsAt: o.startsAt === null ? null : asString(o.startsAt),
    endsAt: o.endsAt === null ? null : asString(o.endsAt),
    targets: asArray(o.targets)
      .map((t, i) => buildTarget(t, `${where}.targets[${i}]`, ctx))
      .filter((t): t is StdTarget => t !== null),
    submissions: asArray(o.submissions)
      .map((s, i) => buildSubmission(s, `${where}.submissions[${i}]`, ctx))
      .filter((s): s is StdSubmission => s !== null),
    ext: asObject(o.ext) ?? undefined,
  };
}

function buildParticipant(v: unknown, where: string, ctx: Ctx): StdParticipant | null {
  const o = asObject(v);
  if (!o) {
    ctx.warnings.push(`${where}: participant is not an object`);
    return null;
  }
  const id = asString(o.id);
  if (!id) {
    ctx.warnings.push(`${where}: participant is missing "id"`);
    return null;
  }
  const members = Array.isArray(o.members) ? o.members.map((m) => String(m)) : undefined;
  return { id, name: asString(o.name) ?? id, members, ext: asObject(o.ext) ?? undefined };
}

function buildGame(raw: unknown, index: number, ctx: Ctx): StdGame | null {
  const o = asObject(raw);
  if (!o) {
    ctx.errors.push(`Document ${index + 1} is not a YAML/JSON mapping.`);
    return null;
  }

  const participants = asArray(o.participants)
    .map((p, i) => buildParticipant(p, `participants[${i}]`, ctx))
    .filter((p): p is StdParticipant => p !== null);
  const participantIds = new Set(participants.map((p) => p.id));

  const rounds = asArray(o.rounds)
    .map((r, i) => buildRound(r, `rounds[${i}]`, ctx))
    .filter((r): r is StdRound => r !== null);

  // Referential checks the schema can't express.
  for (const round of rounds) {
    for (const sub of round.submissions) {
      if (!participantIds.has(sub.by)) {
        ctx.warnings.push(`Round "${round.title}": submission "by: ${sub.by}" has no matching participant.`);
      }
      const memberIds = new Set(participants.find((p) => p.id === sub.by)?.members ?? []);
      if (memberIds.size > 0) {
        for (const photo of sub.photos) {
          if (photo.by && !memberIds.has(photo.by)) {
            ctx.warnings.push(`Round "${round.title}": photo "by: ${photo.by}" is not a member of "${sub.by}".`);
          }
        }
      }
    }
  }

  const id = asString(o.id) ?? `game_${index + 1}`;
  return {
    tpgVersion: asString(o.tpgVersion) ?? '?',
    id,
    title: asString(o.title) ?? id,
    mode: asString(o.mode) ?? 'unknown',
    season: typeof o.season === 'number' ? o.season : undefined,
    subSeason: asString(o.subSeason),
    createdAt: asString(o.createdAt),
    startsAt: o.startsAt === null ? null : asString(o.startsAt),
    endsAt: o.endsAt === null ? null : asString(o.endsAt),
    participants,
    rounds,
    ext: asObject(o.ext) ?? undefined,
  };
}

/**
 * Parse one or more game-state documents from pasted text. Never throws —
 * problems surface in `errors` (fatal) and `warnings` (non-fatal).
 */
export function parseGameDocuments(text: string): ParseResult {
  const ctx: Ctx = { errors: [], warnings: [] };
  const trimmed = text.trim();
  if (!trimmed) return { games: [], errors: [], warnings: [] };

  let docs;
  try {
    docs = parseAllDocuments(trimmed, { prettyErrors: true });
  } catch (e) {
    return { games: [], errors: [`Could not parse the document: ${(e as Error).message}`], warnings: [] };
  }

  const games: StdGame[] = [];
  docs.forEach((doc, i) => {
    for (const err of doc.errors) {
      ctx.errors.push(`Document ${i + 1}: ${err.message}`);
    }
    if (doc.errors.length > 0) return;
    const game = buildGame(doc.toJS(), i, ctx);
    if (game) games.push(game);
  });

  if (games.length === 0 && ctx.errors.length === 0) {
    ctx.errors.push('No game documents found. Paste a YAML or JSON game-state file.');
  }

  return { games, errors: ctx.errors, warnings: ctx.warnings };
}
