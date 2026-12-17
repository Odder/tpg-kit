// Export the imported player index to portable formats: a ZIP of CSVs (one row
// per submission, opens in Excel/Sheets) or a single GeoJSON FeatureCollection
// (drops into mapping tools). Pure logic + browser APIs (Blob, TextEncoder) —
// no app/framework imports, so it stays inside the isolated tracker package.

import type { AliasMap, ImportMeta, PlayerIndex } from './types';

// ── CSV ──

/** Quote a CSV field if it contains a comma, quote, or newline (RFC-4180). */
function csvField(value: string | number): string {
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(header: string[], rows: (string | number)[][]): string {
  const lines = [header.join(',')];
  for (const row of rows) lines.push(row.map(csvField).join(','));
  return lines.join('\r\n') + '\r\n';
}

/** One row per submission: who guessed where, in which game/season/round/server. */
export function guessesCsv(index: PlayerIndex): string {
  const { games, servers, users } = index;
  const rows: (string | number)[][] = [];
  for (const u of users) {
    for (const [lat, lng, uses] of u.p) {
      for (const [gameIdx, season, round, serverIdx] of uses) {
        rows.push([u.d, lat, lng, games[gameIdx] ?? '', season, round, servers[serverIdx] ?? '']);
      }
    }
  }
  return toCsv(['username', 'lat', 'lng', 'game', 'season', 'round', 'discord_server'], rows);
}

/** One row per round's correct answer location. */
export function answersCsv(index: PlayerIndex): string {
  const { games, answers } = index;
  const rows: (string | number)[][] = [];
  for (const [gameIdx, season, round, lat, lng] of answers ?? []) {
    rows.push([games[gameIdx] ?? '', season, round, lat, lng]);
  }
  return toCsv(['game', 'season', 'round', 'lat', 'lng'], rows);
}

/** Curated alias groups: canonical handle + each alias that folds into it. */
export function aliasesCsv(aliases: AliasMap): string {
  const rows: (string | number)[][] = [];
  for (const [canonical, list] of Object.entries(aliases)) {
    for (const alias of list) rows.push([canonical, alias]);
  }
  return toCsv(['canonical', 'alias'], rows);
}

// ── GeoJSON ──

/**
 * Every submission and answer as a Point feature. Coordinates are [lng, lat]
 * per the GeoJSON spec. Guess features mirror guesses.csv row-for-row.
 */
export function toGeoJson(index: PlayerIndex): string {
  const { games, servers, users, answers } = index;
  const features: unknown[] = [];

  for (const u of users) {
    for (const [lat, lng, uses] of u.p) {
      for (const [gameIdx, season, round, serverIdx] of uses) {
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lng, lat] },
          properties: {
            type: 'guess',
            username: u.d,
            game: games[gameIdx] ?? '',
            season,
            round,
            discord_server: servers[serverIdx] ?? '',
          },
        });
      }
    }
  }

  for (const [gameIdx, season, round, lat, lng] of answers ?? []) {
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lng, lat] },
      properties: { type: 'answer', game: games[gameIdx] ?? '', season, round },
    });
  }

  return JSON.stringify({ type: 'FeatureCollection', features });
}

// ── ZIP (store, no compression) ──
//
// A minimal store-only ZIP writer — enough to bundle a handful of text files
// without pulling in a dependency. No compression: the archive is the sum of
// its members plus small headers.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let crc = ~0;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
  crc: number;
  offset: number;
}

