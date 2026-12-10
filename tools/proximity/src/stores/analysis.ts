import { createStore, type StoreSetter } from 'solid-js';
import type { Team, PlayerData } from '@tpg-kit/geo';
import { startTimer, detectExcessiveCalls } from '@tpg-kit/base';
import { getColor } from '@tpg-kit/base';

// Teams for comparison
const [teams, writeTeams] = createStore<Team[]>([]);
export { teams };

// The teams as the newest write left them, in the form they are saved in: what saveTeamsToStorage
// stores. It reads no store. The store shows a write at Solid's flush, and while Solid holds a tick
// (an on-screen async memo that reads the teams is asking again: docs/solid.md, "held") only when the
// answer lands: a save that read the list back would store the one from before the edit, and nothing
// would save again. Only a setter's draft has every write made so far, a held one too, so every write
// to the store goes through setTeams, which keeps what its draft holds.
let savedTeams: StoredTeam[] = [];
export const setTeams: StoreSetter<Team[]> = (change) =>
  writeTeams((draft) => {
    const replaced = change(draft);
    savedTeams = toStoredTeams(Array.isArray(replaced) ? replaced : draft);
    return replaced;
  });

// Create empty player data
export function createEmptyPlayer(): PlayerData {
  return {
    source: null,
    name: '',
    points: [],
  };
}

// Create a new team with empty players. `teamIndex` is its place in the list: the store shows a team
// added in this same tick only at the next flush, so a caller that has just added one passes the index.
export function createTeam(teamIndex: number = teams.length): Team {
  return {
    id: crypto.randomUUID(),
    name: `Team ${teamIndex + 1}`,
    color: getColor(teamIndex),
    playerA: createEmptyPlayer(),
    playerB: createEmptyPlayer(),
  };
}

// Generate team name from player names (first 4 chars each)
export function generateTeamName(playerA: PlayerData, playerB: PlayerData): string {
  const nameA = playerA.name.replace(/\.[^.]+$/, '').slice(0, 4);
  const nameB = playerB.name.replace(/\.[^.]+$/, '').slice(0, 4);

  if (nameA && nameB) {
    return `${nameA}-${nameB}`;
  } else if (nameA) {
    return nameA;
  } else if (nameB) {
    return nameB;
  }
  return '';
}

// Add a new team
export function addTeam(team?: Team) {
  // One write: the draft holds the teams added earlier in this tick too, so the name counts them and
  // the colours are set on the list as it will be.
  // A given team comes back with the colour of its place, as the list will show it.
  let newTeam = team;
  setTeams((list) => {
    newTeam = newTeam ? { ...newTeam, color: getColor(list.length) } : createTeam(list.length);
    list.push(newTeam);
    recolor(list);
  });
  // Auto-save a microtask later, as ever (the recordings hold the order storage is written in): it
  // stores the list as this write left it
  queueMicrotask(() => saveTeamsToStorage());
  return newTeam as Team;
}

// Remove a team
export function removeTeam(id: string) {
  // Reassign colors in the same write, so remaining teams fill gaps
  setTeams((list) => {
    const at = list.findIndex((team) => team.id === id);
    if (at !== -1) list.splice(at, 1);
    recolor(list);
  });
  // Auto-save after state update
  queueMicrotask(() => saveTeamsToStorage());
}

// Update player data for a team
export function updateTeamPlayer(teamId: string, player: 'A' | 'B', data: Partial<PlayerData>) {
  const field = player === 'A' ? 'playerA' : 'playerB';
  let named = false;
  setTeams((list) => {
    const team = list.find((t) => t.id === teamId);
    if (!team) return;
    team[field] = { ...team[field], ...data };
    // Auto-update team name if both players have names
    const autoName = generateTeamName(team.playerA, team.playerB);
    if (autoName) {
      team.name = autoName;
      named = true;
    }
  });
  // Save when team name changes
  if (named) queueMicrotask(() => saveTeamsToStorage());
}

// Reassign colors after team removal (so colors stay sequential)
export function reassignTeamColors() {
  setTeams(recolor);
}

