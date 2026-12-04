// Live data fetch + parse for the 2026 TPG World Cup.
// The organiser's dashboard is a static page that
// reads one CSV from the same repo; we fetch that CSV directly (GitHub Pages
// sends `Access-Control-Allow-Origin: *`, so no proxy is needed).

import type { WCData, WCMatch, WCPlayer, WCRound } from './types';

export const KNOCKOUT_ROUNDS: WCRound[] = ['R32', 'R16', 'QF', 'SF', 'F'];

export function isKnockoutRound(round: string): round is WCRound {
  return (KNOCKOUT_ROUNDS as string[]).includes(round);
}

/** Matches kick off at 18:00 Copenhagen time and run for up to 24 hours. */
const MATCH_START_HOUR = 18;
const MATCH_TIMEZONE = 'Europe/Copenhagen';

/**
 * The exact instant a match starts, in epoch ms, from its "M/D/YYYY" date —
 * 18:00 Copenhagen wall-clock, with CET/CEST handled automatically. Returns
 * null if the date can't be read. Used so relative dates ("in 5 hours") and
 * "is it live?" checks line up with the real Copenhagen schedule.
 */
export function matchStartMs(date: string): number | null {
  const m = date.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const [, mm, dd, yyyy] = m;
  // Treat 18:00 as if it were UTC, then correct by Copenhagen's offset at that
  // instant. The offset never flips at 18:00, so this is DST-safe.
  const naive = Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), MATCH_START_HOUR);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: MATCH_TIMEZONE,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(naive));
  const part = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asSeen = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour') % 24, part('minute'), part('second'));
  return naive - (asSeen - naive);
}

/** Minimal CSV line splitter with double-quote support. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function parseScore(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const v = parseFloat(trimmed);
  return Number.isFinite(v) ? v : null;
}

/** Parse the raw schedule/results CSV into structured tournament data. */
export function parseWorldCupCsv(csvText: string, fetchedAt: number): WCData {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) {
    throw new Error('World Cup CSV is empty');
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.trim().replace(/^﻿/, ''));
  const col = (name: string) => headers.indexOf(name);
  const iDate = col('Date');
  const iRound = col('Round');
  const iGroup = col('Group');
  const iP1 = col('Player 1');
  const iP2 = col('Player 2');
  const iS1 = col('Player 1 Score');
  const iS2 = col('Player 2 Score');
  if (iRound < 0 || iP1 < 0 || iP2 < 0) {
    throw new Error('World Cup CSV has an unexpected header row');
  }

  const matches: WCMatch[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const round = (cells[iRound] ?? '').trim();
    const p1 = (cells[iP1] ?? '').trim();
    const p2 = (cells[iP2] ?? '').trim();
    if (!p1 || !p2) continue;
    if (round !== 'Group' && !isKnockoutRound(round)) continue;

    matches.push({
      date: (cells[iDate] ?? '').trim(),
      round: round as WCRound,
      group: round === 'Group' ? (cells[iGroup] ?? '').trim() || null : null,
      p1,
      p2,
      s1: parseScore(cells[iS1]),
      s2: parseScore(cells[iS2]),
    });
  }

  // Roster is derived from group-stage fixtures, in first-seen order.
  const groups = new Map<string, string[]>();
  const players: WCPlayer[] = [];
  const seen = new Set<string>();
  for (const m of matches) {
    if (m.round !== 'Group' || !m.group) continue;
    let members = groups.get(m.group);
    if (!members) {
      members = [];
      groups.set(m.group, members);
    }
    for (const name of [m.p1, m.p2]) {
      if (seen.has(name)) continue;
      seen.add(name);
      members.push(name);
      players.push({ name, group: m.group });
    }
  }

  const groupMatches = matches.filter((m) => m.round === 'Group');
  const knockoutMatches = matches.filter((m) => m.round !== 'Group');
  const isPlayed = (m: WCMatch) => m.s1 !== null && m.s2 !== null;

  return {
    matches,
    players,
    groups,
    fetchedAt,
    playedGroupMatches: groupMatches.filter(isPlayed).length,
    totalGroupMatches: groupMatches.length,
    playedKnockoutMatches: knockoutMatches.filter(isPlayed).length,
    scheduledKnockoutMatches: knockoutMatches.length,
  };
}