/** Build a store-only .zip Blob from named files (UTF-8 text or raw bytes). */
export function makeZip(files: { name: string; content: string | Uint8Array }[]): Blob {
  const enc = new TextEncoder();
  const entries: ZipEntry[] = [];
  const parts: Uint8Array[] = [];
  let offset = 0;

  for (const f of files) {
    const data = typeof f.content === 'string' ? enc.encode(f.content) : f.content;
    const nameBytes = enc.encode(f.name);
    const crc = crc32(data);

    // Local file header.
    const header = new Uint8Array(30 + nameBytes.length);
    const hv = new DataView(header.buffer);
    hv.setUint32(0, 0x04034b50, true);
    hv.setUint16(4, 20, true); // version needed
    hv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    hv.setUint16(8, 0, true); // method: store
    hv.setUint16(10, 0, true); // mod time
    hv.setUint16(12, 0, true); // mod date
    hv.setUint32(14, crc, true);
    hv.setUint32(18, data.length, true); // compressed size
    hv.setUint32(22, data.length, true); // uncompressed size
    hv.setUint16(26, nameBytes.length, true);
    hv.setUint16(28, 0, true); // extra length
    header.set(nameBytes, 30);

    entries.push({ name: f.name, data, crc, offset });
    parts.push(header, data);
    offset += header.length + data.length;
  }

  // Central directory.
  const central: Uint8Array[] = [];
  let centralSize = 0;
  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const rec = new Uint8Array(46 + nameBytes.length);
    const rv = new DataView(rec.buffer);
    rv.setUint32(0, 0x02014b50, true);
    rv.setUint16(4, 20, true); // version made by
    rv.setUint16(6, 20, true); // version needed
    rv.setUint16(8, 0x0800, true); // UTF-8 flag
    rv.setUint16(10, 0, true); // method: store
    rv.setUint16(12, 0, true); // mod time
    rv.setUint16(14, 0, true); // mod date
    rv.setUint32(16, e.crc, true);
    rv.setUint32(20, e.data.length, true);
    rv.setUint32(24, e.data.length, true);
    rv.setUint16(28, nameBytes.length, true);
    rv.setUint16(30, 0, true); // extra
    rv.setUint16(32, 0, true); // comment
    rv.setUint16(34, 0, true); // disk number
    rv.setUint16(36, 0, true); // internal attrs
    rv.setUint32(38, 0, true); // external attrs
    rv.setUint32(42, e.offset, true); // local header offset
    rec.set(nameBytes, 46);
    central.push(rec);
    centralSize += rec.length;
  }

  // End of central directory.
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true); // entries on this disk
  ev.setUint16(10, entries.length, true); // total entries
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true); // central directory offset
  ev.setUint16(20, 0, true); // comment length

  return new Blob([...parts, ...central, eocd] as BlobPart[], { type: 'application/zip' });
}

// ── Top-level export builders ──

/** Bundle the whole dataset as a ZIP of CSVs plus a meta.json manifest. */
export function exportZip(index: PlayerIndex, aliases: AliasMap, meta: ImportMeta | null): Blob {
  const files = [
    { name: 'guesses.csv', content: guessesCsv(index) },
    { name: 'answers.csv', content: answersCsv(index) },
    { name: 'aliases.csv', content: aliasesCsv(aliases) },
    { name: 'meta.json', content: JSON.stringify(meta, null, 2) },
  ];
  return makeZip(files);
}

/** The whole dataset as a single GeoJSON FeatureCollection Blob. */
export function exportGeoJson(index: PlayerIndex): Blob {
  return new Blob([toGeoJson(index)], { type: 'application/geo+json' });
}

// ── TPG Game-State Standard export ──
//
// Reconstruct one standard document per (game, season) from the merged index.
// The import splits teams into individual players, so participants here are solo
// players (one photo per guess). The tracker only stores guess coordinates, so
// photo.url is synthesized as a Google Maps link to the guessed spot. YAML is
// hand-emitted to keep this package dependency-free.

const STD_VERSION = '0.2.0';

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;
const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'game';
const yamlStr = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const coordFlow = (lat: number, lng: number): string => `{ lat: ${round6(lat)}, lon: ${round6(lng)} }`;
const mapsUrl = (lat: number, lng: number): string => `https://www.google.com/maps?q=${round6(lat)},${round6(lng)}`;

interface StdDocSummary {
  file: string;
  game: string;
  season: string;
  rounds: number;
  participants: number;
  submissions: number;
}

export interface GameStateDoc {
  /** Filename (within the games/ folder of the zip). */
  name: string;
  yaml: string;
  summary: StdDocSummary;
}