/** Each team's colour by its place, written on the draft a setter hands over. */
function recolor(list: Team[]) {
  list.forEach((team, index) => {
    const newColor = getColor(index);
    if (team.color !== newColor) team.color = newColor;
  });
}

// Reset analysis state
export function resetAnalysis() {
  setTeams(() => []);
}

// ========== LocalStorage Persistence ==========

const TEAMS_STORAGE_KEY = 'tpg_compare_teams';

interface StoredPlayerData {
  source: 'csv' | 'user' | 'community' | null;
  name: string;
  discordId?: string;
  communityId?: string;
  points: Array<{ lat: number; lng: number; description?: string }>;
}

interface StoredTeam {
  id: string;
  name: string;
  // Color is derived from index, not stored
  // For imported data (Excel import): save player data inline
  playerA?: StoredPlayerData;
  playerB?: StoredPlayerData;
}

// Helper to convert PlayerData to StoredPlayerData
function playerDataToStored(player: PlayerData): StoredPlayerData | undefined {
  if (player.points.length === 0) return undefined;
  return {
    source: player.source,
    name: player.name,
    discordId: player.discordId,
    communityId: player.communityId,
    points: player.points.map((pt) => ({
      lat: pt.lat,
      lng: pt.lng,
      description: pt.description,
    })),
  };
}

/** The teams in the form they are saved in. */
function toStoredTeams(list: readonly Team[]): StoredTeam[] {
  return list.map((t) => {
    const stored: StoredTeam = {
      id: t.id,
      name: t.name,
    };

    // Save player data if it exists (for imports)
    const playerAData = playerDataToStored(t.playerA);
    const playerBData = playerDataToStored(t.playerB);

    if (playerAData) stored.playerA = playerAData;
    if (playerBData) stored.playerB = playerBData;

    return stored;
  });
}

// Save teams to localStorage: as the newest write left them (savedTeams), shown yet or not
export function saveTeamsToStorage() {
  const timer = startTimer('STORE', 'saveTeamsToStorage');
  detectExcessiveCalls('saveTeamsToStorage', 5);

  try {
    const json = JSON.stringify(savedTeams);
    localStorage.setItem(TEAMS_STORAGE_KEY, json);
    timer.stop({ teams: savedTeams.length, bytes: json.length });
  } catch (e) {
    timer.stop({ status: 'error' });
    console.warn('Failed to save teams to storage:', e);
  }
}

// Helper to convert StoredPlayerData back to PlayerData
function storedToPlayerData(stored: StoredPlayerData | undefined): PlayerData {
  if (!stored || stored.points.length === 0) {
    return createEmptyPlayer();
  }
  return {
    source: stored.source,
    name: stored.name,
    discordId: stored.discordId,
    communityId: stored.communityId,
    points: stored.points,
  };
}

// Load teams from localStorage
export function loadTeamsFromStorage(): boolean {
  const timer = startTimer('STORE', 'loadTeamsFromStorage');

  try {
    const stored = localStorage.getItem(TEAMS_STORAGE_KEY);
    if (!stored) {
      timer.stop({ status: 'not_found' });
      return false;
    }

    const teamsData: StoredTeam[] = JSON.parse(stored);
    if (!Array.isArray(teamsData) || teamsData.length === 0) {
      timer.stop({ status: 'empty' });
      return false;
    }

    // Restore teams with proper structure
    const restoredTeams: Team[] = teamsData.map((t, index) => ({
      id: t.id,
      name: t.name,
      color: getColor(index),
      playerA: storedToPlayerData(t.playerA),
      playerB: storedToPlayerData(t.playerB),
    }));

    setTeams(() => restoredTeams);
    timer.stop({ teams: restoredTeams.length, bytes: stored.length });
    return true;
  } catch (e) {
    timer.stop({ status: 'error' });
    console.warn('Failed to load teams from storage:', e);
    return false;
  }
}

// Clear teams from localStorage
export function clearTeamsFromStorage() {
  try {
    localStorage.removeItem(TEAMS_STORAGE_KEY);
  } catch (e) {
    console.warn('Failed to clear teams from storage:', e);
  }
}
