import { fuzzySearchUsers } from './player-search';
import type { Point } from '@tpg-kit/geo';
import type { User } from './user';

/** Where players come from: the app's player list and each player's points (the shell's `sources` service). */
export interface PlayerSource {
  fetchUserList(): Promise<User[]>;
  fetchUserPoints(id: string): Promise<Point[]>;
}

// ============================================================================
// Single Player Types & Functions (for Closest>Multi)
// ============================================================================

export interface ExcelPlayerRow {
  playerName: string;
}

export interface MatchedPlayerRow {
  playerName: string;
  playerUser: User | null;
}

export interface LoadedPlayer {
  playerName: string;
  user: User;
  points: Point[];
}

/**
 * Parse Excel/text input where each line contains a single player name
 * Format: one username per line
 */
export function parseExcelPlayers(text: string): ExcelPlayerRow[] {
  const lines = text.trim().split('\n');
  const players: ExcelPlayerRow[] = [];

  for (const line of lines) {
    const playerName = line.trim();
    if (playerName) {
      players.push({ playerName });
    }
  }

  return players;
}

/**
 * Match player rows to users using fuzzy search
 */
export async function matchPlayersToUsers(playerRows: ExcelPlayerRow[], source: PlayerSource): Promise<MatchedPlayerRow[]> {
  const users = await source.fetchUserList();

  return playerRows.map((row) => {
    const matches = fuzzySearchUsers(row.playerName, users, 1);

    return {
      playerName: row.playerName,
      playerUser: matches.length > 0 ? matches[0] : null,
    };
  });
}

/**
 * Check if a matched player row is valid
 */
export function isValidPlayerMatch(row: MatchedPlayerRow): boolean {
  return row.playerUser !== null;
}

/**
 * Load full data for matched players
 */
export async function loadMatchedPlayers(matches: MatchedPlayerRow[], source: PlayerSource): Promise<LoadedPlayer[]> {
  const results: LoadedPlayer[] = [];

  for (const match of matches) {
    if (!match.playerUser) continue;

    try {
      const points = await source.fetchUserPoints(match.playerUser.discord_id);

      results.push({
        playerName: match.playerName,
        user: match.playerUser,
        points,
      });
    } catch (e) {
      console.warn(`Failed to load player ${match.playerName}:`, e);
    }
  }

  return results;
}

// ============================================================================
// Team Types & Functions (for Midpoint>Multi)
// ============================================================================

export interface ExcelTeamRow {
  playerAName: string;
  playerBName: string;
}

export interface MatchedTeamRow {
  playerAName: string;
  playerBName: string;
  playerAUser: User | null;
  playerBUser: User | null;
}

export interface LoadedTeam {
  playerAName: string;
  playerBName: string;
  playerA: { user: User; points: Point[] };
  playerB: { user: User; points: Point[] };
}

/**
 * Parse Excel/TSV input where each line contains tab-separated player names
 * Format: "Player A\tPlayer B" per line (teams of 2)
 */
export function parseExcelTeams(text: string): ExcelTeamRow[] {
  const lines = text.trim().split('\n');
  const teams: ExcelTeamRow[] = [];

  for (const line of lines) {
    if (!line.trim()) continue;

    // Split by tab (Excel copy-paste uses tabs)
    const parts = line.split('\t');

    if (parts.length >= 2) {
      const playerA = parts[0].trim();
      const playerB = parts[1].trim();

      if (playerA && playerB) {
        teams.push({
          playerAName: playerA,
          playerBName: playerB,
        });
      }
    }
  }

  return teams;
}

/**
 * Match team rows to users using fuzzy search
 */
export async function matchTeamsToUsers(teamRows: ExcelTeamRow[], source: PlayerSource): Promise<MatchedTeamRow[]> {
  const users = await source.fetchUserList();

  return teamRows.map((row) => {
    const matchesA = fuzzySearchUsers(row.playerAName, users, 1);
    const matchesB = fuzzySearchUsers(row.playerBName, users, 1);

    return {
      playerAName: row.playerAName,
      playerBName: row.playerBName,
      playerAUser: matchesA.length > 0 ? matchesA[0] : null,
      playerBUser: matchesB.length > 0 ? matchesB[0] : null,
    };
  });
}

/**
 * Check if a matched team row is valid (both players matched)
 */
export function isValidTeamMatch(row: MatchedTeamRow): boolean {
  return row.playerAUser !== null && row.playerBUser !== null;
}

/**
 * Load full data for matched teams
 */
export async function loadMatchedTeams(matches: MatchedTeamRow[], source: PlayerSource): Promise<LoadedTeam[]> {
  const results: LoadedTeam[] = [];

  for (const match of matches) {
    if (!match.playerAUser || !match.playerBUser) continue;

    try {
      const [pointsA, pointsB] = await Promise.all([
        source.fetchUserPoints(match.playerAUser.discord_id),
        source.fetchUserPoints(match.playerBUser.discord_id),
      ]);

      results.push({
        playerAName: match.playerAName,
        playerBName: match.playerBName,
        playerA: { user: match.playerAUser, points: pointsA },
        playerB: { user: match.playerBUser, points: pointsB },
      });
    } catch (e) {
      console.warn(`Failed to load team ${match.playerAName} + ${match.playerBName}:`, e);
    }
  }

  return results;
}