interface RoundAgg {
  target?: { lat: number; lng: number };
  subs: Map<string, { name: string; pts: { lat: number; lng: number }[]; rank?: string }>;
}
interface GroupAgg {
  gameIdx: number;
  season: string;
  rounds: Map<string, RoundAgg>;
}

/** Build one TPG-standard YAML document per (game, season) from the index. */
export function buildGameStateDocs(index: PlayerIndex, createdAt: string): GameStateDoc[] {
  const { games, users, answers } = index;
  const groups = new Map<string, GroupAgg>();
  const groupKey = (g: number, s: string) => `${g} ${s}`;
  const getGroup = (g: number, s: string): GroupAgg => {
    const k = groupKey(g, s);
    let grp = groups.get(k);
    if (!grp) {
      grp = { gameIdx: g, season: s, rounds: new Map() };
      groups.set(k, grp);
    }
    return grp;
  };
  const getRound = (grp: GroupAgg, round: string): RoundAgg => {
    let r = grp.rounds.get(round);
    if (!r) {
      r = { subs: new Map() };
      grp.rounds.set(round, r);
    }
    return r;
  };

  // Submissions: one per (user, round); a user with several points in a round
  // keeps them all as separate photos. Rank (use[4]) rides along when known.
  for (const u of users) {
    for (const [lat, lng, uses] of u.p) {
      for (const use of uses) {
        const [gameIdx, season, round] = use;
        const rank = use[4];
        const r = getRound(getGroup(gameIdx, String(season)), String(round));
        let sub = r.subs.get(u.h);
        if (!sub) {
          sub = { name: u.d, pts: [] };
          r.subs.set(u.h, sub);
        }
        sub.pts.push({ lat, lng });
        if (rank && !sub.rank) sub.rank = rank;
      }
    }
  }
  // Targets: the recorded answer per round.
  for (const [gameIdx, season, round, lat, lng] of answers ?? []) {
    getRound(getGroup(gameIdx, String(season)), String(round)).target = { lat, lng };
  }

  const sortRounds = (keys: string[]): string[] =>
    [...keys].sort((a, b) => {
      const na = Number(a),
        nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a.localeCompare(b);
    });

  const docs: GameStateDoc[] = [];
  const usedNames = new Set<string>();

  for (const grp of groups.values()) {
    const gameName = games[grp.gameIdx] ?? `game ${grp.gameIdx}`;
    const participants = new Map<string, string>(); // handle -> display name
    let submissionCount = 0;
    let hasTarget = false;
    for (const r of grp.rounds.values()) {
      if (r.target) hasTarget = true;
      for (const [h, sub] of r.subs) {
        participants.set(h, sub.name);
        submissionCount++;
      }
    }
    if (participants.size === 0 && !hasTarget) continue;

    const seasonNum = /^\d+$/.test(grp.season) ? Number(grp.season) : null;
    const mode = /gauntlet/i.test(gameName) ? 'gauntlet' : 'standard';

    const L: string[] = [];
    L.push('# TPG Game-State Standard — exported from the TPG Tools tracker dataset.');
    L.push('# Participants are solo players (import splits teams into individuals);');
    L.push('# photo.url is a Google Maps link to the guess (coords, not the photo).');
    L.push('# Where known, each submission carries its finishing place as ext.rank.');
    L.push('');
    L.push(`tpgVersion: ${yamlStr(STD_VERSION)}`);
    L.push(`id: ${yamlStr(`${slug(gameName)}_s${grp.season || '0'}`)}`);
    L.push(`title: ${yamlStr(seasonNum != null ? `${gameName} — Season ${grp.season}` : gameName)}`);
    L.push(`mode: ${mode}`);
    if (seasonNum != null) L.push(`season: ${seasonNum}`);
    else if (grp.season) L.push(`subSeason: ${yamlStr(grp.season)}`);
    L.push(`createdAt: ${yamlStr(createdAt)}`);
    L.push('startsAt: null');
    L.push('endsAt: null');
    L.push('');
    L.push('participants:');
    for (const [h, name] of participants) {
      L.push(`  - id: ${yamlStr(h)}`);
      L.push(`    name: ${yamlStr(name)}`);
    }
    L.push('');
    L.push('rounds:');
    for (const roundKey of sortRounds([...grp.rounds.keys()])) {
      const r = grp.rounds.get(roundKey)!;
      L.push(`  - id: ${yamlStr(`r${roundKey || '0'}`)}`);
      L.push(`    title: ${yamlStr(roundKey ? `Round ${roundKey}` : 'Round')}`);
      if (r.target) {
        L.push('    targets:');
        L.push('      - type: point');
        L.push(`        at: ${coordFlow(r.target.lat, r.target.lng)}`);
      } else {
        L.push('    targets: []');
      }
      if (r.subs.size > 0) {
        L.push('    submissions:');
        for (const [h, sub] of r.subs) {
          L.push(`      - by: ${yamlStr(h)}`);
          L.push('        photos:');
          for (const pt of sub.pts) {
            L.push(`          - url: ${yamlStr(mapsUrl(pt.lat, pt.lng))}`);
            L.push(`            at: ${coordFlow(pt.lat, pt.lng)}`);
          }
          // Rank isn't modelled by the standard, so it lives under `ext`.
          if (sub.rank) {
            L.push('        ext:');
            L.push(`          rank: ${/^\d+$/.test(sub.rank) ? sub.rank : yamlStr(sub.rank)}`);
          }
        }
      } else {
        L.push('    submissions: []');
      }
    }
    L.push('');
    L.push('ext:');
    L.push('  source: "tpg-tracker-export"');
    L.push(`  game: ${yamlStr(gameName)}`);

    const base = `${slug(gameName)}-s${slug(grp.season) || '0'}`;
    let name = `${base}.yml`;
    for (let i = 2; usedNames.has(name); i++) name = `${base}-${i}.yml`;
    usedNames.add(name);

    docs.push({
      name,
      yaml: L.join('\n') + '\n',
      summary: { file: name, game: gameName, season: grp.season, rounds: grp.rounds.size, participants: participants.size, submissions: submissionCount },
    });
  }

  docs.sort((a, b) => a.summary.game.localeCompare(b.summary.game) || a.summary.season.localeCompare(b.summary.season));
  return docs;
}

function gameStateReadme(docs: GameStateDoc[]): string {
  const totalSubs = docs.reduce((s, d) => s + d.summary.submissions, 0);
  return [
    'TPG Game-State Standard export',
    '',
    `One YAML document per game + season, under games/, following the TPG Game-State`,
    `Standard (tpgVersion ${STD_VERSION}). ${docs.length} documents, ${totalSubs.toLocaleString('en-US')} submissions total.`,
    '',
    'Notes:',
    '- Participants are solo players: the tracker import splits teams into individuals,',
    '  so team / midpoint grouping is not preserved here.',
    '- photo.url is a Google Maps link to the guess coordinate — the tracker stores',
    '  coordinates, not the original submitted photos.',
    '- Each submission carries its finishing place as ext.rank where the source',
    '  recorded it (official API place, a numeric name prefix, or list order).',
    '- Rounds without a recorded answer have an empty targets list.',
    '',
    'Files:',
    ...docs.map((d) => `  games/${d.name}  —  ${d.summary.game} S${d.summary.season} · ${d.summary.rounds} rounds · ${d.summary.participants} players`),
    '',
  ].join('\n');
}

/** The whole dataset as a ZIP of TPG-standard documents (one per game+season). */
export function exportGameStateZip(index: PlayerIndex, createdAt: string): Blob {
  const docs = buildGameStateDocs(index, createdAt);
  const manifest = {
    standard: 'TPG Game-State Standard',
    tpgVersion: STD_VERSION,
    generatedAt: createdAt,
    documentCount: docs.length,
    documents: docs.map((d) => d.summary),
  };
  const files = [
    { name: 'README.txt', content: gameStateReadme(docs) },
    { name: 'manifest.json', content: JSON.stringify(manifest, null, 2) },
    ...docs.map((d) => ({ name: `games/${d.name}`, content: d.yaml })),
  ];
  return makeZip(files);
}