// ============================================================================
// Group Types & Functions (for Closest>Group)
// ============================================================================

export interface ExcelGroupMemberRow {
  name: string;
}

export interface ExcelGroupRow {
  /** Group index in the pasted sheet (0-based), used to auto-name "Team N" */
  index: number;
  members: ExcelGroupMemberRow[];
}

export interface MatchedGroupMember {
  name: string;
  user: User | null;
}

export interface MatchedGroupRow {
  index: number;
  members: MatchedGroupMember[];
}

export interface LoadedGroupMember {
  name: string;
  user: User;
  points: Point[];
}

export interface LoadedGroup {
  index: number;
  members: LoadedGroupMember[];
}

/**
 * Parse an Excel/TSV paste into groups of members.
 *
 * When `transpose` is true (default), each COLUMN is a group and each ROW is a member:
 *   PlayerA<TAB>PlayerC    → row 1
 *   PlayerB<TAB>PlayerD    → row 2
 * → Team 1: [PlayerA, PlayerB], Team 2: [PlayerC, PlayerD]
 *
 * When `transpose` is false, each ROW is a group and each column is a member:
 *   PlayerA<TAB>PlayerB    → Team 1: [PlayerA, PlayerB]
 *   PlayerC<TAB>PlayerD    → Team 2: [PlayerC, PlayerD]
 *
 * Ragged rows/columns are supported (empty cells are skipped).
 */
export function parseExcelGroups(text: string, transpose = true): ExcelGroupRow[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');

  // First pass: build the raw grid and track the widest row.
  let colCount = 0;
  const rows: string[][] = [];
  for (const line of lines) {
    if (!line.trim()) {
      rows.push([]);
      continue;
    }
    const parts = line.split('\t').map((p) => p.trim());
    rows.push(parts);
    if (parts.length > colCount) colCount = parts.length;
  }

  if (colCount === 0) return [];

  const groups: ExcelGroupRow[] = [];

  if (transpose) {
    // Each column is a group, each row a member.
    for (let col = 0; col < colCount; col++) {
      const members: ExcelGroupMemberRow[] = [];
      for (const row of rows) {
        const name = row[col];
        if (name) {
          members.push({ name });
        }
      }
      if (members.length > 0) {
        groups.push({ index: col, members });
      }
    }
  } else {
    // Each row is a group, each column a member.
    rows.forEach((row, rowIdx) => {
      const members: ExcelGroupMemberRow[] = [];
      for (const name of row) {
        if (name) {
          members.push({ name });
        }
      }
      if (members.length > 0) {
        groups.push({ index: rowIdx, members });
      }
    });
  }

  return groups;
}

/**
 * Fuzzy-match every member name in every group against the user list.
 */
export async function matchGroupsToUsers(groups: ExcelGroupRow[], source: PlayerSource): Promise<MatchedGroupRow[]> {
  const users = await source.fetchUserList();

  return groups.map((group) => ({
    index: group.index,
    members: group.members.map((member) => {
      const matches = fuzzySearchUsers(member.name, users, 1);
      return {
        name: member.name,
        user: matches.length > 0 ? matches[0] : null,
      };
    }),
  }));
}

/**
 * True if the member matched to a real user.
 */
export function isValidGroupMember(member: MatchedGroupMember): boolean {
  return member.user !== null;
}

/**
 * Load full point data for every matched member in parallel.
 * Unmatched members are silently dropped; groups with zero loaded members are still returned empty.
 */
export async function loadMatchedGroups(groups: MatchedGroupRow[], source: PlayerSource): Promise<LoadedGroup[]> {
  // Flatten into (groupIndex, memberIndex, user) fetches so we can parallelize them all.
  type Pending = { groupIndex: number; memberName: string; user: User };
  const pending: Pending[] = [];
  for (const group of groups) {
    for (const member of group.members) {
      if (member.user) {
        pending.push({ groupIndex: group.index, memberName: member.name, user: member.user });
      }
    }
  }

  const fetched = await Promise.all(
    pending.map(async (p) => {
      try {
        const points = await source.fetchUserPoints(p.user.discord_id);
        return { ...p, points };
      } catch (e) {
        console.warn(`Failed to load group member ${p.memberName}:`, e);
        return { ...p, points: [] as Point[] };
      }
    }),
  );

  // Regroup results by groupIndex.
  const byGroup = new Map<number, LoadedGroupMember[]>();
  for (const row of fetched) {
    const list = byGroup.get(row.groupIndex) ?? [];
    list.push({ name: row.memberName, user: row.user, points: row.points });
    byGroup.set(row.groupIndex, list);
  }

  return groups.map((g) => ({
    index: g.index,
    members: byGroup.get(g.index) ?? [],
  }));
}
